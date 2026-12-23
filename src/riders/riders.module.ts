import { Module } from '@nestjs/common';
import { RidersController } from './riders.controller.js';
import { RiderLocationService } from './rider-location.service.js';

@Module({
  controllers: [RidersController],
  providers: [RiderLocationService],
  exports: [RiderLocationService],
})
export class RidersModule {}