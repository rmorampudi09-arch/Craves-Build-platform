-- A customer may cancel a paid order until the chef accepts it (CUSTOMER_CANCELLED, a full refund like a chef's decline), and an
-- order can be changed or partly refunded after payment: a change both sides agreed to, or a dispute decided with money.
SET LOCAL lock_timeout = '5s';

ALTER TABLE order_schema.customer_order DROP CONSTRAINT IF EXISTS chk_customer_order_rejection_code;
ALTER TABLE order_schema.customer_order ADD CONSTRAINT chk_customer_order_rejection_code
    CHECK (chef_rejection_code IS NULL OR chef_rejection_code IN ('CHEF_DECLINED', 'CHEF_ACCEPTANCE_TIMEOUT', 'CUSTOMER_CANCELLED'))
    NOT VALID;

ALTER TABLE order_schema.customer_order DROP CONSTRAINT IF EXISTS chk_customer_order_refund_request;
ALTER TABLE order_schema.customer_order ADD CONSTRAINT chk_customer_order_refund_request
    CHECK (
        refund_requested_at IS NULL
        OR (
            status IN ('CHEF_REJECTED', 'CANCELLED', 'REFUND_PENDING', 'REFUNDED', 'REFUND_FAILED')
            AND chef_rejection_code IS NOT NULL
            AND refund_requested_amount IS NOT NULL
            AND refund_requested_amount > 0
        )
    )
    NOT VALID;

-- One row per agreed change or decided dispute (its id in advanced-features-service), so applying it twice changes nothing.
-- The order's own lines, totals and finance snapshot stay as sold; this says what is different now and what goes back.
-- lines: [{orderItemId, kind, itemName, quantityBefore, quantityAfter, substituteName}], never anyone's words.
CREATE TABLE order_schema.order_change (
    id                        UUID          PRIMARY KEY,
    order_id                  UUID          NOT NULL REFERENCES order_schema.customer_order (id),
    kind                      VARCHAR(20)   NOT NULL CHECK (kind IN ('ORDER_CHANGED', 'DISPUTE_RESOLVED')),
    lines                     JSONB         NOT NULL CHECK (jsonb_typeof(lines) = 'array'),
    refund_amount             NUMERIC(12,2) NOT NULL CHECK (refund_amount >= 0),
    refund_status             VARCHAR(20)   CHECK (refund_status IN ('REQUESTED', 'REFUND_PENDING', 'REFUNDED', 'REFUND_FAILED')),
    -- The REFUND_REQUESTED event that asked for the money; every refund status names it as its cause.
    request_event_id          UUID          UNIQUE,
    refund_id                 UUID          UNIQUE,
    refund_reference          VARCHAR(40),
    refund_status_updated_at  TIMESTAMPTZ,
    created_at                TIMESTAMPTZ   NOT NULL DEFAULT now(),
    CHECK ((refund_amount > 0) = (refund_status IS NOT NULL)),
    CHECK ((refund_amount > 0) = (request_event_id IS NOT NULL))
);
CREATE INDEX ix_order_change_order ON order_schema.order_change (order_id, created_at);
