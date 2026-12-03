-- A chef may save a UPI ID instead of a bank account (paid through Cashfree). Such a row has no IFSC and no last four
-- digits; the UPI ID itself is in encrypted_details like an account number. Existing rows are not changed.
ALTER TABLE payment_schema.finance_bank_request
    ALTER COLUMN ifsc DROP NOT NULL,
    ALTER COLUMN last_four DROP NOT NULL,
    ADD CONSTRAINT finance_bank_request_upi_or_bank CHECK ((ifsc IS NULL) = (last_four IS NULL));
