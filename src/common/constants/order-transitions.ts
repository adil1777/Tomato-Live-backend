import { OrderStatus } from '../../generated/prisma/client.js';

export const ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  [OrderStatus.PLACED]: [OrderStatus.ACCEPTED, OrderStatus.CANCELLED],

  [OrderStatus.ACCEPTED]: [OrderStatus.READY, OrderStatus.CANCELLED],

  [OrderStatus.READY]: [OrderStatus.PICKED_UP, OrderStatus.CANCELLED],

  [OrderStatus.PICKED_UP]: [OrderStatus.DELIVERED],

  [OrderStatus.DELIVERED]: [],

  [OrderStatus.CANCELLED]: [],
};

export function canTransitionOrder(
  current: OrderStatus,
  next: OrderStatus,
): boolean {
  return ORDER_TRANSITIONS[current].includes(next);
}
