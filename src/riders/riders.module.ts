import { Module } from '@nestjs/common';
import { RidersController } from './riders.controller.js';
import { RiderLocationService } from './rider-location.service.js';
import { TrackingModule } from '../tracking/tracking.module.js';
import { RidersService } from './riders.service.js';

@Module({
  imports: [TrackingModule],
  controllers: [RidersController],
  providers: [RidersService,RiderLocationService],
  exports: [RidersService,RiderLocationService],
})
export class RidersModule {}
