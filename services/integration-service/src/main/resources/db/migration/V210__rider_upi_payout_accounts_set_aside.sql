-- Cashfree (11 Dec 2026): UPI payouts are not allowed from the Payouts wallet, so only a bank account can be paid.
-- A rider's UPI ID on file is set aside, exactly as when ops asks for the account again: the app asks the rider for a
-- bank account, and a withdrawal still waiting follows them to it (FleetCashfreePayouts).
UPDATE fleet_schema.rider_payout_account SET state = 'REPLACED' WHERE method = 'UPI' AND state IN ('ACTIVE', 'SUBMITTED');
