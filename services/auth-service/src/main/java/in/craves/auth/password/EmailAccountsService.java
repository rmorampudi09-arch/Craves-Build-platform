package in.craves.auth.password;

import com.google.firebase.FirebaseApp;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseAuthException;
import com.google.firebase.auth.FirebaseToken;
import in.craves.auth.domain.AuthAudit;
import in.craves.auth.exception.AuthException;
import in.craves.auth.repository.AuthAuditRepository;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

/**
 * One email can be verified on several accounts (one per phone number), but the login system keeps an email and its
 * password on one login only. After an email + password sign-in this lists every account that holds the same email,
 * and opens the one the person chooses.
 *
 * <p>Who may see the list: the caller must prove the email with a fresh email + password sign-in whose own account
 * holds that email as verified by Craves. A Firebase user somebody made themselves has no such account, so it reaches
 * nothing. Every listed account verified the same email with Craves' own code.
 */
@Service
public class EmailAccountsService {
    /** A sign-in older than this must be done again before it can open another account. */
    static final Duration FRESH = Duration.ofMinutes(15);
    private static final String PASSWORD_PROVIDER = "password";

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

    /** The accounts on the signed-in email, the caller's own first. Empty when the sign-in proves no email: the app then signs in as before. */
    public List<Account> list(String firebaseIdToken) {
        Row own = owner(firebaseIdToken);
        if (own == null) return List.of();
        List<Account> accounts = new ArrayList<>();
        for (Row row : sameEmail(own.email())) {
            List<String> roles = jdbc.queryForList(
                "SELECT role_code FROM auth_identity_role WHERE identity_id = ? AND role_code IN ('CUSTOMER', 'CHEF') ORDER BY role_code DESC",
                String.class, row.id());
            Account account = new Account(row.id(), maskPhone(row.phoneNumber()), roles, row.id().equals(own.id()));
            if (account.current()) accounts.add(0, account);
            else accounts.add(account);
        }
        return accounts;
    }

    /** A custom token for the chosen account's login: the app signs in with it exactly as after a phone OTP. */
    public String choose(String firebaseIdToken, UUID accountId) {
        Row own = owner(firebaseIdToken);
        if (own == null || accountId == null) throw refused();
        Row chosen = sameEmail(own.email()).stream().filter(row -> row.id().equals(accountId)).findFirst().orElseThrow(EmailAccountsService::refused);
        try {
            String token = firebase.createCustomToken(chosen.firebaseUid());
            if (!chosen.id().equals(own.id())) {
                audits.save(new AuthAudit(chosen.id(), "EMAIL_ACCOUNT_CHOSEN", "Opened by an email sign-in on account " + own.id(), null, null));
            }
            return token;
        } catch (FirebaseAuthException error) {
            throw new AuthException(HttpStatus.SERVICE_UNAVAILABLE, "EMAIL_ACCOUNTS_UNAVAILABLE", "Sign-in is temporarily unavailable");
        }
    }

    /** The caller's own account when the token is a fresh email + password sign-in on an email that account holds as verified; else null. */
    private Row owner(String firebaseIdToken) {
        if (!StringUtils.hasText(firebaseIdToken)) throw refused();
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

    private List<Row> sameEmail(String email) {
        return jdbc.query(SELECT + "WHERE lower(email) = lower(?) AND email_verified AND status = 'ACTIVE' ORDER BY created_at, id",
            EmailAccountsService::row, email);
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
