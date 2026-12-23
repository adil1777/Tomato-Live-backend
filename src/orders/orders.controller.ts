import { Body, Controller, Headers, Post, UseGuards,Param,
  ParseUUIDPipe, Get } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { UserRole } from '../generated/prisma/client.js';

import { OrdersService } from './orders.service.js';
import { CreateOrderDto } from './dto/create-order.dto.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';

import { UpdateOrderStatusDto } from './dto/update-order-status.dto.js';

@ApiTags('Orders')
@ApiBearerAuth()
@Controller('orders')
@UseGuards(JwtAuthGuard, RolesGuard)
export class OrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  @Post()
  @Roles(UserRole.CUSTOMER)
  @ApiOperation({ summary: 'Create a new order' })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'Unique key for safely retrying an order request.',
  })
  createOrder(
    @CurrentUser() user: { id: string },
    @Headers('idempotency-key') idempotencyKey: string,
    @Body() dto: CreateOrderDto,
  ) {
    return this.ordersService.createOrder(user.id, idempotencyKey, dto);
  }

  @Get(':id')
@Roles(
  UserRole.CUSTOMER,
  UserRole.RESTAURANT,
  UserRole.RIDER,
  UserRole.ADMIN,
)
getOrder(
  @CurrentUser() user: { id: string; role: UserRole },
  @Param('id', ParseUUIDPipe) orderId: string,
) {
  return this.ordersService.getOrder(
    user.id,
    user.role,
    orderId,
  );
}

@Post(':id/status')
@Roles(
  UserRole.CUSTOMER,
  UserRole.RESTAURANT,
  UserRole.RIDER,
  UserRole.ADMIN,
)
updateOrderStatus(
  @CurrentUser() user: { id: string; role: UserRole },
  @Param('id', ParseUUIDPipe) orderId: string,
  @Body() dto: UpdateOrderStatusDto,
) {
  return this.ordersService.updateOrderStatus(
    user.id,
    user.role,
    orderId,
    dto.status,
  );
}
}
