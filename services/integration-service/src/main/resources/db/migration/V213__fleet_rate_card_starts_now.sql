-- Rider pay as the owner decided on 24 Dec 2026: ₹40 for the first 3 km of the drop, then ₹7 a km, the same the customer pays
-- for delivery, so the rider gets all of it. The ride to the kitchen is in the ₹40. Waiting pays ₹2 a minute after 10 free
-- minutes, and an order cancelled at the kitchen ₹20. No slot guarantee, and no extra for the way back to the kitchen.
SET LOCAL lock_timeout = '5s';

-- Every card after the first waits 14 days (Telangana Act 21 of 2026, s.13(2)). Only the Craves team rides today, so the owner
-- chose to start this one now: the notice trigger is off for this statement only and back on before the migration commits.
-- Deploy it before anyone outside the team is approved as a rider. Every later card keeps its notice.
ALTER TABLE fleet_schema.rate_card DISABLE TRIGGER rate_card_notice;

-- A new version takes over from the card in force, inside its declared ranges, published by no one. Where no card is in force
-- (a fresh database) nothing is inserted: ops publishes the first one. A trip already offered keeps the card it was offered on.
-- full_text_url stays empty: the old full text describes the old pay.
INSERT INTO fleet_schema.rate_card (version, status, effective_from, published_at, base_paise, base_drop_m, drop_per_km_paise,
    pickup_free_m, pickup_per_km_paise, wait_free_minutes, wait_per_minute_paise, slot_guarantee_per_hour_paise,
    cancellation_fee_paise, return_per_km_paise, unreachable_wait_minutes, rain_top_up_paise, ranges, summary_of_changes)
SELECT month.prefix || '-v' || (SELECT COALESCE(max(substring(version FROM '-v([0-9]+)$')::int), 0) + 1
                                FROM fleet_schema.rate_card WHERE version LIKE month.prefix || '-v%'),
       'PUBLISHED', now(), now(), 4000, 3000, 700, 2500, 0, 10, 200, 0, 2000, 0, 10, 0, ranges,
       '{"en": ["₹40 for every delivery, up to 3 km from the kitchen. After that, ₹7 a km.",
                "The ride to the kitchen is in the ₹40. It is not paid separately any more.",
                "Waiting at the kitchen: 10 minutes free, then ₹2 a minute.",
                "No hourly guarantee, and no extra for the way back to the kitchen. An order cancelled at the kitchen still pays ₹20.",
                "This card starts today. Every later change comes with 14 days'' notice."]}'
FROM fleet_schema.rate_card, (SELECT to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') AS prefix) month
WHERE status = 'PUBLISHED' AND effective_from <= now()
ORDER BY effective_from DESC, created_at DESC
LIMIT 1;

ALTER TABLE fleet_schema.rate_card ENABLE TRIGGER rate_card_notice;
