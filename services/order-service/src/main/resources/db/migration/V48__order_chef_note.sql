-- Taste note: the customer's own words for the chef ("less salt"), sent with the checkout. Separate from customer_note, which
-- only the chef sees. Nullable and additive; existing rows stay valid.

-- Fail fast instead of queueing behind long-running order transactions while the table is locked.
SET LOCAL lock_timeout = '5s';

ALTER TABLE order_schema.customer_order
    ADD COLUMN IF NOT EXISTS chef_note VARCHAR(200);

COMMENT ON COLUMN order_schema.customer_order.chef_note IS
    'Trimmed taste note for the chef (max 200 characters). Shown to the owning chef and to the customer who wrote it.';
