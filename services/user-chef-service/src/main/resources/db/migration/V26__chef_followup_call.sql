-- Additive. Follow-up phone calls to people who started the chef application and have not submitted it.
-- One row per call placed; how many more calls a person gets is worked out from these rows (ChefFollowupJob.plan).
CREATE TABLE chef_followup_call (
    id UUID PRIMARY KEY,
    identity_id UUID NOT NULL,
    phone TEXT NOT NULL,
    name TEXT,
    step TEXT NOT NULL,
    language TEXT NOT NULL,
    placed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    provider_sid TEXT,
    answered_at TIMESTAMPTZ,
    outcome TEXT,
    feedback TEXT
);
CREATE INDEX chef_followup_call_identity ON chef_followup_call (identity_id, placed_at DESC);
CREATE INDEX chef_followup_call_phone ON chef_followup_call (phone, placed_at DESC);

-- People an admin said must not be called (again). Removing the row lets calls continue.
CREATE TABLE chef_followup_stop (
    identity_id UUID PRIMARY KEY,
    stopped_by UUID NOT NULL,
    stopped_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
