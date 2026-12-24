import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';

import { DISPATCH_QUEUE } from '../common/constants/dispatch.constants.js';
import { DispatchService } from './dispatch.service.js';
import { DispatchProcessor } from './dispatch.processor.js';

import { RidersModule } from '../riders/riders.module.js';
import { DispatchController } from './dispatch.controller.js';

@Module({
  imports: [
    BullModule.registerQueue(
      { name: DISPATCH_QUEUE },
      { name: 'notifications' },
    ),
    RidersModule,
  ],
  controllers: [DispatchController],
  providers: [DispatchService, DispatchProcessor],
  exports: [DispatchService],
})
export class DispatchModule {}
