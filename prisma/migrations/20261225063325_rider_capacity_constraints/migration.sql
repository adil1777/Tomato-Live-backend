ALTER TABLE "riders"
ADD CONSTRAINT "rider_capacity_valid"
CHECK ("capacity" > 0);

ALTER TABLE "riders"
ADD CONSTRAINT "rider_active_orders_valid"
CHECK (
  "activeOrders" >= 0
  AND "activeOrders" <= "capacity"
);