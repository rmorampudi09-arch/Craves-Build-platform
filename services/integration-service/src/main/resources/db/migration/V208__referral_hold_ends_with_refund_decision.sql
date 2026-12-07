-- A refund also holds every chef who earned a referral reward on the refunded order (V145). Owner, 8 Dec 2026: that hold
-- ends when an admin decides the refund (ChefRefundResponsibilityService lifts it). Here: a later write to a decided
-- refund must not put it back. V145's function, unchanged except for the decision check.
CREATE OR REPLACE FUNCTION payment_schema.hold_referral_refund_recipients() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE recipient UUID;
BEGIN
 IF NEW.status NOT IN ('FAILED','CANCELLED') AND NEW.chef_sub_order_id IS NOT NULL
  AND NOT EXISTS(SELECT 1 FROM payment_schema.finance_refund_responsibility d WHERE d.refund_id=NEW.id) THEN
  FOR recipient IN SELECT DISTINCT beneficiary_id FROM payment_schema.chef_referral_posting
    WHERE chef_order_id=NEW.chef_sub_order_id ORDER BY beneficiary_id LOOP
   PERFORM pg_advisory_xact_lock(hashtextextended('chef-payout/'||recipient::text,0));
   PERFORM payment_schema.ensure_referral_settlement_hold(recipient);
  END LOOP;
 END IF;
 RETURN NULL;
END;$$;
