-- M24b: the M07 portion holds a checkout reserved (bound in M07, not confirmed), and the work that confirms them after payment
-- or gives them back when the checkout is cancelled or left unpaid. One row per hold; shaped like promotion_checkout_benefit (V42).
CREATE TABLE order_schema.batch_hold_checkout (
 hold_id UUID PRIMARY KEY,
 checkout_id UUID NOT NULL REFERENCES order_schema.checkout(id),
 chef_order_id UUID NOT NULL,
 customer_id UUID NOT NULL,
 menu_item_id UUID NOT NULL,
 state VARCHAR(20) NOT NULL DEFAULT 'RESERVED' CHECK (state IN ('RESERVED','CONFIRMING','CONFIRMED','RELEASING','RELEASED','REVIEW')),
 lease_id UUID, lease_until TIMESTAMPTZ, attempts INTEGER NOT NULL DEFAULT 0,
 next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(), last_code VARCHAR(80),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 CHECK ((lease_id IS NULL) = (lease_until IS NULL))
);
CREATE INDEX batch_hold_checkout_due ON order_schema.batch_hold_checkout(next_attempt_at, hold_id) WHERE state IN ('CONFIRMING','RELEASING');
CREATE INDEX batch_hold_checkout_open ON order_schema.batch_hold_checkout(checkout_id) WHERE state IN ('RESERVED','RELEASING','RELEASED');
CREATE FUNCTION order_schema.guard_batch_hold_checkout() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP IN ('DELETE','TRUNCATE') THEN RAISE EXCEPTION 'Batch hold checkout evidence is immutable' USING ERRCODE='55000'; END IF;
 -- A released hold is final, except that a payment arriving afterwards sends it to staff (REVIEW).
 IF ROW(NEW.hold_id,NEW.checkout_id,NEW.chef_order_id,NEW.customer_id,NEW.menu_item_id,NEW.created_at)
    IS DISTINCT FROM ROW(OLD.hold_id,OLD.checkout_id,OLD.chef_order_id,OLD.customer_id,OLD.menu_item_id,OLD.created_at)
    OR (OLD.state = 'RELEASED' AND NEW.state NOT IN ('RELEASED','REVIEW')) THEN RAISE EXCEPTION 'Batch hold checkout identity cannot change' USING ERRCODE='55000'; END IF;
 RETURN NEW; END; $$;
CREATE TRIGGER batch_hold_checkout_guard BEFORE UPDATE OR DELETE ON order_schema.batch_hold_checkout FOR EACH ROW EXECUTE FUNCTION order_schema.guard_batch_hold_checkout();
CREATE TRIGGER batch_hold_checkout_no_truncate BEFORE TRUNCATE ON order_schema.batch_hold_checkout FOR EACH STATEMENT EXECUTE FUNCTION order_schema.guard_batch_hold_checkout();
