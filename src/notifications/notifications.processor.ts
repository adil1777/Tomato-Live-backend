import {
  Processor,
  WorkerHost,
} from '@nestjs/bullmq';

import { Job } from 'bullmq';
import { Injectable, Logger } from '@nestjs/common';

import { PrismaService } from '../database/prisma.service.js';

interface NotificationJob {
  eventId: string;
  eventType: string;
  aggregateId: string;
}

@Processor('notifications', {
  concurrency: 10,
})
@Injectable()
export class NotificationsProcessor extends WorkerHost {
  private readonly logger = new Logger(
    NotificationsProcessor.name,
  );

  constructor(
    private readonly prisma: PrismaService,
  ) {
    super();
  }

  async process(job: Job<NotificationJob>): Promise<void> {
    if (job.name !== 'process-notification') {
      return;
    }

    const { eventId, eventType, aggregateId } = job.data;

    const order = await this.prisma.order.findUnique({
      where: { id: aggregateId },
      select: {
        id: true,
        status: true,
        customer: {
          select: {
            userId: true,
          },
        },
        restaurant: {
          select: {
            userId: true,
          },
        },
        rider: {
          select: {
            userId: true,
          },
        },
      },
    });

    if (!order) {
      this.logger.warn(`Order ${aggregateId} not found.`);
      return;
    }

    const notification = this.buildNotification(eventType);

    if (!notification) {
      this.logger.warn(`Unsupported event: ${eventType}`);
      return;
    }

    const recipients = this.getRecipients(order, eventType);

    if (!recipients.length) {
      return;
    }

    await this.prisma.$transaction(
      recipients.map((userId) =>
        this.prisma.notification.upsert({
          where: {
            userId_eventId: {
              userId,
              eventId,
            },
          },
          create: {
            userId,
            eventId,
            title: notification.title,
            message: notification.message,
            data: {
              orderId: order.id,
              eventType,
            },
          },
          update: {},
        }),
      ),
    );
  }

  private buildNotification(eventType: string) {
    const messages: Record<
      string,
      { title: string; message: string }
    > = {
      PAYMENT_SUCCEEDED: {
        title: 'Payment successful',
        message: 'Your payment has been confirmed.',
      },
      ORDER_ACCEPTED: {
        title: 'Order accepted',
        message: 'Your order has been accepted.',
      },
      ORDER_READY: {
        title: 'Order ready',
        message: 'Your order is ready for pickup.',
      },
      RIDER_ASSIGNED: {
        title: 'Rider assigned',
        message: 'A delivery rider has been assigned to your order.',
      },
      ORDER_PICKED_UP: {
        title: 'Order picked up',
        message: 'Your rider is on the way.',
      },
      ORDER_DELIVERED: {
        title: 'Order delivered',
        message: 'Your order has been delivered.',
      },
      ORDER_CANCELLED: {
        title: 'Order cancelled',
        message: 'Your order has been cancelled.',
      },
    };

    return messages[eventType];
  }

  private getRecipients(
    order: {
      customer: { userId: string };
      restaurant: { userId: string };
      rider: { userId: string } | null;
    },
    eventType: string,
  ): string[] {
    switch (eventType) {
      case 'ORDER_ACCEPTED':
        return [order.restaurant.userId];

      case 'ORDER_READY':
        return [order.customer.userId];

      case 'RIDER_ASSIGNED':
        return [
          order.customer.userId,
          order.restaurant.userId,
        ];

      case 'ORDER_PICKED_UP':
      case 'ORDER_DELIVERED':
      case 'ORDER_CANCELLED':
      case 'PAYMENT_SUCCEEDED':
        return [order.customer.userId];

      default:
        return [];
    }
  }
}