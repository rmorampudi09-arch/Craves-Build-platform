-- Automatic Cashfree chef payouts (CashfreeChefPayouts) go through the manual settlement channel as one fixed service
-- identity. Their journal entries now say so: actor SERVICE for that identity, HUMAN for everyone else as before.
-- The function is V134's, unchanged except for those two actor checks. No row is changed.
CREATE OR REPLACE FUNCTION payment_schema.validate_manual_instruction(n payment_schema.finance_payout_instruction, o payment_schema.finance_payout_instruction, operation text)
 RETURNS payment_schema.finance_payout_instruction
 LANGUAGE plpgsql
AS $$
DECLARE evidence payment_schema.finance_manual_settlement_action%ROWTYPE; proven NUMERIC; cash NUMERIC; line_count BIGINT; original UUID;
BEGIN
 IF operation='INSERT' THEN
  IF n.status<>'RESERVED' OR n.manual_version<>0 OR n.manual_authorized_at IS NOT NULL OR n.manual_paid_at IS NOT NULL
    OR n.settlement_journal_id IS NOT NULL OR n.reversal_journal_id IS NOT NULL OR n.transfer_reference IS NOT NULL
    OR n.manual_destination_reference IS NOT NULL OR payment_schema.finance_manual_money_held(n.chef_identity_id) THEN
   RAISE EXCEPTION 'Manual settlement must begin with an eligible unsent reservation' USING ERRCODE='23514'; END IF;
  RETURN n;
 END IF;
 IF ROW(n.payout_channel,n.manual_request_hash) IS DISTINCT FROM ROW(o.payout_channel,o.manual_request_hash)
  OR (o.manual_destination_reference IS NOT NULL AND n.manual_destination_reference IS DISTINCT FROM o.manual_destination_reference)
  OR (o.manual_authorized_at IS NOT NULL AND n.manual_authorized_at IS DISTINCT FROM o.manual_authorized_at)
  OR (o.manual_paid_at IS NOT NULL AND n.manual_paid_at IS DISTINCT FROM o.manual_paid_at)
  OR (o.transfer_reference IS NOT NULL AND n.transfer_reference IS DISTINCT FROM o.transfer_reference)
  OR (o.settlement_journal_id IS NOT NULL AND n.settlement_journal_id IS DISTINCT FROM o.settlement_journal_id)
  OR (o.reversal_journal_id IS NOT NULL AND n.reversal_journal_id IS DISTINCT FROM o.reversal_journal_id) THEN
  RAISE EXCEPTION 'Manual settlement evidence is immutable' USING ERRCODE='55000'; END IF;
 IF n.status=o.status THEN
  IF ROW(n.manual_version,n.manual_destination_reference,n.manual_authorized_at,n.manual_paid_at,n.transfer_reference,n.settlement_journal_id,n.reversal_journal_id)
   IS DISTINCT FROM ROW(o.manual_version,o.manual_destination_reference,o.manual_authorized_at,o.manual_paid_at,o.transfer_reference,o.settlement_journal_id,o.reversal_journal_id)
   THEN RAISE EXCEPTION 'Manual evidence requires a recorded transition' USING ERRCODE='23514'; END IF;
  RETURN n;
 END IF;
 SELECT * INTO STRICT evidence FROM payment_schema.finance_manual_settlement_action
  WHERE instruction_id=n.id AND result_version=n.manual_version AND from_status=o.status AND to_status=n.status;
 IF n.manual_version<>o.manual_version+1 OR NOT (
  (o.status='RESERVED' AND n.status='SUBMITTING' AND evidence.action='AUTHORIZE_TRANSFER') OR
  (o.status='RESERVED' AND n.status='CANCELLED' AND evidence.action='CANCEL_RESERVATION') OR
  (o.status='SUBMITTING' AND n.status='UNKNOWN' AND evidence.action='MARK_UNKNOWN') OR
  (o.status IN ('SUBMITTING','UNKNOWN','REVIEW_REQUIRED') AND n.status='PAID' AND evidence.action='CONFIRM_PAID') OR
  (o.status IN ('SUBMITTING','UNKNOWN','REVIEW_REQUIRED') AND n.status='FAILED' AND evidence.action='CONFIRM_NOT_SENT') OR
  (o.status='PAID' AND n.status='REVERSED' AND evidence.action='CONFIRM_REVERSED')) THEN
  RAISE EXCEPTION 'Unsupported manual settlement transition' USING ERRCODE='23514'; END IF;
 IF n.status='SUBMITTING' THEN
  IF payment_schema.finance_manual_money_held(n.chef_identity_id) OR n.manual_authorized_at IS NULL
   OR n.manual_destination_reference IS DISTINCT FROM evidence.destination_reference THEN
   RAISE EXCEPTION 'Held or unreviewed manual transfer cannot be authorized' USING ERRCODE='23514'; END IF;
 END IF;
 IF n.status='PAID' THEN
  IF n.manual_paid_at IS NULL OR n.manual_authorized_at IS NULL OR n.manual_paid_at<n.manual_authorized_at
   OR n.manual_paid_at>now()+interval '30 seconds' OR n.manual_paid_at IS DISTINCT FROM evidence.paid_at
   OR n.amount IS DISTINCT FROM evidence.amount OR n.transfer_reference IS DISTINCT FROM evidence.bank_reference
   OR n.settlement_journal_id IS NULL THEN RAISE EXCEPTION 'Exact bank payment evidence is required' USING ERRCODE='23514'; END IF;
  SELECT count(*),coalesce(sum(CASE WHEN l.account_code='CHEF_PAYABLE' THEN l.debit_amount-l.credit_amount ELSE 0 END),0),
   coalesce(sum(CASE WHEN l.account_code='BANK' THEN l.credit_amount-l.debit_amount ELSE 0 END),0)
   INTO line_count,proven,cash FROM payment_schema.ledger_transaction t JOIN payment_schema.ledger_line l ON l.transaction_id=t.id
   WHERE t.id=n.settlement_journal_id AND t.event_type='CHEF_MANUAL_PAYOUT_CONFIRMED' AND t.source='craves-manual'
    AND t.currency='INR' AND t.actor_type=CASE WHEN evidence.operator_id='ca5f0000-0000-4000-8000-00000000c4ef' THEN 'SERVICE' ELSE 'HUMAN' END AND t.actor_id=evidence.operator_id::text
    AND t.occurred_at=n.manual_paid_at AND l.chef_identity_id=n.chef_identity_id AND l.payout_instruction_id=n.id;
  IF line_count<>2 OR proven<>n.amount OR cash<>n.amount THEN RAISE EXCEPTION 'Manual bank journal mismatch' USING ERRCODE='23514'; END IF;
 END IF;
 IF n.status='REVERSED' THEN
  SELECT reversal_of INTO original FROM payment_schema.ledger_transaction WHERE id=n.reversal_journal_id
   AND event_type='CHEF_MANUAL_PAYOUT_REVERSED' AND source='craves-manual' AND currency='INR'
   AND actor_type=CASE WHEN evidence.operator_id='ca5f0000-0000-4000-8000-00000000c4ef' THEN 'SERVICE' ELSE 'HUMAN' END AND actor_id=evidence.operator_id::text AND occurred_at=evidence.paid_at;
  IF original IS DISTINCT FROM n.settlement_journal_id OR n.amount IS DISTINCT FROM evidence.amount
   OR evidence.paid_at<n.manual_paid_at OR evidence.paid_at>now()+interval '30 seconds' THEN
   RAISE EXCEPTION 'Manual return requires linked exact bank evidence' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN n;
END;$$

;
