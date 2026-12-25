-- FSSAI desk agents (craves.in/fssai). Deliberately not one of the internal administrator roles:
-- an agent never gets the ADMIN marker, so the admin portal stays closed to them.
INSERT INTO auth_role (code, description)
VALUES ('FSSAI_ADMIN', 'FSSAI desk agent: chef applications and licence certificates')
ON CONFLICT (code) DO NOTHING;

-- A step that takes effect only after a phone OTP: giving or removing access (the code goes to the acting
-- administrator's own phone) and setting a desk password (the code goes to the account's phone).
CREATE TABLE auth_action_otp (
    id                UUID PRIMARY KEY,
    purpose           VARCHAR(32) NOT NULL CHECK (purpose IN ('ACCESS_GRANT', 'ACCESS_REMOVE', 'DESK_PASSWORD')),
    actor_identity_id UUID NOT NULL REFERENCES auth_identity(id) ON DELETE CASCADE,
    phone_number      VARCHAR(32) NOT NULL,
    payload           TEXT NOT NULL,
    attempts          INTEGER NOT NULL DEFAULT 0,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at        TIMESTAMPTZ NOT NULL,
    consumed_at       TIMESTAMPTZ
);
CREATE INDEX auth_action_otp_actor ON auth_action_otp (actor_identity_id, created_at);
