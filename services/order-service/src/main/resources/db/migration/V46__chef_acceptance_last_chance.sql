ALTER TABLE order_schema.customer_order
    ADD COLUMN IF NOT EXISTS chef_acceptance_last_chance_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS chef_acceptance_last_chance_recorded_at TIMESTAMPTZ;

COMMENT ON COLUMN order_schema.customer_order.chef_acceptance_last_chance_at IS
    'When the chef''s last-chance phase begins. Null for orders on the minutes-only timing.';
