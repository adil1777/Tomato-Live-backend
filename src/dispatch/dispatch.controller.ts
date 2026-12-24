import {
  Controller,
  Param,
  ParseUUIDPipe,
  Post,
  Body,
  UseGuards,
  Get,
} from '@nestjs/common';

import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import { UserRole } from '../generated/prisma/client.js';

import { DispatchService } from './dispatch.service.js';
import { RejectOfferDto } from './dto/reject-offer.dto.js';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';

@ApiTags('Rider Offers')
@ApiBearerAuth()
@Controller('riders/:id/offers')
@UseGuards(JwtAuthGuard, RolesGuard)
export class DispatchController {
  constructor(private readonly dispatchService: DispatchService) {}

  @Post(':offerId/accept')
  @Roles(UserRole.RIDER)
  acceptOffer(
    @CurrentUser() user: { id: string },
    @Param('id', ParseUUIDPipe) riderId: string,
    @Param('offerId', ParseUUIDPipe) offerId: string,
  ) {
    return this.dispatchService.acceptOffer(user.id, riderId, offerId);
  }

  @Post(':offerId/reject')
  @Roles(UserRole.RIDER)
  rejectOffer(
    @CurrentUser() user: { id: string },
    @Param('id', ParseUUIDPipe) riderId: string,
    @Param('offerId', ParseUUIDPipe) offerId: string,
    @Body() dto: RejectOfferDto,
  ) {
    return this.dispatchService.rejectOffer(
      user.id,
      riderId,
      offerId,
      dto.reason,
    );
  }

  @Get()
  @Roles(UserRole.RIDER)
  getRiderOffers(
    @CurrentUser() user: { id: string },
    @Param('id', ParseUUIDPipe) riderId: string,
  ) {
    return this.dispatchService.getRiderOffers(user.id, riderId);
  }
}
