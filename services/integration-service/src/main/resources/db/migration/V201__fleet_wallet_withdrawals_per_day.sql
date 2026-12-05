-- The rider wallet: several withdrawals a day (craves.fleet.withdrawals-per-day, 3), each its own payout, so the
-- one-a-day keys go. A weekly payout is still one per rider per Monday, and a withdrawal's Idempotency-Key is the
-- rider's for good: the same key never makes a second payout, on any day.
DO $$
DECLARE one_a_day text;
BEGIN
    FOR one_a_day IN SELECT conname FROM pg_constraint
        WHERE conrelid = 'fleet_schema.rider_payout_instruction'::regclass AND contype = 'u'
          AND pg_get_constraintdef(oid) = 'UNIQUE (rider_id, kind, payout_date)'
    LOOP
        EXECUTE format('ALTER TABLE fleet_schema.rider_payout_instruction DROP CONSTRAINT %I', one_a_day);
    END LOOP;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS rider_payout_instruction_weekly
    ON fleet_schema.rider_payout_instruction (rider_id, payout_date) WHERE kind = 'WEEKLY';

ALTER TABLE fleet_schema.rider_withdrawal_day DROP CONSTRAINT IF EXISTS rider_withdrawal_day_pkey;
CREATE UNIQUE INDEX IF NOT EXISTS rider_withdrawal_day_key ON fleet_schema.rider_withdrawal_day (rider_id, idem_key);
CREATE INDEX IF NOT EXISTS rider_withdrawal_day_rider_date ON fleet_schema.rider_withdrawal_day (rider_id, request_date);
