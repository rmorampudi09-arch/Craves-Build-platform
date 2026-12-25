package in.craves.auth.password;

import com.google.firebase.FirebaseApp;
import com.google.firebase.auth.AuthErrorCode;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseAuthException;
import com.google.firebase.auth.UserInfo;
import com.google.firebase.auth.UserRecord;
import in.craves.auth.domain.AuthAudit;
import in.craves.auth.exception.AuthException;
import in.craves.auth.repository.AuthAuditRepository;
import in.craves.auth.security.CurrentUser;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

/**
 * A password for a person who signed up with a phone number. Their login (the Firebase user) has a phone only, so email
 * sign-in and "Forgot password" cannot work for them. Setting a password puts the email Craves has verified, and the
 * password, on that login. Only a first password is set here: changing one needs the current password, which the app
 * checks with Firebase itself.
 */
@Service
public class LoginPasswordService {
    static final int MIN_LENGTH = 8;
    static final int MAX_LENGTH = 128;
    private static final String PASSWORD_PROVIDER = "password";
    /** A first password is a new way into the account, so the session alone is not enough: the person signed in this recently. */
    static final Duration RECENT_SIGN_IN = Duration.ofMinutes(15);
    /** shortcut: the most guessed passwords only; a breached-password list when email sign-in has many users. */
    private static final Set<String> COMMON = Set.of("password", "password1", "password123", "passw0rd", "12345678", "123456789",
        "1234567890", "87654321", "11111111", "00000000", "12341234", "qwertyui", "qwerty123", "asdfghjk", "abcd1234", "abc12345",
        "iloveyou", "welcome1", "welcome123", "admin123", "india123", "craves123", "homechef", "letmein1");
    private static final Logger LOGGER = LoggerFactory.getLogger(LoginPasswordService.class);

    private final JdbcTemplate jdbc;
    private final FirebaseAuth firebase;
    private final AuthAuditRepository audits;
    @Autowired(required = false)
    private AccountChangeNotices notices;

    /** `sharedPassword`: this login has none, but the email already has one on the person's other account (see EmailAccountsService). */
    public record State(boolean passwordSet, String email, boolean emailVerified, boolean sharedPassword) {}

    private record Login(String firebaseUid, String email, boolean emailVerified, Instant lastLoginAt) {}

    @Autowired
    public LoginPasswordService(JdbcTemplate jdbc, FirebaseApp app, AuthAuditRepository audits) {
        this(jdbc, FirebaseAuth.getInstance(app), audits);
    }

    LoginPasswordService(JdbcTemplate jdbc, FirebaseAuth firebase, AuthAuditRepository audits) {
        this.jdbc = jdbc;
        this.firebase = firebase;
        this.audits = audits;
    }

    public State state(CurrentUser user) {
        Login login = login(user);
        boolean own = hasPassword(record(login));
        return new State(own, login.email(), login.emailVerified(), !own && sharedPassword(login));
    }

    /** True when another active account that holds this same verified email has the password for it. */
    private boolean sharedPassword(Login login) {
        if (!login.emailVerified() || !StringUtils.hasText(login.email())) return false;
        try {
            UserRecord holder = firebase.getUserByEmail(login.email());
            if (holder.getUid().equals(login.firebaseUid()) || !hasPassword(holder)) return false;
            Integer accounts = jdbc.queryForObject(
                "SELECT count(*) FROM auth_identity WHERE firebase_uid = ? AND status = 'ACTIVE' AND email_verified AND lower(email) = lower(?)",
                Integer.class, holder.getUid(), login.email());
            return accounts != null && accounts > 0;
        } catch (FirebaseAuthException error) {
            // Nobody has a login on this email (or Firebase is unreachable): offer "Set a password" as before.
            return false;
        }
    }

    /** The rules every Craves password meets; the email and phone, when known, must not be the password. */
    public static void requireAcceptable(String password, String email, String phoneNumber) {
        if (password == null || password.length() < MIN_LENGTH || password.length() > MAX_LENGTH) {
            throw AuthException.badRequest("PASSWORD_INVALID", "Use " + MIN_LENGTH + " to " + MAX_LENGTH + " characters");
        }
        if (password.isBlank() || COMMON.contains(password.toLowerCase(Locale.ROOT)) || password.chars().distinct().count() == 1) {
            throw weak();
        }
        if (password.equalsIgnoreCase(email) || (phoneNumber != null && phoneNumber.endsWith(password))) {
            throw weak();
        }
    }

    public State set(CurrentUser user, String password) {
        requireAcceptable(password, null, null);
        Login login = login(user);
        requireAcceptable(password, login.email(), user.phoneNumber());
        // A copied session must not add a password: only a person who signed in a moment ago can.
        if (login.lastLoginAt() == null || login.lastLoginAt().plus(RECENT_SIGN_IN).isBefore(Instant.now())) {
            throw AuthException.forbidden("RECENT_SIGN_IN_REQUIRED", "Sign in again to set a password");
        }
        if (!login.emailVerified() || !StringUtils.hasText(login.email())) {
            throw AuthException.conflict("EMAIL_VERIFICATION_REQUIRED", "Verify your email before setting a password");
        }
        // A stolen session must not replace a password: that path asks for the current one.
        if (hasPassword(record(login))) {
            throw AuthException.conflict("PASSWORD_ALREADY_SET", "This account already has a password. Change it with your current password.");
        }
        UserRecord.UpdateRequest add = new UserRecord.UpdateRequest(login.firebaseUid())
            .setEmail(login.email()).setEmailVerified(true).setPassword(password);
        try {
            try {
                firebase.updateUser(add);
            } catch (FirebaseAuthException taken) {
                if (taken.getAuthErrorCode() != AuthErrorCode.EMAIL_ALREADY_EXISTS || !removedStrayLogin(login.email(), login.firebaseUid())) throw taken;
                firebase.updateUser(add);
            }
        } catch (FirebaseAuthException error) {
            if (error.getAuthErrorCode() == AuthErrorCode.EMAIL_ALREADY_EXISTS) {
                throw AuthException.conflict("EMAIL_IN_USE", "This email is already used by another Craves login");
            }
            throw unavailable();
        }
        audits.save(new AuthAudit(user.identityId(), "LOGIN_PASSWORD_SET", "Password set for email sign-in", null, null));
        if (notices != null) {
            notices.tell(user.identityId(), user.roles(), "PASSWORD_ADDED", "Password added to your account",
                "A password for signing in with your email was added to your Craves account. If this was not you, contact Craves support.", null);
        }
        return new State(true, login.email(), true, false);
    }

    /**
     * After the person verified a new email: a login that has a password moves to it, so the old address stops signing in.
     * A login without a password has no email and is left alone. Never fails the verification: a miss is logged for staff.
     */
    public void followVerifiedEmail(UUID identityId) {
        try {
            List<Login> rows = jdbc.query("SELECT firebase_uid, email, email_verified FROM auth_identity WHERE id = ?",
                (rs, row) -> new Login(rs.getString(1), rs.getString(2), rs.getBoolean(3), null), identityId);
            if (rows.isEmpty() || !rows.getFirst().emailVerified() || !StringUtils.hasText(rows.getFirst().email())) return;
            Login login = rows.getFirst();
            UserRecord record = firebase.getUser(login.firebaseUid());
            if (!hasPassword(record) || login.email().equalsIgnoreCase(record.getEmail())) return;
            UserRecord.UpdateRequest move = new UserRecord.UpdateRequest(login.firebaseUid()).setEmail(login.email()).setEmailVerified(true);
            try {
                firebase.updateUser(move);
            } catch (FirebaseAuthException first) {
                // Another Craves login holding the address will not change on a second try; a stray one is removed
                // first, and anything else may have been a passing fault.
                if (first.getAuthErrorCode() == AuthErrorCode.EMAIL_ALREADY_EXISTS && !removedStrayLogin(login.email(), login.firebaseUid())) throw first;
                firebase.updateUser(move);
            }
        } catch (FirebaseAuthException | RuntimeException error) {
            // The class or code only: a message can carry the address.
            String code = error instanceof FirebaseAuthException firebaseError ? String.valueOf(firebaseError.getAuthErrorCode()) : error.getClass().getSimpleName();
            LOGGER.error("CRAVES_ALERT alert=LOGIN_EMAIL_NOT_FOLLOWED identityId={} error={}", identityId, code);
        }
    }

    /**
     * A login somebody made directly in Firebase on this address would block its real owner, who has just proved the
     * mailbox to Craves. Such a login has no phone number and no Craves account, so it can never sign in to Craves:
     * it is removed. Any login with a phone number or an account is left alone. True when one was removed.
     */
    private boolean removedStrayLogin(String email, String ownUid) {
        try {
            UserRecord holder = firebase.getUserByEmail(email);
            if (holder.getUid().equals(ownUid) || StringUtils.hasText(holder.getPhoneNumber())) return false;
            Integer accounts = jdbc.queryForObject("SELECT count(*) FROM auth_identity WHERE firebase_uid = ?", Integer.class, holder.getUid());
            if (accounts == null || accounts > 0) return false;
            firebase.deleteUser(holder.getUid());
            LOGGER.warn("CRAVES_ALERT alert=STRAY_EMAIL_LOGIN_REMOVED");
            return true;
        } catch (FirebaseAuthException | RuntimeException error) {
            return false;
        }
    }

    private Login login(CurrentUser user) {
        if (user == null) throw AuthException.unauthorized("AUTHENTICATION_REQUIRED", "Authentication is required");
        List<Object[]> rows = jdbc.query("SELECT firebase_uid, email, email_verified, status, token_version, last_login_at FROM auth_identity WHERE id = ?",
            (rs, row) -> new Object[] {rs.getString(1), rs.getString(2), rs.getBoolean(3), rs.getString(4), rs.getLong(5), rs.getTimestamp(6)}, user.identityId());
        if (rows.isEmpty()) throw AuthException.unauthorized("AUTHENTICATION_REQUIRED", "Authentication is required");
        Object[] row = rows.getFirst();
        if (!"ACTIVE".equals(row[3])) throw AuthException.forbidden("IDENTITY_NOT_ACTIVE", "Identity is not active");
        if ((Long) row[4] != user.tokenVersion()) throw AuthException.unauthorized("AUTHENTICATION_REQUIRED", "Authentication is required");
        return new Login((String) row[0], (String) row[1], (Boolean) row[2], row[5] == null ? null : ((java.sql.Timestamp) row[5]).toInstant());
    }

    private UserRecord record(Login login) {
        try {
            return firebase.getUser(login.firebaseUid());
        } catch (FirebaseAuthException error) {
            throw unavailable();
        }
    }

    private static boolean hasPassword(UserRecord record) {
        UserInfo[] providers = record.getProviderData();
        if (providers == null) return false;
        for (UserInfo provider : providers) {
            if (PASSWORD_PROVIDER.equals(provider.getProviderId())) return true;
        }
        return false;
    }

    private static AuthException weak() {
        return AuthException.badRequest("PASSWORD_WEAK", "Choose a password that is harder to guess");
    }

    private static AuthException unavailable() {
        return new AuthException(HttpStatus.SERVICE_UNAVAILABLE, "PASSWORD_UNAVAILABLE", "Passwords are temporarily unavailable");
    }
}
