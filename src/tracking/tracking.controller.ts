import {
  Controller,
  Get,
  MessageEvent,
  Param,
  ParseUUIDPipe,
  Sse,
  UseGuards,
} from '@nestjs/common';

import { Observable, from, merge, of } from 'rxjs';
import { map, switchMap } from 'rxjs/operators';

import {
  ApiBearerAuth,
  ApiTags,
} from '@nestjs/swagger';

import { UserRole } from '../generated/prisma/client.js';

import { TrackingService } from './tracking.service.js';
import { TrackingGateway } from './tracking.gateway.js';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';

@ApiTags('Order Tracking')
@ApiBearerAuth()
@Controller('orders')
@UseGuards(JwtAuthGuard, RolesGuard)
export class TrackingController {
  constructor(
    private readonly trackingService: TrackingService,
    private readonly trackingGateway: TrackingGateway,
  ) {}

  @Get(':id/track')
  @Roles(UserRole.CUSTOMER)
  async getCurrentLocation(
    @CurrentUser() user: { id: string },
    @Param('id', ParseUUIDPipe) orderId: string,
  ) {
    await this.trackingService.authorizeTracking(
      user.id,
      orderId,
    );

    return {
      orderId,
      tracking: await this.trackingService.getCurrentTracking(
        orderId,
      ),
    };
  }

  @Sse(':id/track/stream')
  @Roles(UserRole.CUSTOMER)
  trackOrder(
    @CurrentUser() user: { id: string },
    @Param('id', ParseUUIDPipe) orderId: string,
  ): Observable<MessageEvent> {
    const authorization = from(
      this.trackingService.authorizeTracking(
        user.id,
        orderId,
      ),
    );

    return authorization.pipe(
      switchMap(() => {
        const initial = from(
          this.trackingService.getCurrentTracking(orderId),
        ).pipe(
          map((tracking) => ({
            type: 'tracking',
            data: tracking ?? {
              orderId,
              message: 'Waiting for rider location.',
            },
          })),
        );

        return merge(
          initial,
          this.trackingGateway.getStream(orderId).pipe(
            map((tracking) => ({
              type: 'tracking',
              data: tracking,
            })),
          ),
        );
      }),
    );
  }
}