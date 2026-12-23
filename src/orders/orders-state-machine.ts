import { BadRequestException } from '@nestjs/common';
import { OrderStatus, UserRole } from '../generated/prisma/client.js';

const transitions: Record<OrderStatus, OrderStatus[]> = {
  PLACED: [OrderStatus.CANCELLED],
  ACCEPTED: [OrderStatus.READY, OrderStatus.CANCELLED],
  READY: [OrderStatus.PICKED_UP, OrderStatus.CANCELLED],
  PICKED_UP: [OrderStatus.DELIVERED],
  DELIVERED: [],
  CANCELLED: [],
};

export function assertOrderTransition(
  current: OrderStatus,
  next: OrderStatus,
): void {
  if (!transitions[current].includes(next)) {
    throw new BadRequestException(
      `Invalid order transition: ${current} -> ${next}`,
    );
  }
}

export function assertRoleCanTransition(
  role: UserRole,
  next: OrderStatus,
): void {
  const permissions: Record<UserRole, OrderStatus[]> = {
    CUSTOMER: [OrderStatus.CANCELLED],
    RESTAURANT: [OrderStatus.READY, OrderStatus.CANCELLED],
    RIDER: [OrderStatus.PICKED_UP, OrderStatus.DELIVERED],
    ADMIN: [
      OrderStatus.CANCELLED,
      OrderStatus.READY,
      OrderStatus.PICKED_UP,
      OrderStatus.DELIVERED,
    ],
  };

  if (!permissions[role].includes(next)) {
    throw new BadRequestException(
      `Your role is not allowed to change an order to ${next}.`,
    );
  }
}