-- M24 party orders: the one checkout made from an accepted party quote. The primary key is what makes it "once per quote";
-- reported_at is set when the advanced service has been told the order id.
CREATE TABLE order_schema.party_order_checkout (
    bulk_order_id UUID PRIMARY KEY,
    checkout_id UUID UNIQUE REFERENCES order_schema.checkout(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    reported_at TIMESTAMPTZ
);
