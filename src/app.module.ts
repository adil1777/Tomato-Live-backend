
import { Module } from '@nestjs/common';

import { ConfigModule } from '@nestjs/config';

import configuration from './config/configuration.js';
import { envValidationSchema } from './config/env.validation.js';

import { DatabaseModule } from './database/database.module.js';
import { RedisModule } from './redis/redis.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration],
      validationSchema: envValidationSchema,
    }),

    DatabaseModule,
    RedisModule,
  ],
})
export class AppModule {}
