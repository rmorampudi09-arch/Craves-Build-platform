-- M24: the order placed from an accepted quote (order-service creates it, once per request). Null until the customer places it.
ALTER TABLE adv_bulk_orders.request ADD COLUMN order_id uuid;
