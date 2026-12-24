import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import { RedisService } from '../redis/redis.service.js';
import { UpdateLocationDto } from './dto/update-location.dto.js';
import { NearbyRider } from './types/nearby-rider.type.js';
import { TrackingService } from '../tracking/tracking.service.js';

const RIDER_GEO_KEY = 'tomato:riders:geo';
const RIDER_ONLINE_TTL = 60;

@Injectable()
export class RiderLocationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
    private readonly trackingService: TrackingService,
  ) {}

  async updateLocation(
    userId: string,
    riderId: string,
    dto: UpdateLocationDto,
  ) {
    const rider = await this.prisma.rider.findUnique({
      where: { id: riderId },
      select: {
        id: true,
        userId: true,
        availability: true,
      },
    });

    if (!rider) {
      throw new NotFoundException('Rider not found.');
    }

    if (rider.userId !== userId) {
      throw new ForbiddenException('You cannot update another rider location.');
    }

    const redis = this.redisService.getClient();
    const now = Date.now();

    const location = {
      latitude: dto.latitude,
      longitude: dto.longitude,
      heading: dto.heading ?? null,
      speed: dto.speed ?? null,
      recordedAt: now,
    };

    // Pipeline reduces network round trips.
    const results = await redis
      .pipeline()
      .geoadd(RIDER_GEO_KEY, dto.longitude, dto.latitude, riderId)
      .set(
        `tomato:rider:${riderId}:last_seen`,
        String(now),
        'EX',
        RIDER_ONLINE_TTL,
      )
      .set(
        `tomato:rider:${riderId}:location`,
        JSON.stringify(location),
        'EX',
        RIDER_ONLINE_TTL,
      )
      .exec();

    if (!results || results.some(([error]) => error !== null)) {
      throw new Error('Failed to update rider location in Redis.');
    }

    await this.trackingService.publishLocation(
      riderId,
      dto.latitude,
      dto.longitude,
      dto.heading ?? null,
      dto.speed ?? null,
    );

    return {
      success: true,
      riderId,
      location,
      online: true,
    };
  }

  async getLocation(riderId: string) {
    const redis = this.redisService.getClient();

    const [location, lastSeen] = await Promise.all([
      redis.get(`tomato:rider:${riderId}:location`),
      redis.get(`tomato:rider:${riderId}:last_seen`),
    ]);

    if (!location || !lastSeen) {
      return {
        riderId,
        online: false,
        location: null,
      };
    }

    return {
      riderId,
      online: true,
      location: JSON.parse(location),
    };
  }

  async findNearbyAvailableRiders(
    latitude: number,
    longitude: number,
    radiusKm = 5,
    limit = 50,
  ): Promise<NearbyRider[]> {
    if (
      !Number.isFinite(latitude) ||
      latitude < -90 ||
      latitude > 90 ||
      !Number.isFinite(longitude) ||
      longitude < -180 ||
      longitude > 180 ||
      !Number.isFinite(radiusKm) ||
      radiusKm <= 0 ||
      radiusKm > 50 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100
    ) {
      throw new BadRequestException('Invalid nearby-rider search parameters.');
    }

    const redis = this.redisService.getClient();

    // Redis GEOSEARCH returns members ordered by distance.
    const geoResults = (await redis.call(
      'GEOSEARCH',
      RIDER_GEO_KEY,
      'FROMLONLAT',
      String(longitude),
      String(latitude),
      'BYRADIUS',
      String(radiusKm),
      'km',
      'WITHDIST',
      'ASC',
      'COUNT',
      String(limit * 3),
    )) as Array<[string, string]>;

    if (!geoResults.length) {
      return [];
    }

    const riderIds = geoResults.map(([riderId]) => riderId);

    // Check all heartbeats in one Redis request.
    const heartbeats = await redis.mget(
      ...riderIds.map((id) => `tomato:rider:${id}:last_seen`),
    );

    const onlineRiderIds = riderIds.filter(
      (_, index) => heartbeats[index] !== null,
    );

    if (!onlineRiderIds.length) {
      return [];
    }

    // PostgreSQL is authoritative for availability and capacity.
    const riders = await this.prisma.rider.findMany({
      where: {
        id: { in: onlineRiderIds },
        availability: 'AVAILABLE',
      },
      select: {
        id: true,
        activeOrders: true,
        capacity: true,
      },
    });

    const eligibleRiders = new Map(
      riders
        .filter((rider) => rider.activeOrders < rider.capacity)
        .map((rider) => [rider.id, rider]),
    );

    const result: NearbyRider[] = [];

    for (const [riderId, distance] of geoResults) {
      const rider = eligibleRiders.get(riderId);

      if (!rider) {
        continue;
      }

      const locationJson = await redis.get(`tomato:rider:${riderId}:location`);

      if (!locationJson) {
        continue;
      }

      const location = JSON.parse(locationJson) as {
        latitude: number;
        longitude: number;
      };

      result.push({
        riderId,
        distanceKm: Number(distance),
        latitude: location.latitude,
        longitude: location.longitude,
        activeOrders: rider.activeOrders,
        capacity: rider.capacity,
      });

      if (result.length >= limit) {
        break;
      }
    }

    return result;
  }
}
