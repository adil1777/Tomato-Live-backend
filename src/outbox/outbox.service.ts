import { Injectable, Logger } from '@nestjs/common';

import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { Interval } from '@nestjs/schedule';

import { OutboxStatus, Prisma } from '../generated/prisma/client.js';

import { PrismaService } from '../database/prisma.service.js';

import {
  DISPATCH_QUEUE,
  DISPATCH_JOB_START,
} from '../common/constants/dispatch.constants.js';

type ClaimedEvent = {
  id: string;
  eventType: string;
  aggregateId: string;
  payload: Prisma.JsonValue;
  attempts: number;
};

@Injectable()
export class OutboxService {
  private readonly logger = new Logger(OutboxService.name);

  private isPolling = false;

  private readonly batchSize = 50;
  private readonly maxAttempts = 10;
  private readonly leaseSeconds = 60;

  constructor(
    private readonly prisma: PrismaService,

    @InjectQueue(DISPATCH_QUEUE)
    private readonly dispatchQueue: Queue,

    @InjectQueue('notifications')
    private readonly notificationQueue: Queue,
  ) {}

  @Interval(1000)
  async pollOutbox(): Promise<void> {
    // Prevent overlapping polls in this application instance.
    if (this.isPolling) {
      return;
    }

    this.isPolling = true;

    try {
      const events = await this.claimEvents();

      for (const event of events) {
        await this.publishEvent(event);
      }
    } catch (error) {
      this.logger.error(
        'Outbox polling failed.',
        error instanceof Error ? error.stack : String(error),
      );
    } finally {
      this.isPolling = false;
    }
  }

  private async claimEvents(): Promise<ClaimedEvent[]> {
    return this.prisma.$transaction(async (tx) => {
      // Recover events that exhausted their retry attempts.
      await tx.outboxEvent.updateMany({
        where: {
          status: OutboxStatus.PROCESSING,
          attempts: {
            gte: this.maxAttempts,
          },
          lockedAt: {
            lt: new Date(Date.now() - this.leaseSeconds * 1000),
          },
        },
        data: {
          status: OutboxStatus.FAILED,
          lockedAt: null,
          lastError: 'Maximum processing attempts exceeded.',
        },
      });

      const ids = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id
      FROM outbox_events
      WHERE
        (
          status = 'PENDING'
          AND "availableAt" <= NOW()
          AND attempts < ${this.maxAttempts}
        )
        OR
        (
          status = 'PROCESSING'
          AND "lockedAt" < NOW() -
            (${this.leaseSeconds} * INTERVAL '1 second')
          AND attempts < ${this.maxAttempts}
        )
      ORDER BY "createdAt" ASC
      LIMIT ${this.batchSize}
      FOR UPDATE SKIP LOCKED
    `;

      if (ids.length === 0) {
        return [];
      }

      const eventIds = ids.map((event) => event.id);

      await tx.outboxEvent.updateMany({
        where: {
          id: { in: eventIds },
        },
        data: {
          status: OutboxStatus.PROCESSING,
          lockedAt: new Date(),
          attempts: {
            increment: 1,
          },
        },
      });

      return tx.outboxEvent.findMany({
        where: {
          id: { in: eventIds },
          status: OutboxStatus.PROCESSING,
        },
        select: {
          id: true,
          eventType: true,
          aggregateId: true,
          payload: true,
          attempts: true,
        },
      });
    });
  }

  private async publishEvent(event: ClaimedEvent): Promise<void> {
    try {
      switch (event.eventType) {
        case 'ORDER_READY': {
          await this.dispatchQueue.add(
            DISPATCH_JOB_START,
            {
              orderId: event.aggregateId,
              outboxEventId: event.id,
            },
            {
              jobId: `outbox-${event.id}`,
              attempts: 5,
              backoff: {
                type: 'exponential',
                delay: 1000,
              },
              removeOnComplete: true,
            },
          );

          break;
        }

        case 'PAYMENT_SUCCEEDED':
        case 'ORDER_ACCEPTED':
        case 'RIDER_ASSIGNED':
        case 'ORDER_DELIVERED':
        case 'ORDER_PICKED_UP':
        case 'ORDER_CANCELLED':
        case 'ORDER_READY': {
          await this.notificationQueue.add(
            'process-notification',
            {
              eventId: event.id,
              eventType: event.eventType,
              aggregateId: event.aggregateId,
              payload: event.payload,
            },
            {
              jobId: `outbox-${event.id}`,
              attempts: 5,
              backoff: {
                type: 'exponential',
                delay: 1000,
              },
              removeOnComplete: true,
            },
          );

          break;
        }

        default:
          throw new Error(`Unsupported outbox event: ${event.eventType}`);
      }

      await this.prisma.outboxEvent.update({
        where: { id: event.id },
        data: {
          status: OutboxStatus.PROCESSED,
          processedAt: new Date(),
          lockedAt: null,
          lastError: null,
        },
      });
    } catch (error) {
      await this.handleFailure(event, error);
    }
  }

  private async handleFailure(
    event: ClaimedEvent,
    error: unknown,
  ): Promise<void> {
    const message = error instanceof Error ? error.message : String(error);

    const permanentlyFailed = event.attempts >= this.maxAttempts;

    const retryDelaySeconds = Math.min(300, 2 ** Math.min(event.attempts, 8));

    await this.prisma.outboxEvent.update({
      where: { id: event.id },
      data: {
        status: permanentlyFailed ? OutboxStatus.FAILED : OutboxStatus.PENDING,

        availableAt: new Date(Date.now() + retryDelaySeconds * 1000),

        lockedAt: null,
        lastError: message.slice(0, 2000),
      },
    });

    this.logger.error(`Outbox event ${event.id} failed: ${message}`);
  }
}
