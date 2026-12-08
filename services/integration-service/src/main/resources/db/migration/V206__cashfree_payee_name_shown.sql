-- The bank's name for payout details a chef or rider typed, shown to them so they can see it is their own account
-- before saving. Kept so that saving the same details afterwards counts as their confirmation, and so the same
-- question is not paid for twice in a day. The account itself is a keyed fingerprint, never the number. New table only.
CREATE TABLE IF NOT EXISTS payment_schema.cashfree_payee_name_shown (
    owner_id            UUID         NOT NULL,
    account_fingerprint VARCHAR(110) NOT NULL,
    valid               BOOLEAN      NOT NULL,
    name_at_bank        VARCHAR(200),
    reference           VARCHAR(80),
    shown_at            TIMESTAMPTZ  NOT NULL DEFAULT now(),
    PRIMARY KEY (owner_id, account_fingerprint),
    CHECK (valid = (name_at_bank IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS cashfree_payee_name_shown_recent ON payment_schema.cashfree_payee_name_shown (owner_id, shown_at);
