import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';

import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';

import {
  OfferStatus,
  OrderStatus,
  RiderAvailability,
} from '../generated/prisma/client.js';

import { PrismaService } from '../database/prisma.service.js';
import { RiderLocationService } from '../riders/rider-location.service.js';

import {
  DISPATCH_QUEUE,
  DISPATCH_JOB,
  OFFER_TIMEOUT_SECONDS,
  MAX_DISPATCH_ATTEMPTS,
} from '../common/constants/dispatch.constants.js';

@Injectable()
export class DispatchService {
  private readonly logger = new Logger(DispatchService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly riderLocationService: RiderLocationService,

    @InjectQueue(DISPATCH_QUEUE)
    private readonly dispatchQueue: Queue,
  ) {}

  async startDispatch(orderId: string): Promise<void> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        restaurant: {
          select: {
            latitude: true,
            longitude: true,
          },
        },
      },
    });

    if (!order) {
      throw new NotFoundException('Order not found.');
    }

    if (order.status !== OrderStatus.READY || order.riderId !== null) {
      this.logger.debug(`Order ${orderId} is not eligible for dispatch.`);
      return;
    }

    // Avoid offering the same order to a rider more than once.
    const previousOffers = await this.prisma.riderOffer.findMany({
      where: { orderId },
      select: { riderId: true },
    });

    const excludedRiderIds = new Set(
      previousOffers.map((offer) => offer.riderId),
    );

    const candidates =
      await this.riderLocationService.findNearbyAvailableRiders(
        order.restaurant.latitude,
        order.restaurant.longitude,
        5,
        100,
      );

    const candidate = candidates.find(
      (rider) => !excludedRiderIds.has(rider.riderId),
    );

    if (!candidate) {
      this.logger.warn(`No eligible riders found for order ${orderId}.`);
      return;
    }

    const offer = await this.prisma.$transaction(async (tx) => {
      // Serialize offer creation for this order.
      await tx.$queryRaw`
        SELECT id
        FROM orders
        WHERE id = ${orderId}
        FOR UPDATE
      `;

      const currentOrder = await tx.order.findUnique({
        where: { id: orderId },
        select: {
          status: true,
          riderId: true,
        },
      });

      if (
        !currentOrder ||
        currentOrder.status !== OrderStatus.READY ||
        currentOrder.riderId !== null
      ) {
        return null;
      }

      const existingPendingOffer = await tx.riderOffer.findFirst({
        where: {
          orderId,
          status: OfferStatus.PENDING,
          expiresAt: { gt: new Date() },
        },
      });

      if (existingPendingOffer) {
        return null;
      }

      // Recheck candidate availability and capacity.
      const rider = await tx.rider.findFirst({
        where: {
          id: candidate.riderId,
          availability: 'AVAILABLE',
          activeOrders: { lt: tx.rider.fields.capacity },
        },
        select: {
          id: true,
        },
      });

      if (!rider) {
        return null;
      }

      // Mark previous pending offers expired before creating another.
      await tx.riderOffer.updateMany({
        where: {
          orderId,
          status: OfferStatus.PENDING,
        },
        data: {
          status: OfferStatus.EXPIRED,
        },
      });

      return tx.riderOffer.create({
        data: {
          orderId,
          riderId: rider.id,
          status: OfferStatus.PENDING,
          expiresAt: new Date(Date.now() + OFFER_TIMEOUT_SECONDS * 1000),
        },
      });
    });

    if (!offer) {
      return;
    }

    // The expiration job is delayed by 30 seconds.
    await this.dispatchQueue.add(
      DISPATCH_JOB.EXPIRE_OFFER,
      {
        offerId: offer.id,
        orderId,
      },
      {
        delay: OFFER_TIMEOUT_SECONDS * 1000,
        jobId: `expire-offer-${offer.id}`,
        removeOnComplete: true,
        attempts: 5,
        backoff: {
          type: 'exponential',
          delay: 1000,
        },
      },
    );

    this.logger.log(
      `Offer ${offer.id} created for rider ${offer.riderId}, order ${orderId}.`,
    );
  }

  async enqueueDispatch(orderId: string): Promise<void> {
    await this.dispatchQueue.add(
      DISPATCH_JOB.START,
      { orderId },
      {
        jobId: `dispatch-${orderId}`,
        removeOnComplete: true,
        attempts: 5,
        backoff: {
          type: 'exponential',
          delay: 1000,
        },
      },
    );
  }

  async acceptOffer(userId: string, riderId: string, offerId: string) {
    return this.prisma.$transaction(async (tx) => {
      // 1. Verify that the rider belongs to the authenticated user.
      const rider = await tx.rider.findFirst({
        where: {
          id: riderId,
          userId,
        },
        select: {
          id: true,
        },
      });

      if (!rider) {
        throw new ForbiddenException(
          'You cannot accept offers for this rider.',
        );
      }

      // 2. Find the offer to discover its order.
      const offer = await tx.riderOffer.findUnique({
        where: { id: offerId },
        select: {
          id: true,
          orderId: true,
          riderId: true,
        },
      });

      if (!offer) {
        throw new NotFoundException('Offer not found.');
      }

      if (offer.riderId !== riderId) {
        throw new ForbiddenException('This offer does not belong to you.');
      }

      // 3. Lock the order and rider rows in a consistent order.
      const lockedOrders = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id
      FROM orders
      WHERE id = ${offer.orderId}
      FOR UPDATE
    `;

      if (lockedOrders.length === 0) {
        throw new NotFoundException('Order not found.');
      }

      const lockedRiders = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id
      FROM riders
      WHERE id = ${riderId}
      FOR UPDATE
    `;

      if (lockedRiders.length === 0) {
        throw new NotFoundException('Rider not found.');
      }

      // 4. Re-read all important data after obtaining locks.
      const currentOffer = await tx.riderOffer.findUnique({
        where: { id: offerId },
      });

      const order = await tx.order.findUnique({
        where: { id: offer.orderId },
        select: {
          id: true,
          status: true,
          riderId: true,
          payment: {
            select: { status: true },
          },
        },
      });

      const currentRider = await tx.rider.findUnique({
        where: { id: riderId },
        select: {
          availability: true,
          activeOrders: true,
          capacity: true,
        },
      });

      if (!currentOffer || !order || !currentRider) {
        throw new NotFoundException('Dispatch data not found.');
      }

      // 5. Check offer validity.
      if (currentOffer.status !== OfferStatus.PENDING) {
        throw new ConflictException('Offer is no longer pending.');
      }

      if (currentOffer.expiresAt <= new Date()) {
        await tx.riderOffer.update({
          where: { id: offerId },
          data: { status: OfferStatus.EXPIRED },
        });

        throw new ConflictException('Offer has expired.');
      }

      // 6. Check order eligibility.
      if (order.status !== OrderStatus.READY || order.riderId !== null) {
        throw new ConflictException(
          'Order is no longer available for assignment.',
        );
      }

      if (order.payment?.status !== 'SUCCEEDED') {
        throw new BadRequestException('Order payment has not been confirmed.');
      }

      // 7. Check rider eligibility and capacity.
      if (
        currentRider.availability !== 'AVAILABLE' ||
        currentRider.activeOrders >= currentRider.capacity
      ) {
        throw new ConflictException(
          'Rider is unavailable or has reached capacity.',
        );
      }

      // 8. Reserve capacity and assign the order atomically.
      await tx.rider.update({
        where: { id: riderId },
        data: {
          activeOrders: { increment: 1 },
          availability:
            currentRider.activeOrders + 1 >= currentRider.capacity
              ? 'BUSY'
              : 'AVAILABLE',
        },
      });

      await tx.order.update({
        where: { id: order.id },
        data: { riderId },
      });

      await tx.riderOffer.update({
        where: { id: offerId },
        data: {
          status: OfferStatus.ACCEPTED,
          acceptedAt: new Date(),
        },
      });

      // 9. Cancel competing offers for this order.
      await tx.riderOffer.updateMany({
        where: {
          orderId: order.id,
          id: { not: offerId },
          status: OfferStatus.PENDING,
        },
        data: {
          status: OfferStatus.CANCELLED,
        },
      });

      await tx.outboxEvent.create({
        data: {
          aggregateType: 'ORDER',
          aggregateId: order.id,
          eventType: 'RIDER_ASSIGNED',
          payload: {
            orderId: order.id,
            riderId,
            offerId,
          },
          status: 'PENDING',
        },
      });

      return {
        success: true,
        message: 'Order assigned successfully.',
        orderId: order.id,
        riderId,
        offerId,
      };
    });
  }

  async rejectOffer(
    userId: string,
    riderId: string,
    offerId: string,
    reason?: string,
  ) {
    const result = await this.prisma.$transaction(async (tx) => {
      const offer = await tx.riderOffer.findUnique({
        where: { id: offerId },
        select: {
          id: true,
          orderId: true,
          riderId: true,
          status: true,
          expiresAt: true,
        },
      });

      if (!offer) {
        throw new NotFoundException('Offer not found.');
      }

      const rider = await tx.rider.findFirst({
        where: {
          id: riderId,
          userId,
        },
        select: { id: true },
      });

      if (!rider || offer.riderId !== riderId) {
        throw new ForbiddenException('You cannot reject this offer.');
      }

      if (offer.status !== OfferStatus.PENDING) {
        throw new ConflictException('Offer is no longer pending.');
      }

      const now = new Date();

      if (offer.expiresAt <= now) {
        await tx.riderOffer.update({
          where: { id: offerId },
          data: { status: OfferStatus.EXPIRED },
        });

        return {
          expired: true,
          orderId: offer.orderId,
        };
      }

      await tx.riderOffer.update({
        where: { id: offerId },
        data: { status: OfferStatus.REJECTED },
      });

      await tx.outboxEvent.create({
        data: {
          aggregateType: 'ORDER',
          aggregateId: offer.orderId,
          eventType: 'RIDER_OFFER_REJECTED',
          payload: {
            orderId: offer.orderId,
            riderId,
            offerId,
            reason: reason ?? null,
          },
          status: 'PENDING',
        },
      });

      return {
        expired: false,
        orderId: offer.orderId,
      };
    });

    await this.enqueueDispatch(result.orderId);

    return {
      success: true,
      message: result.expired
        ? 'Offer expired. Dispatch retry scheduled.'
        : 'Offer rejected. Another rider will be considered.',
    };
  }

  async getRiderOffers(userId: string, riderId: string) {
    const rider = await this.prisma.rider.findFirst({
      where: {
        id: riderId,
        userId,
      },
      select: {
        id: true,
      },
    });

    if (!rider) {
      throw new ForbiddenException('You cannot access offers for this rider.');
    }

    const offers = await this.prisma.riderOffer.findMany({
      where: {
        riderId,
        status: OfferStatus.PENDING,
        expiresAt: {
          gt: new Date(),
        },
      },
      select: {
        id: true,
        orderId: true,
      },
      orderBy: {
        offeredAt: 'desc',
      },
    });

    return {
      offers: offers.map((offer) => ({
        offer_id: offer.id,
        order_id: offer.orderId,
      })),
    };
  }

  async releaseRiderCapacity(
    orderId: string,
    terminalStatus: OrderStatus,
  ): Promise<void> {
    if (
      terminalStatus !== OrderStatus.DELIVERED &&
      terminalStatus !== OrderStatus.CANCELLED
    ) {
      throw new ConflictException(
        'Capacity can only be released for terminal order statuses.',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      const lockedOrders = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id
    FROM orders
    WHERE id = ${orderId}
    FOR UPDATE
  `;

      if (lockedOrders.length === 0) {
        throw new NotFoundException('Order not found.');
      }

      const order = await tx.order.findUnique({
        where: { id: orderId },
        select: {
          id: true,
          riderId: true,
          status: true,
        },
      });

      if (!order) {
        throw new NotFoundException('Order not found.');
      }

      // Capacity can only be released after a terminal status.
      if (
        order.status !== OrderStatus.DELIVERED &&
        order.status !== OrderStatus.CANCELLED
      ) {
        throw new ConflictException(
          'Order status must be updated before releasing capacity.',
        );
      }

      // Idempotency: do not release capacity twice.
      const existingReleaseEvent = await tx.orderEvent.findFirst({
        where: {
          orderId,
          eventType: 'RIDER_CAPACITY_RELEASED',
        },
        select: { id: true },
      });

      if (existingReleaseEvent) {
        return;
      }

      if (!order.riderId) {
        return;
      }

      // Lock rider to prevent concurrent capacity modifications.
      await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id
    FROM riders
    WHERE id = ${order.riderId}
    FOR UPDATE
  `;

      const rider = await tx.rider.findUnique({
        where: { id: order.riderId },
        select: {
          id: true,
          activeOrders: true,
          capacity: true,
        },
      });

      if (!rider) {
        throw new NotFoundException('Rider not found.');
      }

      if (rider.activeOrders <= 0) {
        throw new ConflictException('Rider capacity counter is inconsistent.');
      }

      const nextActiveOrders = rider.activeOrders - 1;

      await tx.rider.update({
        where: { id: rider.id },
        data: {
          activeOrders: nextActiveOrders,
          availability:
            nextActiveOrders < rider.capacity
              ? RiderAvailability.AVAILABLE
              : RiderAvailability.BUSY,
        },
      });

      await tx.orderEvent.create({
        data: {
          orderId,
          fromStatus: order.status,
          toStatus: order.status,
          eventType: 'RIDER_CAPACITY_RELEASED',
          metadata: {
            riderId: rider.id,
            activeOrders: nextActiveOrders,
          },
        },
      });
    });
  }
}
