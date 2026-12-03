-- Cashfree refuses a transfer id it has seen. A chef or rider payout that Cashfree refused without moving money (its
-- balance was empty, a bank was down) is sent again under a new id: this is the number at the end of that id.
-- No row: the first attempt. New table only; nothing here pays or changes a payout.
CREATE TABLE IF NOT EXISTS payment_schema.cashfree_transfer_attempt (
    payout_id  UUID        PRIMARY KEY,
    attempt    INTEGER     NOT NULL CHECK (attempt > 0),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
