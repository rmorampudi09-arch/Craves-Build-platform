-- An order can now be refunded in part (an agreed change, a decided dispute) and still go on, so only the refund of the whole
-- order stays one per chef order. Part refunds are kept once by their request event (ux_refund_request_event).
SET LOCAL lock_timeout = '5s';

DROP INDEX IF EXISTS payment_schema.ux_refund_chef_sub_order;
CREATE UNIQUE INDEX ux_refund_chef_sub_order ON payment_schema.refund (chef_sub_order_id)
    WHERE chef_sub_order_id IS NOT NULL AND COALESCE(reason, '') NOT IN ('ORDER_CHANGED', 'DISPUTE_RESOLVED');
CREATE INDEX ix_refund_chef_sub_order ON payment_schema.refund (chef_sub_order_id) WHERE chef_sub_order_id IS NOT NULL;
