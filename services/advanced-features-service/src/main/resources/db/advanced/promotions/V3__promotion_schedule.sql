-- M28b when an offer can be used (additive; existing promotions keep working at any time through the defaults).
-- days_of_week: ISO numbers 1 (Monday) to 7 (Sunday) in India time; empty = every day.
-- window_from / window_until: India-time window (happy hours); both or neither; until before from crosses midnight.
-- per_person_daily_limit: uses per person per India-time day, on top of the promotion's overall per-person limit.
ALTER TABLE adv_promotions.promotion
    ADD COLUMN days_of_week            smallint[] NOT NULL DEFAULT '{}' CHECK (days_of_week <@ ARRAY[1, 2, 3, 4, 5, 6, 7]::smallint[]),
    ADD COLUMN window_from             time,
    ADD COLUMN window_until            time,
    ADD COLUMN per_person_daily_limit  integer CHECK (per_person_daily_limit BETWEEN 1 AND 100),
    ADD CONSTRAINT promotion_window_both CHECK ((window_from IS NULL) = (window_until IS NULL) AND (window_from IS NULL OR window_from <> window_until));
