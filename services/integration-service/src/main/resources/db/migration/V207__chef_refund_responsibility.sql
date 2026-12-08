-- Who bears a completed refund of a delivered order: an admin decides, once. The chef's fault: the amount is taken
-- from the chef's balance (a journal against CHEF_PAYABLE) and recovered from the next payout. Craves' fault: nothing.
-- Until this table existed a completed refund blocked every later withdrawal of that chef for good.
CREATE TABLE payment_schema.finance_refund_responsibility (
 refund_id UUID PRIMARY KEY REFERENCES payment_schema.refund(id),
 chef_identity_id UUID NOT NULL, chef_order_id UUID NOT NULL,
 responsibility VARCHAR(10) NOT NULL CHECK (responsibility IN ('CHEF','CRAVES')),
 amount NUMERIC NOT NULL CHECK (amount>=0 AND amount<100000000000000 AND amount=round(amount,2)),
 journal_id UUID UNIQUE REFERENCES payment_schema.ledger_transaction(id),
 request_key UUID NOT NULL UNIQUE,
 reason VARCHAR(1000) NOT NULL, decided_by UUID NOT NULL, decided_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 -- The payout this deduction was taken from; NULL: still owed by the chef.
 instruction_id UUID REFERENCES payment_schema.finance_payout_instruction(id),
 CHECK ((responsibility='CHEF')=(amount>0)), CHECK ((responsibility='CHEF')=(journal_id IS NOT NULL)),
 CHECK (instruction_id IS NULL OR responsibility='CHEF')
);
CREATE INDEX ix_refund_responsibility_owed ON payment_schema.finance_refund_responsibility(chef_identity_id)
 WHERE responsibility='CHEF' AND instruction_id IS NULL;
CREATE INDEX ix_refund_responsibility_order ON payment_schema.finance_refund_responsibility(chef_order_id);
CREATE INDEX ix_refund_responsibility_instruction ON payment_schema.finance_refund_responsibility(instruction_id) WHERE instruction_id IS NOT NULL;

-- A decision is never rewritten or removed; only the payout it was taken from changes.
CREATE FUNCTION payment_schema.guard_refund_responsibility() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'Refund responsibility decisions cannot be removed' USING ERRCODE='55000'; END IF;
 IF ROW(NEW.refund_id,NEW.chef_identity_id,NEW.chef_order_id,NEW.responsibility,NEW.amount,NEW.journal_id,NEW.request_key,NEW.reason,NEW.decided_by,NEW.decided_at)
  IS DISTINCT FROM ROW(OLD.refund_id,OLD.chef_identity_id,OLD.chef_order_id,OLD.responsibility,OLD.amount,OLD.journal_id,OLD.request_key,OLD.reason,OLD.decided_by,OLD.decided_at) THEN
  RAISE EXCEPTION 'Refund responsibility decisions are immutable' USING ERRCODE='55000'; END IF;
 RETURN NEW;
END;$$;
CREATE TRIGGER refund_responsibility_immutable BEFORE UPDATE OR DELETE ON payment_schema.finance_refund_responsibility
 FOR EACH ROW EXECUTE FUNCTION payment_schema.guard_refund_responsibility();
CREATE TRIGGER refund_responsibility_no_truncate BEFORE TRUNCATE ON payment_schema.finance_refund_responsibility
 FOR EACH STATEMENT EXECUTE FUNCTION payment_schema.guard_refund_responsibility();
REVOKE ALL ON payment_schema.finance_refund_responsibility FROM PUBLIC;

-- The two hold functions (V134, V145), unchanged except for the refund clause: a refund holds the chef while it is in
-- progress, or completed and not yet decided. A failed, cancelled or decided refund does not.
CREATE OR REPLACE FUNCTION payment_schema.finance_manual_sale_money_held(chef UUID) RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
 SELECT NOT EXISTS(SELECT 1 FROM payment_schema.finance_chef_payout_control WHERE chef_identity_id=chef)
 OR EXISTS(SELECT 1 FROM payment_schema.finance_chef_payout_control c WHERE c.chef_identity_id=chef AND c.on_hold
    AND NOT(c.hold_kind='BANK_REQUIREMENT' AND c.hold_reason='Beneficiary verification required' AND c.beneficiary_id IS NULL))
 OR EXISTS(SELECT 1 FROM payment_schema.finance_payable p LEFT JOIN payment_schema.finance_order_binding b ON b.chef_order_id=p.chef_order_id
    WHERE p.chef_identity_id=chef AND (b.chef_order_id IS NULL OR b.state<>'DELIVERED' OR b.earning_journal_id IS DISTINCT FROM p.journal_id))
 OR EXISTS(SELECT 1 FROM payment_schema.finance_payable p JOIN payment_schema.refund r ON r.chef_sub_order_id=p.chef_order_id
    WHERE p.chef_identity_id=chef AND r.status NOT IN ('FAILED','CANCELLED')
     AND NOT (r.status='SUCCESS' AND EXISTS(SELECT 1 FROM payment_schema.finance_refund_responsibility d WHERE d.refund_id=r.id)));
$$;
CREATE OR REPLACE FUNCTION payment_schema.finance_manual_money_held(chef UUID) RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
 SELECT payment_schema.finance_manual_sale_money_held(chef)
 OR EXISTS(SELECT 1 FROM payment_schema.chef_referral_posting r
   LEFT JOIN payment_schema.finance_order_binding b ON b.chef_order_id=r.chef_order_id
   WHERE r.beneficiary_id=chef AND (b.chef_order_id IS NULL OR b.state<>'DELIVERED'))
 OR EXISTS(SELECT 1 FROM payment_schema.chef_referral_posting r JOIN payment_schema.refund f ON f.chef_sub_order_id=r.chef_order_id
   WHERE r.beneficiary_id=chef AND f.status NOT IN ('FAILED','CANCELLED')
    AND NOT (f.status='SUCCESS' AND EXISTS(SELECT 1 FROM payment_schema.finance_refund_responsibility d WHERE d.refund_id=f.id)))
 OR EXISTS(SELECT 1 FROM payment_schema.chef_referral_posting r
   JOIN payment_schema.finance_referral_allocation a ON a.posting_id=r.posting_id AND a.active
   WHERE r.beneficiary_id=chef AND a.amount>(r.amount_paise+coalesce((SELECT sum(x.amount_paise)
     FROM payment_schema.chef_referral_posting x WHERE x.original_posting_id=r.posting_id),0))::numeric/100);
$$;

-- V130's trigger puts the chef on hold on every write to a refund row, "approved responsibility ... required". Once
-- the responsibility is decided, a later write to that row (a status re-check) must not put the hold back.
CREATE OR REPLACE FUNCTION payment_schema.hold_refund_affected_chef() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE chef UUID;
BEGIN
 IF NEW.status NOT IN ('FAILED','CANCELLED') AND NEW.chef_sub_order_id IS NOT NULL
  AND NOT EXISTS(SELECT 1 FROM payment_schema.finance_refund_responsibility d WHERE d.refund_id=NEW.id) THEN
  SELECT chef_identity_id INTO chef FROM payment_schema.finance_earning_projection WHERE chef_order_id=NEW.chef_sub_order_id;
  IF chef IS NOT NULL THEN
   PERFORM pg_advisory_xact_lock(hashtextextended('chef-payout/'||chef::text,0));
   UPDATE payment_schema.finance_chef_payout_control SET on_hold=true,
    hold_reason='Refund affects a posted earning; approved responsibility and accounting adjustment are required',updated_at=now()
    WHERE chef_identity_id=chef;
  END IF;
 END IF;RETURN NULL;
END;$$;

-- A payout pays what it allocates less the refund deductions it takes (V145's check, with that one subtraction).
CREATE OR REPLACE FUNCTION payment_schema.assert_finance_payout_total() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE instruction UUID; expected NUMERIC; actual NUMERIC; items BIGINT; deducted NUMERIC;
BEGIN
 IF TG_TABLE_NAME='finance_payout_instruction' THEN instruction:=NEW.id; ELSE instruction:=NEW.instruction_id; END IF;
 SELECT amount INTO STRICT expected FROM payment_schema.finance_payout_instruction WHERE id=instruction;
 SELECT count(*),coalesce(sum(amount),0) INTO items,actual FROM (
  SELECT p.amount FROM payment_schema.finance_payout_allocation a
   JOIN payment_schema.finance_payable p ON p.id=a.payable_id WHERE a.instruction_id=instruction
  UNION ALL SELECT a.amount FROM payment_schema.finance_referral_allocation a WHERE a.instruction_id=instruction
 ) allocations;
 SELECT coalesce(sum(d.amount),0) INTO deducted FROM payment_schema.finance_refund_responsibility d WHERE d.instruction_id=instruction;
 IF items=0 OR actual-deducted<>expected THEN RAISE EXCEPTION 'Payout allocations must equal frozen instruction amount' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END;$$;

-- V130's guard on sending a payout, unchanged except that a completed refund with a decision no longer blocks it.
CREATE OR REPLACE FUNCTION payment_schema.guard_source_payout_dispatch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.status='SUBMITTING' AND OLD.status='RESERVED' THEN
  IF EXISTS(SELECT 1 FROM payment_schema.finance_payout_allocation a
   JOIN payment_schema.finance_payable p ON p.id=a.payable_id
   JOIN payment_schema.finance_order_binding b ON b.chef_order_id=p.chef_order_id
   WHERE a.instruction_id=NEW.id AND a.active AND b.state<>'DELIVERED')
   OR EXISTS(SELECT 1 FROM payment_schema.finance_payout_allocation a
   JOIN payment_schema.finance_payable p ON p.id=a.payable_id
   JOIN payment_schema.refund r ON r.chef_sub_order_id=p.chef_order_id
   WHERE a.instruction_id=NEW.id AND a.active AND r.status NOT IN ('FAILED','CANCELLED')
    AND NOT (r.status='SUCCESS' AND EXISTS(SELECT 1 FROM payment_schema.finance_refund_responsibility d WHERE d.refund_id=r.id))) THEN
   RAISE EXCEPTION 'Unresolved source or refund exposure blocks a new provider submission' USING ERRCODE='23514';
  END IF;
 END IF;RETURN NEW;
END;$$;
