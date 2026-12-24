import { Module } from '@nestjs/common';

import { TrackingController } from './tracking.controller.js';
import { TrackingService } from './tracking.service.js';
import { TrackingGateway } from './tracking.gateway.js';

@Module({
  controllers: [TrackingController],
  providers: [
    TrackingService,
    TrackingGateway,
  ],
  exports: [TrackingService],
})
export class TrackingModule {}