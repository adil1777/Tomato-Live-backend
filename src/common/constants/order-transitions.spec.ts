import { OrderStatus } from '../../generated/prisma/client.js';

import {
  ORDER_TRANSITIONS,
  canTransitionOrder,
} from './order-transitions.js';

describe('Order state machine', () => {
  it('should allow PLACED -> ACCEPTED', () => {
    expect(
      canTransitionOrder(
        OrderStatus.PLACED,
        OrderStatus.ACCEPTED,
      ),
    ).toBe(true);
  });

  it('should allow ACCEPTED -> READY', () => {
    expect(
      canTransitionOrder(
        OrderStatus.ACCEPTED,
        OrderStatus.READY,
      ),
    ).toBe(true);
  });

  it('should allow READY -> PICKED_UP', () => {
    expect(
      canTransitionOrder(
        OrderStatus.READY,
        OrderStatus.PICKED_UP,
      ),
    ).toBe(true);
  });

  it('should allow PICKED_UP -> DELIVERED', () => {
    expect(
      canTransitionOrder(
        OrderStatus.PICKED_UP,
        OrderStatus.DELIVERED,
      ),
    ).toBe(true);
  });

  it('should reject PLACED -> DELIVERED', () => {
    expect(
      canTransitionOrder(
        OrderStatus.PLACED,
        OrderStatus.DELIVERED,
      ),
    ).toBe(false);
  });

  it('should reject transitions from DELIVERED', () => {
    expect(ORDER_TRANSITIONS[OrderStatus.DELIVERED]).toEqual([]);
  });

  it('should reject transitions from CANCELLED', () => {
    expect(ORDER_TRANSITIONS[OrderStatus.CANCELLED]).toEqual([]);
  });
});