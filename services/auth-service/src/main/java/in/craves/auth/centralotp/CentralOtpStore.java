package in.craves.auth.centralotp;

import in.craves.auth.exception.AuthException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.HexFormat;
import java.util.Objects;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@Component
public class CentralOtpStore {
    /** install: the app install that checks the code, null from send() or when none was sent. */
    record Claim(String phone, String challenge, UUID operation, long expiresAt, long resendAt, String install) {
        @Override public String toString() { return "Claim[redacted]"; }
    }
    /** How long a code works: 10 minutes (NIST SP 800-63B-4); MSG91 is told the same (CentralOtpProvider). */
    static final long CODE_LIFE_MS = 600_000;
    /** Sends an hour to one phone from installs that have not proven it; a known install keeps its own 5 an hour. */
    // Same allowance as before for an unknown device: the web and the customer app send no install id yet, so they are all strangers.
    static final int STRANGER_SENDS_PER_HOUR = 5;
    /** An install is known for a phone this long after its last successful verify there. */
    static final int KNOWN_INSTALL_DAYS = 180;
    static final int KNOWN_INSTALLS_PER_PHONE = 5;
    private static final Logger log = LoggerFactory.getLogger(CentralOtpStore.class);
    private final JdbcTemplate db;
    private final TransactionTemplate transaction;
    private final SecureRandom random = new SecureRandom();

    public CentralOtpStore(JdbcTemplate db, PlatformTransactionManager manager) {
        this.db = db;
        transaction = new TransactionTemplate(manager);
        transaction.setTimeout(5);
    }

    Claim send(String phone, String previous, CentralOtpCaller.Caller caller) {
        return Objects.requireNonNull(transaction.execute(status -> {
            long now = System.currentTimeMillis();
            db.execute("SET LOCAL lock_timeout = '1000ms'");
            db.update("INSERT INTO auth_phone_otp(phone_hash,phone_number,updated_at) VALUES (?,?,?) "
                    + "ON CONFLICT(phone_hash) DO NOTHING", hash(phone), phone, now);
            var row = db.queryForMap("SELECT * FROM auth_phone_otp WHERE phone_hash=? FOR UPDATE", hash(phone));
            if ((long) row.get("lease_until") > now) { throw busy(); }
            if ((long) row.get("resend_at") > now) { throw cooldown(); }
            // Known: this install verified this phone before. The caller picks the install ID, but only a correct code
            // puts one here, so a stranger cannot become known by choosing IDs.
            boolean known = caller.install() != null && Objects.requireNonNull(db.queryForObject(
                    "SELECT count(*) FROM auth_phone_otp_install WHERE phone_hash=? AND install_hash=? AND last_verified_at>?",
                    Integer.class, hash(phone), hash(caller.install()), now - KNOWN_INSTALL_DAYS * 86_400_000L)) > 0;
            // A known install's code that verify() would still accept.
            boolean guarded = row.get("challenge_hash") != null && row.get("challenge_hash").equals(row.get("known_challenge_hash"))
                    && ("ACTIVE".equals(row.get("state")) || "VERIFYING".equals(row.get("state")))
                    && (long) row.get("expires_at") > now && (int) row.get("attempts") < 5;
            int resends = 0;
            if (previous != null) {
                // A new code never resets the failed tries (NIST SP 800-63B-4): a resend after 5 starts again instead.
                if (!hash(previous).equals(row.get("challenge_hash"))
                        || !"ACTIVE".equals(row.get("state")) || (long) row.get("expires_at") <= now
                        || (int) row.get("attempts") >= 5) {
                    throw restart();
                }
                resends = (int) row.get("resends") + 1;
                if (resends > 2) {
                    throw AuthException.badRequest("OTP_RESEND_LIMIT", "The resend limit was reached. Start again shortly.");
                }
            } else if (guarded && !known) {
                // A stranger must not end a returning user's sign-in: the same answer as a send that came too soon, no
                // SMS, and (it rolls back) nothing counted. A second device of the same person gets in once that code is
                // used or expires.
                throw cooldown();
            }
            // Per caller, so one script can't spend the shared minute budget and lock everyone out; checked first, so a
            // refused request never waits on that shared row (a refusal rolls back: it adds to no bucket).
            int ipSends = caller.ip() == null ? 0 : limit("ip:" + hash(caller.ip()), now / 3600000, 20);
            if (caller.install() != null) { limit("install:" + hash(caller.install()), now / 3600000, 10); }
            limit("global", now / 60000, 100);
            // Two lanes, so strangers cannot use up the sends of someone who signed in here before.
            if (known) { limit("phone:" + hash(phone), now / 3600000, 5); }
            else { limit("sphone:" + hash(phone), now / 3600000, STRANGER_SENDS_PER_HOUR); }
            // Holds no address, install or phone: only whether the limits apply, and this address's sends this hour (a
            // count that keeps climbing across different people means they share one address: docs/riders/GO-LIVE.md §11).
            log.info("OTP_SEND ipKnown={} viaForwarder={} installKnown={} ipSendsThisHour={} verifiedInstall={}",
                    caller.ip() != null, caller.viaForwarder(), caller.install() != null, ipSends, known);
            byte[] bytes = new byte[32]; random.nextBytes(bytes);
            String challenge = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
            UUID operation = UUID.randomUUID();
            // Codes live 10 minutes (NIST); a resend keeps the session's failed tries, a fresh start clears them.
            // A resend proves it holds the challenge it replaces, so it stays guarded when that one was.
            db.update("UPDATE auth_phone_otp SET challenge_hash=?,known_challenge_hash=?,state='SENDING',operation_id=?,lease_until=?,"
                    + "expires_at=?,resend_at=?,attempts=CASE WHEN ? THEN attempts ELSE 0 END,resends=?,updated_at=? WHERE phone_hash=?",
                    hash(challenge), known || (previous != null && guarded) ? hash(challenge) : null, operation, now + 30000,
                    now + CODE_LIFE_MS, now + 30000, previous != null, resends, now, hash(phone));
            // Commit replacement before contacting MSG91: an ambiguous timeout must never revive an old challenge.
            db.update("DELETE FROM auth_phone_otp_limits WHERE (scope,bucket) IN "
                    + "(SELECT scope,bucket FROM auth_phone_otp_limits WHERE "
                    + "(scope='global' AND bucket<?) OR (scope<>'global' AND bucket<?) LIMIT 500)",
                    now / 60000 - 2880, now / 3600000 - 48);
            db.update("DELETE FROM auth_phone_otp WHERE phone_hash IN "
                    + "(SELECT phone_hash FROM auth_phone_otp WHERE updated_at < ? LIMIT 500)", now - 172800000);
            db.update("DELETE FROM auth_phone_otp_install WHERE (phone_hash,install_hash) IN "
                    + "(SELECT phone_hash,install_hash FROM auth_phone_otp_install WHERE last_verified_at < ? LIMIT 500)",
                    now - KNOWN_INSTALL_DAYS * 86_400_000L);
            return new Claim(phone, challenge, operation, now + CODE_LIFE_MS, now + 30000, null);
        }));
    }

    Claim verify(String challenge, CentralOtpCaller.Caller caller) {
        return Objects.requireNonNull(transaction.execute(status -> {
            long now = System.currentTimeMillis();
            db.execute("SET LOCAL lock_timeout = '1000ms'");
            var rows = db.queryForList("SELECT * FROM auth_phone_otp WHERE challenge_hash=? FOR UPDATE", hash(challenge));
            if (rows.size() != 1) { throw restart(); }
            var row = rows.getFirst();
            if ((long) row.get("lease_until") > now) { throw busy(); }
            String state = (String) row.get("state");
            if ((!"ACTIVE".equals(state) && !"VERIFYING".equals(state))
                    || (long) row.get("expires_at") <= now || (int) row.get("attempts") >= 5) { throw restart(); }
            // In the attempt's transaction: they count with it, and a check they refuse rolls back without using a try.
            if (caller.ip() != null) { limit("vip:" + hash(caller.ip()), now / 3600000, 60); }
            if (caller.install() != null) { limit("vinst:" + hash(caller.install()), now / 3600000, 30); }
            // A fresh send clears the 5 tries, so the phone also has an hourly total: two used-up codes' worth.
            // Two lanes, as for sends, so strangers' wrong guesses cannot use up a known install's checks. The lane is
            // the stored challenge's (send() marked it), never anything the caller of this check says about itself.
            boolean knownChallenge = row.get("challenge_hash").equals(row.get("known_challenge_hash"));
            limit((knownChallenge ? "vphone:" : "svphone:") + row.get("phone_hash"), now / 3600000, 10);
            UUID operation = UUID.randomUUID();
            db.update("UPDATE auth_phone_otp SET state='VERIFYING',operation_id=?,lease_until=?,attempts=attempts+1,"
                    + "updated_at=? WHERE challenge_hash=?", operation, now + 30000, now, hash(challenge));
            return new Claim((String) row.get("phone_number"), challenge, operation,
                    (long) row.get("expires_at"), (long) row.get("resend_at"), caller.install());
        }));
    }

    boolean finish(Claim claim, String state) {
        long now = System.currentTimeMillis();
        boolean done = db.update("UPDATE auth_phone_otp SET state=CASE WHEN attempts>=5 AND ?='ACTIVE' THEN 'FAILED' ELSE ? END,"
                + "lease_until=0,updated_at=? WHERE challenge_hash=? AND operation_id=? AND lease_until>=? "
                + "AND expires_at>? AND state IN ('SENDING','VERIFYING')",
                state, state, now, hash(claim.challenge()), claim.operation(), now, now) == 1;
        if (done && "CONSUMED".equals(state) && claim.install() != null) { remember(claim.phone(), claim.install(), now); }
        return done;
    }

    /** The code was right: this install has proven the phone. Only the phone's most recent few are kept. */
    private void remember(String phone, String install, long now) {
        try {
            db.update("INSERT INTO auth_phone_otp_install(phone_hash,install_hash,last_verified_at) VALUES (?,?,?) "
                    + "ON CONFLICT(phone_hash,install_hash) DO UPDATE SET last_verified_at=excluded.last_verified_at",
                    hash(phone), hash(install), now);
            db.update("DELETE FROM auth_phone_otp_install WHERE phone_hash=? AND install_hash NOT IN (SELECT install_hash "
                    + "FROM auth_phone_otp_install WHERE phone_hash=? ORDER BY last_verified_at DESC, install_hash LIMIT ?)",
                    hash(phone), hash(phone), KNOWN_INSTALLS_PER_PHONE);
        } catch (org.springframework.dao.DataAccessException failure) {
            // The sign-in itself succeeded and must not fail here: the install only stays a stranger until next time.
            log.warn("OTP known-install record failed category={}", failure.getClass().getSimpleName());
        }
    }

    // Every scope but "global" counts hours: the cleanup in send() removes only those older than 48 of them.
    private int limit(String scope, long bucket, int maximum) {
        Integer count = db.queryForObject("INSERT INTO auth_phone_otp_limits(scope,bucket,count) VALUES (?,?,1) "
                + "ON CONFLICT(scope,bucket) DO UPDATE SET count=auth_phone_otp_limits.count+1 RETURNING count",
                Integer.class, scope, bucket);
        if (count == null || count > maximum) {
            throw new AuthException(HttpStatus.TOO_MANY_REQUESTS, "OTP_RATE_LIMIT",
                    "Too many verification requests. Please try again later.");
        }
        return count;
    }

    static String hash(String value) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                .digest(value.getBytes(StandardCharsets.UTF_8))); }
        catch (java.security.NoSuchAlgorithmException exception) { throw new IllegalStateException(exception); }
    }
    static AuthException restart() {
        return AuthException.badRequest("OTP_RESTART", "This verification request has ended. Request a new code.");
    }
    private static AuthException cooldown() {
        return new AuthException(HttpStatus.TOO_MANY_REQUESTS, "OTP_COOLDOWN", "Please wait before requesting another code.");
    }
    private static AuthException busy() {
        return new AuthException(HttpStatus.CONFLICT, "OTP_BUSY", "A verification request is already in progress.");
    }
}
