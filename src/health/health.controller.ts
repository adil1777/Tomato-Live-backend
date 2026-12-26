
import {
  Controller,
  Get,
  HttpCode,
  ServiceUnavailableException,
} from '@nestjs/common';

import { PrismaService } from '../database/prisma.service.js';
import { RedisService } from '../redis/redis.service.js';

@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  @Get()
  @HttpCode(200)
  async checkHealth() {
    const services = {
      database: 'up',
      redis: 'up',
    };

    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      services.database = 'down';
    }

    try {
      await this.redis.client.ping();
    } catch {
      services.redis = 'down';
    }

    const isHealthy =
      services.database === 'up' &&
      services.redis === 'up';

    const response = {
      status: isHealthy ? 'ok' : 'error',
      timestamp: new Date().toISOString(),
      services,
    };

    if (!isHealthy) {
      throw new ServiceUnavailableException(response);
    }

    return response;
  }
}
