-- A day may now have more than one DAILY_WITHDRAWAL payout file: with CRAVES_FLEET_WITHDRAW_NOW each automatic look files
-- the withdrawals waiting then, so a rider is paid minutes after asking. WEEKLY stays one file a Monday, and without the
-- setting FleetPayouts.createBatch still refuses a second daily file for a date.
ALTER TABLE fleet_schema.rider_payout_batch DROP CONSTRAINT IF EXISTS rider_payout_batch_kind_payout_date_key;
CREATE UNIQUE INDEX IF NOT EXISTS rider_payout_batch_one_weekly ON fleet_schema.rider_payout_batch (payout_date) WHERE kind = 'WEEKLY';
