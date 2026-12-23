import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { UserRole } from '../generated/prisma/client.js';

import { RiderLocationService } from './rider-location.service.js';
import { UpdateLocationDto } from './dto/update-location.dto.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

@ApiTags('Riders')
@ApiBearerAuth()
@Controller('riders')
@UseGuards(JwtAuthGuard, RolesGuard)
export class RidersController {
  constructor(
    private readonly riderLocationService: RiderLocationService,
  ) {}

  @Post(':id/location')
  @Roles(UserRole.RIDER)
  updateLocation(
    @CurrentUser() user: { id: string },
    @Param('id') riderId: string,
    @Body() dto: UpdateLocationDto,
  ) {
    return this.riderLocationService.updateLocation(
      user.id,
      riderId,
      dto,
    );
  }

  @Get(':id/location')
  @Roles(UserRole.RIDER, UserRole.ADMIN)
  getLocation(@Param('id') riderId: string) {
    return this.riderLocationService.getLocation(riderId);
  }
}