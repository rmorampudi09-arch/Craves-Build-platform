-- Owner, 22 Dec 2026: when a chef or rider saves a bank account, Craves sends it one rupee (Craves' own money, never
-- taken back) so Cashfree holds the account as a beneficiary it has paid before the first real payout.
-- One row per saved account: account_id is finance_bank_request.id (kind 'c') or rider_payout_account.id (kind 'r').
-- New table only; nothing here changes a payout, a balance or the ledger.
CREATE TABLE IF NOT EXISTS payment_schema.cashfree_first_rupee (
    account_id UUID        PRIMARY KEY,
    kind       CHAR(1)     NOT NULL CHECK (kind IN ('c', 'r')),
    state      VARCHAR(10) NOT NULL DEFAULT 'SENDING' CHECK (state IN ('SENDING', 'PAID', 'FAILED')),
    utr        VARCHAR(80),
    evidence   VARCHAR(240),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cashfree_first_rupee_sending ON payment_schema.cashfree_first_rupee (created_at) WHERE state = 'SENDING';
