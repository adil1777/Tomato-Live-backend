import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';

import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'node:crypto';

import {
  Prisma,
  PaymentStatus,
  OrderStatus,
} from '../generated/prisma/client.js';
import { PrismaService } from '../database/prisma.service.js';
import { PaymentWebhookDto } from './dto/payment-webhook.dto.js';

@Injectable()
export class PaymentsService {
  private readonly timestampToleranceSeconds = 300;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  private verifySignature(rawBody: Buffer, signatureHeader: string): number {
    if (!signatureHeader || !Buffer.isBuffer(rawBody)) {
      throw new UnauthorizedException('Missing webhook signature.');
    }

    const timestampMatch = signatureHeader.match(/(?:^|,)t=(\d+)/);
    const signatureMatch = signatureHeader.match(/(?:^|,)v1=([a-f0-9]{64})/i);

    if (!timestampMatch || !signatureMatch) {
      throw new UnauthorizedException('Invalid webhook signature format.');
    }

    const timestamp = Number(timestampMatch[1]);
    const receivedSignature = signatureMatch[1];

    if (!Number.isSafeInteger(timestamp)) {
      throw new UnauthorizedException('Invalid signature timestamp.');
    }

    const now = Math.floor(Date.now() / 1000);

    if (Math.abs(now - timestamp) > this.timestampToleranceSeconds) {
      throw new UnauthorizedException('Webhook timestamp expired.');
    }

    const secret = this.config.getOrThrow<string>('payments.webhookSecret');

    const expectedSignature = createHmac('sha256', secret)
      .update(`${timestamp}.`)
      .update(rawBody)
      .digest('hex');

    const expectedBuffer = Buffer.from(expectedSignature, 'hex');
    const receivedBuffer = Buffer.from(receivedSignature, 'hex');

    if (
      expectedBuffer.length !== receivedBuffer.length ||
      !timingSafeEqual(expectedBuffer, receivedBuffer)
    ) {
      throw new UnauthorizedException('Invalid webhook signature.');
    }

    return timestamp;
  }

  async handleWebhook(rawBody: Buffer, signatureHeader: string) {
    const signatureTime = this.verifySignature(rawBody, signatureHeader);

    let payload: PaymentWebhookDto;

    try {
      payload = JSON.parse(rawBody.toString('utf8')) as PaymentWebhookDto;
    } catch {
      throw new BadRequestException('Invalid webhook JSON.');
    }

    await this.validatePayload(payload);

    return this.processPaymentSucceeded(payload, signatureTime, rawBody);
  }

  private async validatePayload(payload: PaymentWebhookDto): Promise<void> {
    const { validate } = await import('class-validator');
    const { plainToInstance } = await import('class-transformer');

    const instance = plainToInstance(PaymentWebhookDto, payload);
    const errors = await validate(instance, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });

    if (errors.length > 0) {
      throw new BadRequestException('Invalid payment webhook payload.');
    }
  }

  private async processPaymentSucceeded(
    payload: PaymentWebhookDto,
    signatureTime: number,
    rawBody: Buffer,
  ) {
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          // A provider event ID can only be processed once.
          await tx.webhookEvent.create({
            data: {
              providerEventId: payload.id,
              eventType: payload.type,
              rawBody: rawBody.toString('utf8'),
              signatureTime: new Date(signatureTime * 1000),
            },
          });

          // Lock order first, then payment.
          const orders = await tx.$queryRaw<Array<{ id: string }>>`
            SELECT id
            FROM orders
            WHERE id = ${payload.data.order_id}
            FOR UPDATE
          `;

          if (orders.length === 0) {
            throw new BadRequestException('Order not found.');
          }

          const payment = await tx.payment.findUnique({
            where: { orderId: payload.data.order_id },
          });

          if (!payment) {
            throw new BadRequestException('Payment not found.');
          }

          if (payment.amount !== payload.data.amount) {
            throw new BadRequestException(
              'Payment amount does not match order amount.',
            );
          }

          if (payment.status === PaymentStatus.SUCCEEDED) {
            await tx.webhookEvent.update({
              where: { providerEventId: payload.id },
              data: {
                paymentId: payment.id,
                processedAt: new Date(),
              },
            });

            return {
              success: true,
              message: 'Payment was already confirmed.',
            };
          }

          if (payment.status !== PaymentStatus.PENDING) {
            throw new ConflictException('Payment is not in a payable state.');
          }

          const order = await tx.order.findUnique({
            where: { id: payload.data.order_id },
            select: {
              id: true,
              status: true,
            },
          });

          if (!order || order.status !== OrderStatus.PLACED) {
            throw new ConflictException(
              'Order cannot be accepted in its current state.',
            );
          }

          await tx.payment.update({
            where: { id: payment.id },
            data: {
              status: PaymentStatus.SUCCEEDED,
              paidAt: new Date(),
              providerRef: payload.id,
            },
          });

          await tx.order.update({
            where: { id: order.id },
            data: {
              status: OrderStatus.ACCEPTED,
              acceptedAt: new Date(),
            },
          });

          await tx.orderEvent.create({
            data: {
              orderId: order.id,
              fromStatus: OrderStatus.PLACED,
              toStatus: OrderStatus.ACCEPTED,
              eventType: 'PAYMENT_CONFIRMED',
              metadata: {
                providerEventId: payload.id,
                amount: payload.data.amount,
              },
            },
          });

          await tx.webhookEvent.update({
            where: { providerEventId: payload.id },
            data: {
              paymentId: payment.id,
              processedAt: new Date(),
            },
          });

          await tx.outboxEvent.create({
            data: {
              aggregateType: 'ORDER',
              aggregateId: order.id,
              eventType: 'PAYMENT_SUCCEEDED',
              payload: {
                orderId: order.id,
                paymentId: payment.id,
                amount: payment.amount,
              } as Prisma.InputJsonValue,
              status: 'PENDING',
            },
          });

          await tx.outboxEvent.create({
            data: {
              aggregateType: 'ORDER',
              aggregateId: order.id,
              eventType: 'ORDER_ACCEPTED',
              payload: {
                orderId: order.id,
              } as Prisma.InputJsonValue,
              status: 'PENDING',
            },
          });

          return {
            success: true,
            message: 'Payment confirmed and order accepted.',
            orderId: order.id,
          };
        },
        {
          maxWait: 10_000,
          timeout: 15_000,
        },
      );
    } catch (error) {
      // Concurrent duplicate provider event.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const existingEvent = await this.prisma.webhookEvent.findUnique({
          where: { providerEventId: payload.id },
          select: { id: true },
        });

        if (existingEvent) {
          return {
            success: true,
            message: 'Webhook event already processed.',
          };
        }
      }
      throw error;
    }
  }
}
