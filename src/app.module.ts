import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';

import { ConfigModule } from '@nestjs/config';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';

import configuration from './config/configuration.js';
import { envValidationSchema } from './config/env.validation.js';

import { DatabaseModule } from './database/database.module.js';
import { RedisModule } from './redis/redis.module.js';
import { AuthModule } from './auth/auth.module.js';
import { EvaluationModule } from './evaluation/evaluation.module.js';
import { OrdersModule } from './orders/orders.module.js';
import { OrderEventsModule } from './order-events/orders-events.module.js';
import { RidersModule } from './riders/riders.module.js';
import { DispatchModule } from './dispatch/dispatch.module.js';
import { BullModule } from '@nestjs/bullmq';
import { ConfigService } from '@nestjs/config';
import { TrackingModule } from './tracking/tracking.module.js';
import { PaymentsModule } from './payments/payments.module.js';
import { ScheduleModule } from '@nestjs/schedule';
import { OutboxModule } from './outbox/outbox.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { HealthModule } from './health/health.module.js';

@Module({
  imports: [
    ScheduleModule.forRoot(),
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration],
      validationSchema: envValidationSchema,
    }),

    ThrottlerModule.forRoot([
      {
        name: 'default',
        ttl: 60_000,
        limit: 120,
      },
    ]),

    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const redisUrl = config.get<string>('redis.url');

        if (redisUrl) {
          const parsedUrl = new URL(redisUrl);

          return {
            connection: {
              host: parsedUrl.hostname,
              port: Number(parsedUrl.port) || 6379,
              username: parsedUrl.username
                ? decodeURIComponent(parsedUrl.username)
                : undefined,
              password: parsedUrl.password
                ? decodeURIComponent(parsedUrl.password)
                : undefined,
              ...(parsedUrl.protocol === 'rediss:' ? { tls: {} } : {}),
              maxRetriesPerRequest: null,
            },
          };
        }

        return {
          connection: {
            host: config.getOrThrow<string>('redis.host'),
            port: config.getOrThrow<number>('redis.port'),
            password: config.get<string>('redis.password') || undefined,
            maxRetriesPerRequest: null,
          },
        };
      },
    }),

    DatabaseModule,
    RedisModule,
    AuthModule,
    EvaluationModule,
    OrdersModule,
    OrderEventsModule,
    RidersModule,
    DispatchModule,
    TrackingModule,
    PaymentsModule,
    OutboxModule,
    NotificationsModule,
    HealthModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule {}
