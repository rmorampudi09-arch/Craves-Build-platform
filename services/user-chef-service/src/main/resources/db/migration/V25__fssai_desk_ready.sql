-- FSSAI desk: chefs an agent has starred as "ready to start" the licence application. Shared by all agents.
CREATE TABLE fssai_desk_ready (
    identity_id UUID PRIMARY KEY,
    marked_by   UUID NOT NULL,
    marked_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
