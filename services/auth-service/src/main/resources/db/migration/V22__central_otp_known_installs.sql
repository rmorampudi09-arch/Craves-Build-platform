-- App installs that have proven a phone by a successful OTP verify (CentralOtpStore): hashes only, at most 5 a phone.
CREATE TABLE auth_phone_otp_install (
    phone_hash varchar(64) NOT NULL,
    install_hash varchar(64) NOT NULL,
    last_verified_at bigint NOT NULL,
    PRIMARY KEY(phone_hash, install_hash)
);
CREATE INDEX auth_phone_otp_install_cleanup ON auth_phone_otp_install(last_verified_at);
-- Equals challenge_hash while the phone's challenge was sent by such an install. A hash, not a flag: a build that
-- does not know the column replaces challenge_hash only, and the stale value then matches nothing.
ALTER TABLE auth_phone_otp ADD COLUMN known_challenge_hash varchar(64);
