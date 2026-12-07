-- Whose account is it: the answer of the payee's bank (through Cashfree Secure ID), asked once per saved payout account
-- (a chef's bank request, a rider's payout account) before anything is paid to it automatically. UNKNOWN: an ask is in
-- progress. The bank's name is not kept, only whether it matched. New table only.
CREATE TABLE IF NOT EXISTS payment_schema.cashfree_payee_verification (
    account_id UUID        PRIMARY KEY,
    outcome    VARCHAR(8)  NOT NULL CHECK (outcome IN ('MATCH', 'MISMATCH', 'INVALID', 'UNKNOWN')),
    reference  VARCHAR(80),
    checked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
