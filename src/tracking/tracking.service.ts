import {
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';

import { PrismaService } from '../database/prisma.service.js';
import { RedisService } from '../redis/redis.service.js';

import { TrackingUpdate } from './types/tracking-update.type.js';

const TRACKING_CHANNEL = 'tomato:tracking:updates';

@Injectable()
export class TrackingService {
  private readonly logger = new Logger(TrackingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
  ) {}

  async publishLocation(
    riderId: string,
    latitude: number,
    longitude: number,
    heading: number | null,
    speed: number | null,
  ): Promise<void> {
    const activeOrders = await this.prisma.order.findMany({
      where: {
        riderId,
        status: {
          in: ['ACCEPTED', 'READY', 'PICKED_UP'],
        },
      },
      select: {
        id: true,
        deliveryLat: true,
        deliveryLng: true,
      },
    });

    if (!activeOrders.length) {
      return;
    }

    const redis = this.redisService.getClient();

    const pipeline = redis.pipeline();

    for (const order of activeOrders) {
      const distanceKm = this.calculateDistance(
        latitude,
        longitude,
        order.deliveryLat,
        order.deliveryLng,
      );

      const etaMinutes = this.calculateEta(distanceKm, speed);

      const update: TrackingUpdate = {
        orderId: order.id,
        riderId,
        latitude,
        longitude,
        heading,
        speed,
        distanceKm,
        etaMinutes,
        recordedAt: Date.now(),
      };

      pipeline.publish(
        TRACKING_CHANNEL,
        JSON.stringify(update),
      );

      pipeline.set(
        `tomato:order:${order.id}:tracking`,
        JSON.stringify(update),
        'EX',
        120,
      );
    }

    const results = await pipeline.exec();

    if (!results || results.some(([error]) => error !== null)) {
      this.logger.error('Failed to publish tracking update.');
    }
  }

  async authorizeTracking(
    userId: string,
    orderId: string,
  ): Promise<void> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: {
        customer: {
          select: { userId: true },
        },
      },
    });

    if (!order) {
      throw new NotFoundException('Order not found.');
    }

    if (order.customer.userId !== userId) {
      throw new ForbiddenException(
        'You cannot track this order.',
      );
    }
  }

  async getCurrentTracking(orderId: string) {
    const value = await this.redisService
      .getClient()
      .get(`tomato:order:${orderId}:tracking`);

    return value ? JSON.parse(value) as TrackingUpdate : null;
  }

  calculateDistance(
    lat1: number,
    lng1: number,
    lat2: number,
    lng2: number,
  ): number {
    const earthRadiusKm = 6371;

    const toRadians = (degrees: number) =>
      (degrees * Math.PI) / 180;

    const dLat = toRadians(lat2 - lat1);
    const dLng = toRadians(lng2 - lng1);

    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRadians(lat1)) *
        Math.cos(toRadians(lat2)) *
        Math.sin(dLng / 2) ** 2;

    return (
      earthRadiusKm *
      2 *
      Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
    );
  }

  calculateEta(distanceKm: number, speedKmh: number | null): number {
    // A fallback average speed of 20 km/h.
    const effectiveSpeed =
      speedKmh !== null && speedKmh > 5
        ? Math.min(speedKmh, 60)
        : 20;

    return Math.max(
      1,
      Math.ceil((distanceKm / effectiveSpeed) * 60),
    );
  }
}