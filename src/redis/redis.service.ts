import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';

import { ConfigService } from '@nestjs/config';
import { Redis } from 'ioredis';

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);

  readonly client: Redis;

  constructor(private readonly configService: ConfigService) {
    const redisUrl = this.configService.get<string>('redis.url');

    const redisOptions = {
      lazyConnect: true,
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
    };

    if (redisUrl) {
      // Render: connect using REDIS_URL
      this.client = new Redis(redisUrl, redisOptions);
    } else {
      // Local: connect using REDIS_HOST + REDIS_PORT + REDIS_PASSWORD
      this.client = new Redis({
        host: this.configService.getOrThrow<string>('redis.host'),
        port: this.configService.getOrThrow<number>('redis.port'),
        password: this.configService.get<string>('redis.password') || undefined,
        ...redisOptions,
      });
    }

    this.client.on('error', (error) => {
      this.logger.error(`Redis connection error: ${error.message}`);
    });
  }

  getClient(): Redis {
    return this.client;
  }

  duplicateClient(): Redis {
    return this.client.duplicate();
  }

  async onModuleInit(): Promise<void> {
    await this.client.connect();

    this.logger.log('Redis connected successfully');
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client.status === 'ready') {
      await this.client.quit();
    }
  }
}
