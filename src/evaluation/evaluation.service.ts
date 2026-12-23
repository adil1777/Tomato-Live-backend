import {
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';

import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';

import { randomUUID, createHash } from 'crypto';

import { UserRole, RiderAvailability } from '../generated/prisma/client.js';

import { PrismaService } from '../database/prisma.service.js';
import { RedisService } from '../redis/redis.service.js';

import { CreateActorsDto } from './dto/create-actors.dto.js';
import type { CreatedActors } from './interfaces/created-actors.interface.js';

@Injectable()
export class EvaluationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly jwtService: JwtService,
    private readonly config: ConfigService,
  ) {}

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private async generateActorToken(
    userId: string,
    role: UserRole,
  ): Promise<string> {
    const sessionId = randomUUID();

    const refreshToken = await this.jwtService.signAsync(
      {
        sub: userId,
        role,
        sid: sessionId,
      },
      {
        secret: this.config.getOrThrow<string>('jwt.refreshSecret'),
        expiresIn: '7d',
      },
    );

    const accessToken = await this.jwtService.signAsync(
      {
        sub: userId,
        role,
        sid: sessionId,
      },
      {
        secret: this.config.getOrThrow<string>('jwt.accessSecret'),
        expiresIn: '15m',
      },
    );

    const refreshTokenHash = this.hashToken(refreshToken);

    await this.prisma.authSession.create({
      data: {
        id: sessionId,
        userId,
        refreshTokenHash,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      },
    });

    return accessToken;
  }

  async createActors(dto: CreateActorsDto) {
    const enabled = this.config.get<boolean>('evaluation.enableActors', false);

    if (!enabled) {
      throw new ForbiddenException('Evaluation endpoints are disabled');
    }

    const { riders, restaurants, customers } = dto;

    // Create all evaluation profiles in one transaction.
    const profiles = await this.prisma.$transaction(
      async (tx) => {
        const result: CreatedActors = {
          riders: [],
          restaurants: [],
          customers: [],
        };

        // Create riders.
        for (let i = 0; i < riders; i++) {
          const user = await tx.user.create({
            data: {
              email: `eval-rider-${randomUUID()}@tomato.test`,
              passwordHash: 'EVALUATION_ACCOUNT',
              role: UserRole.RIDER,

              rider: {
                create: {
                  name: `Evaluation Rider ${i + 1}`,
                  capacity: dto.rider_capacity,
                  activeOrders: 0,
                  availability: RiderAvailability.AVAILABLE,
                  lastSeenAt: new Date(),
                },
              },
            },
            include: {
              rider: true,
            },
          });

          const angle = i * 2.399963229728653;
          const distance = 0.001 + (i % 10) * 0.0001;

          const lat = Math.max(
            -90,
            Math.min(90, dto.near.lat + distance * Math.cos(angle)),
          );

          const lng = Math.max(
            -180,
            Math.min(
              180,
              dto.near.lng +
                (distance * Math.sin(angle)) /
                  Math.max(
                    0.01,
                    Math.abs(Math.cos((dto.near.lat * Math.PI) / 180)),
                  ),
            ),
          );

          await tx.riderLocation.create({
            data: {
              riderId: user.rider!.id,
              latitude: lat,
              longitude: lng,
            },
          });

          result.riders.push({
            id: user.rider!.id,
            userId: user.id,
            token: '',
            capacity: dto.rider_capacity,
            lat,
            lng,
          });
        }

        // Create restaurants.
        for (let i = 0; i < restaurants; i++) {
          const user = await tx.user.create({
            data: {
              email: `eval-restaurant-${randomUUID()}@tomato.test`,
              passwordHash: 'EVALUATION_ACCOUNT',
              role: UserRole.RESTAURANT,

              restaurant: {
                create: {
                  name: `Evaluation Restaurant ${i + 1}`,
                  latitude: dto.near.lat,
                  longitude: dto.near.lng,
                  isActive: true,
                },
              },
            },
            include: {
              restaurant: true,
            },
          });

          result.restaurants.push({
            id: user.restaurant!.id,
            userId: user.id,
            token: '',
          });
        }

        // Create customers.
        for (let i = 0; i < customers; i++) {
          const user = await tx.user.create({
            data: {
              email: `eval-customer-${randomUUID()}@tomato.test`,
              passwordHash: 'EVALUATION_ACCOUNT',
              role: UserRole.CUSTOMER,

              customer: {
                create: {},
              },
            },
            include: {
              customer: true,
            },
          });

          result.customers.push({
            id: user.customer!.id,
            userId: user.id,
            token: '',
          });
        }

        return result;
      },
      {
        maxWait: 10000,
        timeout: 30000,
      },
    );

    // Seed Redis GEO index after the database transaction commits.
    try {
      const pipeline = this.redis.client.pipeline();

      for (const rider of profiles.riders) {
        pipeline.geoadd('tomato:riders:geo', rider.lng, rider.lat, rider.id);
      }

      const results = await pipeline.exec();

      if (!results || results.some(([error]) => error !== null)) {
        throw new Error('Failed to seed rider GEO locations');
      }
    } catch {
      // Prevent dispatch from using riders whose Redis
      // location was not successfully indexed.
      if (profiles.riders.length > 0) {
        await this.prisma.rider.updateMany({
          where: {
            id: {
              in: profiles.riders.map((rider) => rider.id),
            },
          },
          data: {
            availability: RiderAvailability.OFFLINE,
          },
        });
      }

      throw new InternalServerErrorException(
        'Could not initialize rider location index',
      );
    }

    // Generate authentication tokens after profile creation.
    for (const rider of profiles.riders) {
      rider.token = await this.generateActorToken(rider.userId, UserRole.RIDER);
    }

    for (const restaurant of profiles.restaurants) {
      restaurant.token = await this.generateActorToken(
        restaurant.userId,
        UserRole.RESTAURANT,
      );
    }

    for (const customer of profiles.customers) {
      customer.token = await this.generateActorToken(
        customer.userId,
        UserRole.CUSTOMER,
      );
    }

    // Return evaluator-compatible response.
    return {
      riders: profiles.riders.map(({ id, token, capacity }) => ({
        id,
        token,
        capacity,
      })),

      restaurants: profiles.restaurants.map(({ id, token }) => ({
        id,
        token,
      })),

      customers: profiles.customers.map(({ id, token }) => ({
        id,
        token,
      })),
    };
  }
}
