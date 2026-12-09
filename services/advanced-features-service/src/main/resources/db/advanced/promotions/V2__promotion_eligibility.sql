-- M28a who can use an offer (additive; every existing promotion keeps working exactly as before through the defaults).
-- audience: EVERYONE, NEW_CUSTOMERS (no earlier paid order in Order service) or LISTED_PEOPLE (staff-kept list below).
-- pincode_prefixes: empty = everywhere; otherwise the delivery pincode must start with one of them ('500' = Hyderabad area).
-- single_use_codes: the promotion has no shared code; staff generate unique codes and each works once.
ALTER TABLE adv_promotions.promotion
    ADD COLUMN audience          varchar(13) NOT NULL DEFAULT 'EVERYONE' CHECK (audience IN ('EVERYONE', 'NEW_CUSTOMERS', 'LISTED_PEOPLE')),
    ADD COLUMN pincode_prefixes  text[]      NOT NULL DEFAULT '{}',
    ADD COLUMN single_use_codes  boolean     NOT NULL DEFAULT false,
    ADD CONSTRAINT promotion_single_use_without_code CHECK (NOT single_use_codes OR code IS NULL);

CREATE TABLE adv_promotions.promotion_person (
    promotion_id  uuid         NOT NULL REFERENCES adv_promotions.promotion (id),
    person_id     uuid         NOT NULL,
    added_by      uuid         NOT NULL,
    added_at      timestamptz  NOT NULL,
    PRIMARY KEY (promotion_id, person_id)
);
CREATE INDEX promotion_person_person_idx ON adv_promotions.promotion_person (person_id);

CREATE TABLE adv_promotions.unique_code (
    id            uuid         PRIMARY KEY,
    code          varchar(20)  NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9]{4,20}$'),
    promotion_id  uuid         NOT NULL REFERENCES adv_promotions.promotion (id),
    created_by    uuid         NOT NULL,
    created_at    timestamptz  NOT NULL
);
CREATE INDEX unique_code_promotion_idx ON adv_promotions.unique_code (promotion_id, created_at DESC, id DESC);

-- The single-use code a redemption used, and the delivery pincode it was checked against (erased with the person).
ALTER TABLE adv_promotions.redemption
    ADD COLUMN unique_code      varchar(20),
    ADD COLUMN delivery_pincode varchar(6);
-- A single-use code is used once: at most one confirmed redemption per code.
CREATE UNIQUE INDEX redemption_unique_code_idx ON adv_promotions.redemption (unique_code) WHERE status = 'CONFIRMED' AND unique_code IS NOT NULL;
CREATE INDEX redemption_unique_code_live_idx ON adv_promotions.redemption (unique_code, expires_at) WHERE status = 'RESERVED' AND unique_code IS NOT NULL;
