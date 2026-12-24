import {
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';

import { Observable, Subject } from 'rxjs';
import { Redis } from 'ioredis';

import { RedisService } from '../redis/redis.service.js';
import { TrackingUpdate } from './types/tracking-update.type.js';

const TRACKING_CHANNEL = 'tomato:tracking:updates';

@Injectable()
export class TrackingGateway
  implements OnModuleInit, OnModuleDestroy
{
  private subscriber!: Redis;

  private readonly subjects = new Map<
    string,
    Subject<TrackingUpdate>
  >();

  constructor(
    private readonly redisService: RedisService,
  ) {}

  async onModuleInit(): Promise<void> {
    this.subscriber = this.redisService.duplicateClient();

    await this.subscriber.subscribe(TRACKING_CHANNEL);

    this.subscriber.on('message', (_channel, message) => {
      try {
        const update = JSON.parse(message) as TrackingUpdate;

        this.subjects.get(update.orderId)?.next(update);
      } catch {
        // Ignore malformed messages.
      }
    });
  }

  getStream(orderId: string): Observable<TrackingUpdate> {
    return new Observable((observer) => {
      let subject = this.subjects.get(orderId);

      if (!subject) {
        subject = new Subject<TrackingUpdate>();
        this.subjects.set(orderId, subject);
      }

      const subscription = subject.subscribe(observer);

      return () => {
        subscription.unsubscribe();

        if (subject?.observers.length === 0) {
          subject.complete();
          this.subjects.delete(orderId);
        }
      };
    });
  }

  async onModuleDestroy(): Promise<void> {
    if (this.subscriber) {
      await this.subscriber.unsubscribe(TRACKING_CHANNEL);
      await this.subscriber.quit();
    }

    for (const subject of this.subjects.values()) {
      subject.complete();
    }

    this.subjects.clear();
  }
}