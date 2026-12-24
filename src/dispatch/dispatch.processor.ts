import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { Logger } from '@nestjs/common';

import { PrismaService } from '../database/prisma.service.js';

import { OfferStatus } from '../generated/prisma/client.js';

import {
  DISPATCH_QUEUE,
  DISPATCH_JOB,
} from '../common/constants/dispatch.constants.js';

import { DispatchService } from './dispatch.service.js';

interface DispatchJobData {
  orderId: string;
}

interface ExpireOfferJobData {
  orderId: string;
  offerId: string;
}

@Processor(DISPATCH_QUEUE, {
  concurrency: 10,
})
export class DispatchProcessor extends WorkerHost {
  private readonly logger = new Logger(DispatchProcessor.name);

  constructor(
    private readonly dispatchService: DispatchService,
    private readonly prisma: PrismaService,
  ) {
    super();
  }

  async process(job: Job): Promise<void> {
    switch (job.name) {
      case DISPATCH_JOB.START: {
        const data = job.data as DispatchJobData;

        await this.dispatchService.startDispatch(data.orderId);
        break;
      }

      case DISPATCH_JOB.EXPIRE_OFFER: {
        const data = job.data as ExpireOfferJobData;

        await this.expireOffer(data);
        break;
      }

      default:
        this.logger.warn(`Unknown dispatch job: ${job.name}`);
    }
  }

  private async expireOffer(data: ExpireOfferJobData): Promise<void> {
    const expired = await this.prisma.$transaction(async (tx) => {
      // Use the same lock order as acceptance: order first.
      const orders = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id
      FROM orders
      WHERE id = ${data.orderId}
      FOR UPDATE
    `;

      if (orders.length === 0) {
        return false;
      }

      const result = await tx.riderOffer.updateMany({
        where: {
          id: data.offerId,
          orderId: data.orderId,
          status: OfferStatus.PENDING,
          expiresAt: {
            lte: new Date(),
          },
        },
        data: {
          status: OfferStatus.EXPIRED,
        },
      });

      return result.count === 1;
    });

    if (!expired) {
      return;
    }

    this.logger.log(`Offer ${data.offerId} expired.`);

    // This happens after the expiration transaction commits.
    await this.dispatchService.enqueueDispatch(data.orderId);
  }
}
