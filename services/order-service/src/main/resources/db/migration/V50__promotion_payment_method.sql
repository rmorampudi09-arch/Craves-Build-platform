-- M28e: the one way to pay the offer is kept for (null: any), and the way the paid checkout really used when that was another one.
ALTER TABLE order_schema.promotion_checkout_benefit
 ADD COLUMN payment_method VARCHAR(10) CHECK (payment_method IN ('UPI','CARD','NETBANKING','WALLET')),
 ADD COLUMN paid_with_other_method VARCHAR(40);
CREATE OR REPLACE FUNCTION order_schema.guard_promotion_checkout_benefit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP IN ('DELETE','TRUNCATE') THEN RAISE EXCEPTION 'Promotion checkout evidence is immutable' USING ERRCODE='55000'; END IF;
 IF ROW(NEW.checkout_id,NEW.customer_id,NEW.redemption_id,NEW.promotion_id,NEW.discount_paise,NEW.gross_paise,NEW.created_at,NEW.payment_method)
    IS DISTINCT FROM ROW(OLD.checkout_id,OLD.customer_id,OLD.redemption_id,OLD.promotion_id,OLD.discount_paise,OLD.gross_paise,OLD.created_at,OLD.payment_method)
    OR OLD.state = 'RELEASED' THEN RAISE EXCEPTION 'Promotion checkout identity cannot change' USING ERRCODE='55000'; END IF;
 RETURN NEW; END; $$;
