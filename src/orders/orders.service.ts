import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../database/prisma.service.js';
import { CreateOrderDto } from './dto/create-order.dto.js';

import { ForbiddenException } from '@nestjs/common';
import {
  OrderStatus,
  UserRole,
  OutboxStatus,
  RiderAvailability,
} from '../generated/prisma/client.js';
import {
  assertOrderTransition,
  assertRoleCanTransition,
} from './orders-state-machine.js';
import { DispatchService } from '../dispatch/dispatch.service.js';
import { canTransitionOrder } from '../common/constants/order-transitions.js';

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly dispatchService: DispatchService,
  ) {}

  async createOrder(
    userId: string,
    idempotencyKey: string,
    dto: CreateOrderDto,
  ) {
    if (!idempotencyKey?.trim() || idempotencyKey.length > 128) {
      throw new BadRequestException(
        'A valid Idempotency-Key header is required.',
      );
    }

    // Resolve the customer profile from the authenticated user.
    const customer = await this.prisma.customer.findUnique({
      where: { userId },
      select: { id: true },
    });

    if (!customer) {
      throw new NotFoundException('Customer profile not found.');
    }

    const scope = `customer:${customer.id}`;
    const requestHash = this.createRequestHash(dto);

    // Fast path for a previously completed request.
    const existing = await this.prisma.idempotencyRecord.findUnique({
      where: {
        scope_key: {
          scope,
          key: idempotencyKey,
        },
      },
    });

    if (existing) {
      return this.resolveExistingRequest(existing, requestHash);
    }

    try {
      return await this.prisma.$transaction(
        async (tx) => {
          // The unique (scope, key) constraint protects concurrent requests.
          await tx.idempotencyRecord.create({
            data: {
              scope,
              key: idempotencyKey,
              requestHash,
            },
          });

          const restaurant = await tx.restaurant.findFirst({
            where: {
              id: dto.restaurantId,
              isActive: true,
            },
            select: { id: true },
          });

          if (!restaurant) {
            throw new NotFoundException('Restaurant not found or inactive.');
          }

          // Combine duplicate menu item IDs into one order line.
          const quantities = new Map<string, number>();

          for (const item of dto.items) {
            quantities.set(
              item.menuItemId,
              (quantities.get(item.menuItemId) ?? 0) + item.quantity,
            );
          }

          const menuItemIds = [...quantities.keys()];

          const menuItems = await tx.menuItem.findMany({
            where: {
              id: { in: menuItemIds },
              restaurantId: restaurant.id,
              isAvailable: true,
            },
            select: {
              id: true,
              name: true,
              price: true,
            },
          });

          if (menuItems.length !== menuItemIds.length) {
            throw new BadRequestException(
              'One or more menu items are unavailable or do not belong to this restaurant.',
            );
          }

          const orderLines = menuItems.map((menuItem) => {
            const quantity = quantities.get(menuItem.id)!;
            const subtotal = menuItem.price * quantity;

            if (!Number.isSafeInteger(subtotal)) {
              throw new BadRequestException('Invalid order item total.');
            }

            return {
              menuItemId: menuItem.id,
              name: menuItem.name,
              quantity,
              unitPrice: menuItem.price,
              subtotal,
            };
          });

          const total = orderLines.reduce(
            (sum, item) => sum + item.subtotal,
            0,
          );

          if (!Number.isSafeInteger(total)) {
            throw new BadRequestException('Invalid order total.');
          }

          const order = await tx.order.create({
            data: {
              customerId: customer.id,
              restaurantId: restaurant.id,
              total,
              deliveryAddress: dto.deliveryAddress,
              deliveryLat: dto.deliveryLat,
              deliveryLng: dto.deliveryLng,
              status: 'PLACED',
              items: {
                create: orderLines,
              },
              payment: {
                create: {
                  amount: total,
                  status: 'PENDING',
                  provider: 'MOCK',
                },
              },
            },
            include: {
              items: true,
              payment: true,
            },
          });

          // Persist the event in the same transaction.
          // A worker will publish/process it after the transaction commits.
          await tx.outboxEvent.create({
            data: {
              aggregateType: 'ORDER',
              aggregateId: order.id,
              eventType: 'ORDER_CREATED',
              payload: {
                orderId: order.id,
                customerId: customer.id,
                restaurantId: restaurant.id,
              } as Prisma.InputJsonValue,
              status: 'PENDING',
            },
          });

          await tx.idempotencyRecord.update({
            where: {
              scope_key: {
                scope,
                key: idempotencyKey,
              },
            },
            data: {
              resourceId: order.id,
            },
          });

          return order;
        },
        {
          maxWait: 10_000,
          timeout: 15_000,
        },
      );
    } catch (error) {
      // Two simultaneous requests may race to insert the same key.
      // The losing transaction rolls back; return the winner's order.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const concurrentRecord = await this.prisma.idempotencyRecord.findUnique(
          {
            where: {
              scope_key: {
                scope,
                key: idempotencyKey,
              },
            },
          },
        );

        if (concurrentRecord) {
          return this.resolveExistingRequest(concurrentRecord, requestHash);
        }
      }

      throw error;
    }
  }

  private createRequestHash(dto: CreateOrderDto): string {
    const normalizedRequest = {
      restaurantId: dto.restaurantId,
      deliveryAddress: dto.deliveryAddress.trim(),
      deliveryLat: dto.deliveryLat,
      deliveryLng: dto.deliveryLng,
      items: [...dto.items]
        .map((item) => ({
          menuItemId: item.menuItemId,
          quantity: item.quantity,
        }))
        .sort((a, b) => a.menuItemId.localeCompare(b.menuItemId)),
    };

    return require('node:crypto')
      .createHash('sha256')
      .update(JSON.stringify(normalizedRequest))
      .digest('hex');
  }

  private async resolveExistingRequest(
    record: {
      requestHash: string;
      resourceId: string | null;
    },
    requestHash: string,
  ) {
    if (record.requestHash !== requestHash) {
      throw new ConflictException(
        'This Idempotency-Key was already used with a different request.',
      );
    }

    if (!record.resourceId) {
      throw new ConflictException(
        'The original request has not completed. Please retry shortly.',
      );
    }

    const order = await this.prisma.order.findUnique({
      where: { id: record.resourceId },
      include: {
        items: true,
        payment: true,
      },
    });

    if (!order) {
      throw new NotFoundException('The original order no longer exists.');
    }

    return order;
  }

  async getOrder(userId: string, role: UserRole, orderId: string) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        items: true,
        payment: true,
        customer: {
          select: { userId: true },
        },
        restaurant: {
          select: { userId: true },
        },
        rider: {
          select: { userId: true },
        },
        events: {
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    if (!order) {
      throw new NotFoundException('Order not found.');
    }

    this.assertOrderAccess(order, userId, role);

    return order;
  }

  async updateOrderStatus(
    userId: string,
    role: UserRole,
    orderId: string,
    nextStatus: OrderStatus,
  ) {
    assertRoleCanTransition(role, nextStatus);

    return this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({
        where: { id: orderId },
        include: {
          customer: { select: { userId: true } },
          restaurant: { select: { userId: true } },
          rider: { select: { userId: true } },
          payment: { select: { status: true } },
        },
      });

      if (!order) {
        throw new NotFoundException('Order not found.');
      }

      this.assertOrderAccess(order, userId, role);

      assertOrderTransition(order.status, nextStatus);

      // Payment confirmation must be handled by the signed webhook.
      if (
        order.status === OrderStatus.PLACED &&
        nextStatus !== OrderStatus.CANCELLED
      ) {
        throw new BadRequestException(
          'Order cannot be accepted before payment confirmation.',
        );
      }

      // A restaurant cannot mark an order ready until it is accepted.
      if (
        role === UserRole.RESTAURANT &&
        nextStatus !== OrderStatus.READY &&
        nextStatus !== OrderStatus.CANCELLED
      ) {
        throw new ForbiddenException('Invalid restaurant operation.');
      }

      // A rider must already be assigned to this order.
      if (role === UserRole.RIDER && !order.riderId) {
        throw new ForbiddenException('No rider is assigned to this order.');
      }

      // Conditional update protects against concurrent status changes.
      const result = await tx.order.updateMany({
        where: {
          id: orderId,
          status: order.status,
        },
        data: {
          status: nextStatus,
        },
      });

      if (result.count !== 1) {
        throw new ConflictException(
          'Order status changed concurrently. Please refresh and retry.',
        );
      }

      await tx.orderEvent.create({
        data: {
          orderId,
          fromStatus: order.status,
          toStatus: nextStatus,
          eventType: 'STATUS_CHANGED',
          metadata: {
            changedBy: userId,
            role,
          },
        },
      });

      await tx.outboxEvent.create({
        data: {
          aggregateType: 'ORDER',
          aggregateId: orderId,
          eventType: 'ORDER_STATUS_CHANGED',
          payload: {
            orderId,
            fromStatus: order.status,
            toStatus: nextStatus,
          },
          status: 'PENDING',
        },
      });

      if (nextStatus === OrderStatus.READY) {
        await tx.outboxEvent.create({
          data: {
            aggregateType: 'ORDER',
            aggregateId: order.id,
            eventType: 'ORDER_READY',
            payload: {
              orderId: order.id,
            },
            status: OutboxStatus.PENDING,
          },
        });
      }

      return tx.order.findUnique({
        where: { id: orderId },
        include: {
          items: true,
          payment: true,
        },
      });
    });
  }

  private assertOrderAccess(
    order: {
      customer: { userId: string };
      restaurant: { userId: string };
      rider: { userId: string } | null;
    },
    userId: string,
    role: UserRole,
  ): void {
    if (role === UserRole.ADMIN) {
      return;
    }

    const isOwner =
      (role === UserRole.CUSTOMER && order.customer.userId === userId) ||
      (role === UserRole.RESTAURANT && order.restaurant.userId === userId) ||
      (role === UserRole.RIDER && order.rider?.userId === userId);

    if (!isOwner) {
      throw new ForbiddenException('You are not allowed to access this order.');
    }
  }

 private async transitionOrder(
  orderId: string,
  nextStatus: OrderStatus,
): Promise<void> {
  await this.prisma.$transaction(async (tx) => {
    // All assignment and lifecycle operations must lock
    // the order before locking its rider.
    const locked = await tx.$queryRaw<
      Array<{ id: string }>
    >`
      SELECT id
      FROM orders
      WHERE id = ${orderId}
      FOR UPDATE
    `;

    if (locked.length === 0) {
      throw new NotFoundException('Order not found.');
    }

    const order = await tx.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        status: true,
        riderId: true,
      },
    });

    if (!order) {
      throw new NotFoundException('Order not found.');
    }

    const previousStatus = order.status;

    if (!canTransitionOrder(previousStatus, nextStatus)) {
      throw new ConflictException(
        `Invalid order transition: ${previousStatus} -> ${nextStatus}`,
      );
    }

    // Release capacity in the same transaction as the
    // terminal status change.
    if (
      nextStatus === OrderStatus.DELIVERED ||
      nextStatus === OrderStatus.CANCELLED
    ) {
      if (order.riderId) {
        const lockedRiders = await tx.$queryRaw<
          Array<{ id: string }>
        >`
          SELECT id
          FROM riders
          WHERE id = ${order.riderId}
          FOR UPDATE
        `;

        if (lockedRiders.length === 0) {
          throw new NotFoundException('Rider not found.');
        }

        const rider = await tx.rider.findUnique({
          where: { id: order.riderId },
          select: {
            id: true,
            activeOrders: true,
            capacity: true,
          },
        });

        if (!rider || rider.activeOrders <= 0) {
          throw new ConflictException(
            'Rider capacity counter is inconsistent.',
          );
        }

        const activeOrders = rider.activeOrders - 1;

        await tx.rider.update({
          where: { id: rider.id },
          data: {
            activeOrders,
            availability:
              activeOrders < rider.capacity
                ? RiderAvailability.AVAILABLE
                : RiderAvailability.BUSY,
          },
        });

        await tx.orderEvent.create({
          data: {
            orderId,
            fromStatus: previousStatus,
            toStatus: nextStatus,
            eventType: 'RIDER_CAPACITY_RELEASED',
            metadata: {
              riderId: rider.id,
              activeOrders,
            },
          },
        });
      }
    }

    await tx.order.update({
      where: { id: orderId },
      data: {
        status: nextStatus,
        ...(nextStatus === OrderStatus.DELIVERED
          ? { deliveredAt: new Date() }
          : {}),
      },
    });

    await tx.orderEvent.create({
      data: {
        orderId,
        fromStatus: previousStatus,
        toStatus: nextStatus,
        eventType: 'ORDER_STATUS_CHANGED',
        metadata: {},
      },
    });

    await tx.outboxEvent.create({
      data: {
        aggregateType: 'ORDER',
        aggregateId: orderId,
        eventType:
          nextStatus === OrderStatus.DELIVERED
            ? 'ORDER_DELIVERED'
            : nextStatus === OrderStatus.CANCELLED
              ? 'ORDER_CANCELLED'
              : nextStatus === OrderStatus.PICKED_UP
                ? 'ORDER_PICKED_UP'
                : nextStatus === OrderStatus.READY
                  ? 'ORDER_READY'
                  : 'ORDER_STATUS_CHANGED',
        payload: {
          orderId,
          previousStatus,
          nextStatus,
          riderId: order.riderId,
        },
        status: OutboxStatus.PENDING,
      },
    });
  });
}
}
