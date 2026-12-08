package in.craves.auth.password;

import com.google.firebase.FirebaseApp;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseAuthException;
import com.google.firebase.auth.FirebaseToken;
import in.craves.auth.exception.AuthException;
import in.craves.auth.repository.AuthAuditRepository;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

/**
 * The account behind an email + password sign-in. One email belongs to one account (EmailVerificationService refuses
 * to verify an address another active account holds), so this lists and opens the caller's own account only: a
 * password on one account never opens another account that once verified the same address.
 *
 * <p>Who gets an answer: the caller must prove the email with a fresh email + password sign-in whose own account
 * holds that email as verified by Craves. A Firebase user somebody made themselves has no such account, so it reaches
 * nothing.
 */
@Service
public class EmailAccountsService {
    /** A sign-in older than this must be done again before it can open another account. */
    static final Duration FRESH = Duration.ofMinutes(15);
    private static final String PASSWORD_PROVIDER = "password";
    /** shortcut: one shared bucket, so a flood also refuses honest sign-ins for that hour; per-address limits when email sign-in is busy. */
    static final int HOURLY_LIMIT = 1200;

    private final JdbcTemplate jdbc;
    private final FirebaseAuth firebase;
    private final AuthAuditRepository audits;
    private final Clock clock;

    /** `phone` is masked: the last five digits only. */
    public record Account(UUID accountId, String phone, List<String> roles, boolean current) {}

    private record Row(UUID id, String firebaseUid, String phoneNumber, String email, boolean emailVerified, String status) {}

    @Autowired
    public EmailAccountsService(JdbcTemplate jdbc, FirebaseApp app, AuthAuditRepository audits, Clock clock) {
        this(jdbc, FirebaseAuth.getInstance(app), audits, clock);
    }

    EmailAccountsService(JdbcTemplate jdbc, FirebaseAuth firebase, AuthAuditRepository audits, Clock clock) {
        this.jdbc = jdbc;
        this.firebase = firebase;
        this.audits = audits;
        this.clock = clock;
    }

    /** The caller's own account, alone. Empty when the sign-in proves no email: the app then signs in as before. */
    public List<Account> list(String firebaseIdToken) {
        Row own = owner(firebaseIdToken);
        if (own == null) return List.of();
        List<String> roles = jdbc.queryForList(
            "SELECT role_code FROM auth_identity_role WHERE identity_id = ? AND role_code IN ('CUSTOMER', 'CHEF') ORDER BY role_code DESC",
            String.class, own.id());
        return List.of(new Account(own.id(), maskPhone(own.phoneNumber()), roles, true));
    }

    /** A custom token for the caller's own login; any other account is refused, whatever email it holds. */
    public String choose(String firebaseIdToken, UUID accountId) {
        Row own = owner(firebaseIdToken);
        if (own == null || !own.id().equals(accountId)) throw refused();
        try {
            return firebase.createCustomToken(own.firebaseUid());
        } catch (FirebaseAuthException error) {
            throw new AuthException(HttpStatus.SERVICE_UNAVAILABLE, "EMAIL_ACCOUNTS_UNAVAILABLE", "Sign-in is temporarily unavailable");
        }
    }

    /** The caller's own account when the token is a fresh email + password sign-in on an email that account holds as verified; else null. */
    private Row owner(String firebaseIdToken) {
        if (!StringUtils.hasText(firebaseIdToken)) throw refused();
        limit();
        FirebaseToken token;
        try {
            token = firebase.verifyIdToken(firebaseIdToken, true);
        } catch (FirebaseAuthException | IllegalArgumentException error) {
            throw refused();
        }
        if (!PASSWORD_PROVIDER.equals(signInProvider(token)) || !token.isEmailVerified() || !StringUtils.hasText(token.getEmail())) return null;
        if (!fresh(token)) return null;
        List<Row> rows = jdbc.query(SELECT + "WHERE firebase_uid = ?", EmailAccountsService::row, token.getUid());
        if (rows.isEmpty()) return null;
        Row own = rows.getFirst();
        boolean holdsEmail = "ACTIVE".equals(own.status()) && own.emailVerified() && token.getEmail().equalsIgnoreCase(own.email());
        return holdsEmail ? own : null;
    }

    /**
     * These routes are open to anyone and each call makes Auth ask Firebase, so all callers together get
     * HOURLY_LIMIT an hour. Counted in the phone OTP limits table, whose clean-up removes hour buckets after two days.
     */
    private void limit() {
        Integer count = jdbc.queryForObject("INSERT INTO auth_phone_otp_limits(scope,bucket,count) VALUES (?,?,1) "
            + "ON CONFLICT(scope,bucket) DO UPDATE SET count=auth_phone_otp_limits.count+1 RETURNING count",
            Integer.class, "email-accounts", clock.millis() / 3_600_000);
        if (count == null || count > HOURLY_LIMIT) {
            throw new AuthException(HttpStatus.TOO_MANY_REQUESTS, "EMAIL_ACCOUNTS_RATE_LIMIT", "Too many requests. Please try again later.");
        }
    }

    private static final String SELECT = "SELECT id, firebase_uid, phone_number, email, email_verified, status FROM auth_identity ";

    private static Row row(java.sql.ResultSet rs, int index) throws java.sql.SQLException {
        return new Row(rs.getObject("id", UUID.class), rs.getString("firebase_uid"), rs.getString("phone_number"), rs.getString("email"),
            rs.getBoolean("email_verified"), rs.getString("status"));
    }

    private static String signInProvider(FirebaseToken token) {
        Object firebaseClaim = token.getClaims().get("firebase");
        return firebaseClaim instanceof Map<?, ?> map && map.get("sign_in_provider") instanceof String provider ? provider : null;
    }

    private boolean fresh(FirebaseToken token) {
        Object at = token.getClaims().get("auth_time");
        if (!(at instanceof Number seconds)) return false;
        return Instant.ofEpochSecond(seconds.longValue()).isAfter(clock.instant().minus(FRESH));
    }

    /** `+91 ••••• 43210`: the country code and the last five digits. */
    static String maskPhone(String phone) {
        String digits = phone == null ? "" : phone.replaceAll("\\D", "");
        if (digits.length() < 5) return "•••••";
        String country = digits.length() > 10 ? "+" + digits.substring(0, digits.length() - 10) + " " : "";
        return country + "••••• " + digits.substring(digits.length() - 5);
    }

    private static AuthException refused() {
        return AuthException.unauthorized("EMAIL_SIGN_IN_REQUIRED", "Log in with your email and password again");
    }
}
