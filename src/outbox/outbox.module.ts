import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';

import { OutboxService } from './outbox.service.js';
import { DISPATCH_QUEUE } from '../common/constants/dispatch.constants.js';

@Module({
  imports: [
    BullModule.registerQueue(
      { name: DISPATCH_QUEUE },
      { name: 'notifications' },
    ),
  ],
  providers: [OutboxService],
  exports: [OutboxService],
})
export class OutboxModule {}