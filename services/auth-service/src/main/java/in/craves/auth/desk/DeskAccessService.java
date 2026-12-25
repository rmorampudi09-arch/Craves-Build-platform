package in.craves.auth.desk;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.firebase.FirebaseApp;
import com.google.firebase.auth.AuthErrorCode;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseAuthException;
import com.google.firebase.auth.UserRecord;
import in.craves.auth.admin.InternalAdminRoleRepository;
import in.craves.auth.admin.InternalAdminRoles;
import in.craves.auth.admin.StaffRoleGrantService;
import in.craves.auth.centralotp.CentralOtpProvider;
import in.craves.auth.exception.AuthException;
import in.craves.auth.password.LoginPasswordService;
import in.craves.auth.security.CurrentUser;
import java.time.Clock;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Who may use the FSSAI desk and the admin centre, and the desk's password.
 *
 * <p>A platform administrator gives or removes access; nothing changes until they enter a code sent to their own
 * phone. A desk agent signs in with email and a password, and sets that password with a code sent to the phone the
 * administrator registered for them. FSSAI_ADMIN is not an internal administrator role, so it never opens the admin portal.
 */
@Service
public class DeskAccessService {
    public static final String FSSAI_ADMIN = "FSSAI_ADMIN";
    static final Duration CODE_LIFE = Duration.ofMinutes(5);
    static final int MAX_ATTEMPTS = 5;
    /** shortcut: one shared bucket per kind of request; per-caller limits when more than a few admins and agents exist. */
    static final int HOURLY_LIMIT = 60;
    /** Codes one account can be sent for its password in an hour, so the form cannot be used to flood a phone. */
    static final int PASSWORD_CODES_PER_HOUR = 5;
    private static final String REASON = "Changed in the admin centre and confirmed with the administrator's phone OTP";
    private static final Logger LOGGER = LoggerFactory.getLogger(DeskAccessService.class);

    private final JdbcTemplate jdbc;
    private final FirebaseAuth firebase;
    private final CentralOtpProvider otp;
    private final StaffRoleGrantService internalGrants;
    private final InternalAdminRoleRepository internalRoles;
    private final TransactionTemplate tx;
    private final Clock clock;
    private final ObjectMapper json = new ObjectMapper();

    /** `phone` is masked. */
    public record Person(UUID identityId, String name, String email, String phone, List<String> roles) {}
    /** `sentTo` is the masked phone the code went to; null for a password code, so the form says nothing about the account. */
    public record Challenge(UUID challengeId, String sentTo, long expiresAt) {}
    public record GrantRequest(String fullName, String email, String phoneNumber, Set<String> roles) {}

    private record Pending(String purpose, UUID actor, String phone, JsonNode payload) {}
    private record Account(UUID id, String firebaseUid, String phone, String email, boolean emailVerified, String status) {}

    @Autowired
    public DeskAccessService(JdbcTemplate jdbc, FirebaseApp app, CentralOtpProvider otp, StaffRoleGrantService internalGrants,
        InternalAdminRoleRepository internalRoles, PlatformTransactionManager transactions, Clock clock) {
        this(jdbc, FirebaseAuth.getInstance(app), otp, internalGrants, internalRoles, transactions, clock);
    }

    DeskAccessService(JdbcTemplate jdbc, FirebaseAuth firebase, CentralOtpProvider otp, StaffRoleGrantService internalGrants,
        InternalAdminRoleRepository internalRoles, PlatformTransactionManager transactions, Clock clock) {
        this.jdbc = jdbc;
        this.firebase = firebase;
        this.otp = otp;
        this.internalGrants = internalGrants;
        this.internalRoles = internalRoles;
        this.tx = new TransactionTemplate(transactions);
        this.clock = clock;
    }

    /** Every role this page gives: the internal administrator roles and the desk role. */
    public static Set<String> managedRoles() {
        Set<String> roles = new TreeSet<>(InternalAdminRoles.codes());
        roles.add(FSSAI_ADMIN);
        return roles;
    }

    public List<Person> people(CurrentUser actor) {
        requirePlatformAdmin(actor);
        List<String> managed = List.copyOf(managedRoles());
        return jdbc.query("""
            SELECT i.id, i.display_name, i.email, i.phone_number, string_agg(r.role_code, ',' ORDER BY r.role_code) AS roles
              FROM auth_identity i JOIN auth_identity_role r ON r.identity_id = i.id
             WHERE r.role_code IN (%s)
             GROUP BY i.id ORDER BY i.display_name NULLS LAST, i.id LIMIT 500
            """.formatted(placeholders(managed.size())),
            (rs, row) -> new Person(rs.getObject("id", UUID.class), rs.getString("display_name"), rs.getString("email"),
                mask(rs.getString("phone_number")), Arrays.asList(rs.getString("roles").split(","))),
            managed.toArray());
    }

    public Challenge startGrant(CurrentUser actor, GrantRequest request) {
        requirePlatformAdmin(actor);
        String name = request == null || request.fullName() == null ? "" : request.fullName().trim().replaceAll("\\s+", " ");
        String email = email(request == null ? null : request.email());
        String phone = phone(request == null ? null : request.phoneNumber());
        Set<String> roles = new TreeSet<>();
        for (String role : request == null || request.roles() == null ? Set.<String>of() : request.roles()) {
            roles.add(role == null ? "" : role.trim().toUpperCase(Locale.ROOT));
        }
        if (name.length() < 2 || name.length() > 160 || email == null || phone == null || roles.isEmpty() || !managedRoles().containsAll(roles)) {
            throw AuthException.badRequest("ACCESS_REQUEST_INVALID", "Enter the name, email and mobile number, and choose at least one role.");
        }
        requireGrantable(email, phone);
        return challenge(actor, "ACCESS_GRANT", Map.of("name", name, "email", email, "phone", phone, "roles", roles));
    }

    public Challenge startRemove(CurrentUser actor, UUID identityId) {
        requirePlatformAdmin(actor);
        if (identityId == null || account("id = ?", identityId) == null) {
            throw new AuthException(HttpStatus.NOT_FOUND, "ACCESS_PERSON_NOT_FOUND", "This person was not found.");
        }
        if (identityId.equals(actor.identityId())) {
            throw AuthException.conflict("ACCESS_OWN_REMOVAL", "You cannot remove your own access.");
        }
        return challenge(actor, "ACCESS_REMOVE", Map.of("identityId", identityId.toString()));
    }

    /** The acting administrator's code: applies the pending change and returns the people list. */
    public List<Person> confirm(CurrentUser actor, UUID challengeId, String code) {
        requirePlatformAdmin(actor);
        Pending pending = attempt(challengeId, actor.identityId(), "ACCESS_GRANT", "ACCESS_REMOVE");
        otp.verify(pending.phone(), code);
        consume(challengeId);
        if ("ACCESS_GRANT".equals(pending.purpose())) {
            grant(actor, pending.payload());
        } else {
            remove(actor, UUID.fromString(pending.payload().path("identityId").asText()));
        }
        return people(actor);
    }

    /**
     * Sends a password code to the phone of the desk account that holds this email. The answer is the same whether
     * or not such an account exists, so the form cannot be used to find out who has access.
     */
    public Challenge startPassword(String rawEmail) {
        limit("desk-password");
        String email = email(rawEmail);
        Account account = email == null ? null : account(
            "status = 'ACTIVE' AND email_verified AND lower(email) = ? AND EXISTS (SELECT 1 FROM auth_identity_role r "
                + "WHERE r.identity_id = auth_identity.id AND r.role_code = '" + FSSAI_ADMIN + "')", email);
        UUID id = UUID.randomUUID();
        long expiresAt = clock.millis() + CODE_LIFE.toMillis();
        if (account != null) {
            Integer recent = jdbc.queryForObject("SELECT count(*) FROM auth_action_otp WHERE actor_identity_id = ? "
                + "AND purpose = 'DESK_PASSWORD' AND created_at > now() - interval '1 hour'", Integer.class, account.id());
            if (recent != null && recent < PASSWORD_CODES_PER_HOUR) {
                otp.send(account.phone(), false);
                insert(id, "DESK_PASSWORD", account.id(), account.phone(), Map.of("email", email));
            }
        }
        return new Challenge(id, null, expiresAt);
    }

    public void finishPassword(UUID challengeId, String code, String password) {
        LoginPasswordService.requireAcceptable(password, null, null);
        Pending pending = attempt(challengeId, null, "DESK_PASSWORD");
        LoginPasswordService.requireAcceptable(password, pending.payload().path("email").asText(), pending.phone());
        otp.verify(pending.phone(), code);
        consume(challengeId);
        Account account = account("id = ?", pending.actor());
        String email = pending.payload().path("email").asText();
        if (account == null || !"ACTIVE".equals(account.status()) || !account.emailVerified() || !email.equalsIgnoreCase(account.email())
            || !hasRole(account.id(), FSSAI_ADMIN)) {
            throw AuthException.forbidden("DESK_ACCESS_REQUIRED", "This account no longer has desk access.");
        }
        try {
            firebase.updateUser(new UserRecord.UpdateRequest(account.firebaseUid()).setEmail(email).setEmailVerified(true).setPassword(password));
            firebase.revokeRefreshTokens(account.firebaseUid());
        } catch (FirebaseAuthException error) {
            if (error.getAuthErrorCode() == AuthErrorCode.EMAIL_ALREADY_EXISTS) {
                throw AuthException.conflict("EMAIL_IN_USE", "This email is already used by another Craves login. Contact Craves.");
            }
            throw new AuthException(HttpStatus.SERVICE_UNAVAILABLE, "PASSWORD_UNAVAILABLE", "Passwords are temporarily unavailable");
        }
        tx.executeWithoutResult(status -> {
            signOutEverywhere(account.id(), "DESK_PASSWORD_SET");
            audit(account.id(), account.id(), "DESK_PASSWORD_SET", "Desk password set with the account's phone OTP");
        });
    }

    private void grant(CurrentUser actor, JsonNode payload) {
        String name = payload.path("name").asText(), email = payload.path("email").asText(), phone = payload.path("phone").asText();
        Set<String> roles = new TreeSet<>();
        payload.path("roles").forEach(role -> roles.add(role.asText()));
        requireGrantable(email, phone);
        Account existing = account("phone_number = ?", phone);
        String uid = existing != null ? existing.firebaseUid() : login(phone, name);
        tx.executeWithoutResult(status -> {
            UUID id;
            if (existing == null) {
                id = UUID.randomUUID();
                jdbc.update("INSERT INTO auth_identity (id, firebase_uid, phone_number, email, email_verified, email_verified_at, "
                    + "email_revision, display_name) VALUES (?, ?, ?, ?, true, now(), 1, ?)", id, uid, phone, email, name);
                jdbc.update("INSERT INTO auth_identity_role (identity_id, role_code) VALUES (?, 'CUSTOMER') ON CONFLICT DO NOTHING", id);
            } else {
                id = existing.id();
                // The administrator vouches for the address with their OTP. A different verified address is refused above.
                jdbc.update("UPDATE auth_identity SET email = ?, email_verified = true, email_verified_at = COALESCE(email_verified_at, now()), "
                    + "email_revision = email_revision + CASE WHEN email_verified AND lower(email) = ? THEN 0 ELSE 1 END, "
                    + "display_name = COALESCE(NULLIF(display_name, ''), ?), updated_at = now() WHERE id = ?", email, email, name, id);
            }
            if (roles.remove(FSSAI_ADMIN) && jdbc.update(
                "INSERT INTO auth_identity_role (identity_id, role_code) VALUES (?, '" + FSSAI_ADMIN + "') ON CONFLICT DO NOTHING", id) == 1) {
                signOutEverywhere(id, "DESK_ACCESS_CHANGE");
                audit(id, actor.identityId(), "DESK_ACCESS_GRANTED", REASON);
            }
            if (!roles.isEmpty()) {
                internalGrants.grant(actor.identityId(), actor.tokenVersion(), Set.of(phone), false, roles, REASON, UUID.randomUUID());
            }
        });
    }

    private void remove(CurrentUser actor, UUID identityId) {
        tx.executeWithoutResult(status -> {
            List<Long> versions = jdbc.queryForList("SELECT token_version FROM auth_identity WHERE id = ? FOR UPDATE", Long.class, identityId);
            if (versions.isEmpty()) return;
            boolean internal = !jdbc.queryForList("SELECT role_code FROM auth_identity_role WHERE identity_id = ? AND role_code IN ("
                + placeholders(InternalAdminRoles.codes().size()) + ")", String.class, with(identityId, InternalAdminRoles.codes())).isEmpty();
            if (internal) {
                // Keeps its own rules: the last platform administrator stays, and the admin-portal marker goes with the roles.
                internalRoles.replaceRoles(actor.identityId(), actor.tokenVersion(), identityId, Set.of(), versions.getFirst(), REASON, UUID.randomUUID());
            }
            if (jdbc.update("DELETE FROM auth_identity_role WHERE identity_id = ? AND role_code = '" + FSSAI_ADMIN + "'", identityId) == 1) {
                signOutEverywhere(identityId, "DESK_ACCESS_CHANGE");
                audit(identityId, actor.identityId(), "DESK_ACCESS_REMOVED", REASON);
            }
        });
    }

    /** The login for a phone number, made when the person has never signed in to Craves. */
    private String login(String phone, String name) {
        try {
            try {
                return firebase.getUserByPhoneNumber(phone).getUid();
            } catch (FirebaseAuthException missing) {
                if (missing.getAuthErrorCode() != AuthErrorCode.USER_NOT_FOUND) throw missing;
                return firebase.createUser(new UserRecord.CreateRequest().setPhoneNumber(phone).setDisplayName(name)).getUid();
            }
        } catch (FirebaseAuthException error) {
            LOGGER.warn("Desk access: login lookup failed code={}", error.getAuthErrorCode());
            throw new AuthException(HttpStatus.SERVICE_UNAVAILABLE, "ACCESS_UNAVAILABLE", "Access changes are temporarily unavailable. Try again shortly.");
        }
    }

    /** One email opens one account, and an account's own verified email is never replaced from this page. */
    private void requireGrantable(String email, String phone) {
        Account byPhone = account("phone_number = ?", phone);
        if (byPhone != null && !"ACTIVE".equals(byPhone.status())) {
            throw AuthException.conflict("ACCESS_ACCOUNT_NOT_ACTIVE", "The Craves account on this mobile number is not active.");
        }
        if (byPhone != null && byPhone.emailVerified() && byPhone.email() != null && !byPhone.email().equalsIgnoreCase(email)) {
            throw AuthException.conflict("ACCESS_EMAIL_MISMATCH", "This mobile number already has a Craves account with a different email. Use that email.");
        }
        Integer others = jdbc.queryForObject("SELECT count(*) FROM auth_identity WHERE lower(email) = ? AND email_verified AND phone_number <> ?",
            Integer.class, email, phone);
        if (others != null && others > 0) {
            throw AuthException.conflict("EMAIL_IN_USE", "This email already belongs to another Craves account.");
        }
    }

    private Challenge challenge(CurrentUser actor, String purpose, Map<String, Object> payload) {
        limit("access-otp");
        otp.send(actor.phoneNumber(), false);
        UUID id = UUID.randomUUID();
        insert(id, purpose, actor.identityId(), actor.phoneNumber(), payload);
        return new Challenge(id, mask(actor.phoneNumber()), clock.millis() + CODE_LIFE.toMillis());
    }

    private void insert(UUID id, String purpose, UUID actor, String phone, Map<String, Object> payload) {
        try {
            jdbc.update("INSERT INTO auth_action_otp (id, purpose, actor_identity_id, phone_number, payload, expires_at) "
                + "VALUES (?, ?, ?, ?, ?, now() + (? * interval '1 second'))", id, purpose, actor, phone, json.writeValueAsString(payload), CODE_LIFE.toSeconds());
        } catch (com.fasterxml.jackson.core.JsonProcessingException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    /** Counts this try before the code is checked, so a wrong code uses one up even if the caller drops the connection. */
    private Pending attempt(UUID challengeId, UUID actor, String... purposes) {
        List<Object> arguments = new ArrayList<>(List.of(MAX_ATTEMPTS));
        arguments.addAll(List.of((Object[]) purposes));
        arguments.add(challengeId);
        List<Pending> rows = challengeId == null ? List.of() : jdbc.query("UPDATE auth_action_otp SET attempts = attempts + 1 "
            + "WHERE consumed_at IS NULL AND expires_at > now() AND attempts < ? AND purpose IN (" + placeholders(purposes.length) + ") AND id = ? "
            + "RETURNING purpose, actor_identity_id, phone_number, payload", (rs, row) -> {
                try {
                    return new Pending(rs.getString(1), rs.getObject(2, UUID.class), rs.getString(3), json.readTree(rs.getString(4)));
                } catch (com.fasterxml.jackson.core.JsonProcessingException impossible) {
                    throw new IllegalStateException(impossible);
                }
            }, arguments.toArray());
        if (rows.isEmpty() || actor != null && !actor.equals(rows.getFirst().actor())) {
            throw AuthException.badRequest("OTP_EXPIRED", "This code has expired. Request a new code.");
        }
        return rows.getFirst();
    }

    private void consume(UUID challengeId) {
        if (jdbc.update("UPDATE auth_action_otp SET consumed_at = now() WHERE id = ? AND consumed_at IS NULL", challengeId) != 1) {
            throw AuthException.conflict("OTP_ALREADY_USED", "This code was already used. Request a new code.");
        }
    }

    private void signOutEverywhere(UUID identityId, String reason) {
        jdbc.update("UPDATE auth_identity SET token_version = token_version + 1, updated_at = now() WHERE id = ?", identityId);
        jdbc.update("UPDATE refresh_session SET revoked_at = now(), revoke_reason = ? WHERE identity_id = ? AND revoked_at IS NULL", reason, identityId);
    }

    private void audit(UUID identityId, UUID actor, String action, String details) {
        jdbc.update("INSERT INTO auth_audit (id, identity_id, action, actor_identity_id, details, created_at) VALUES (?, ?, ?, ?, ?, now())",
            UUID.randomUUID(), identityId, action, actor, details);
    }

    /** The token must be current and the role still held: a removed administrator's old session changes nothing. */
    private void requirePlatformAdmin(CurrentUser actor) {
        if (actor == null) throw AuthException.unauthorized("AUTHENTICATION_REQUIRED", "Authentication is required");
        Integer current = jdbc.queryForObject("SELECT count(*) FROM auth_identity i WHERE i.id = ? AND i.status = 'ACTIVE' AND i.token_version = ? "
            + "AND EXISTS (SELECT 1 FROM auth_identity_role r WHERE r.identity_id = i.id AND r.role_code = 'PLATFORM_ADMIN')",
            Integer.class, actor.identityId(), actor.tokenVersion());
        if (current == null || current != 1) throw AuthException.forbidden("PLATFORM_ADMIN_REQUIRED", "Only a platform administrator can change access.");
    }

    private boolean hasRole(UUID identityId, String role) {
        Integer held = jdbc.queryForObject("SELECT count(*) FROM auth_identity_role WHERE identity_id = ? AND role_code = ?", Integer.class, identityId, role);
        return held != null && held > 0;
    }

    private Account account(String where, Object argument) {
        List<Account> rows = jdbc.query("SELECT id, firebase_uid, phone_number, email, email_verified, status FROM auth_identity WHERE " + where,
            (rs, row) -> new Account(rs.getObject(1, UUID.class), rs.getString(2), rs.getString(3), rs.getString(4), rs.getBoolean(5), rs.getString(6)), argument);
        return rows.isEmpty() ? null : rows.getFirst();
    }

    private void limit(String scope) {
        Integer count = jdbc.queryForObject("INSERT INTO auth_phone_otp_limits(scope,bucket,count) VALUES (?,?,1) "
            + "ON CONFLICT(scope,bucket) DO UPDATE SET count=auth_phone_otp_limits.count+1 RETURNING count", Integer.class, scope, clock.millis() / 3_600_000);
        if (count == null || count > HOURLY_LIMIT) {
            throw new AuthException(HttpStatus.TOO_MANY_REQUESTS, "ACCESS_RATE_LIMIT", "Too many requests. Please try again later.");
        }
    }

    /** Lower-case address, or null when it is not one. */
    static String email(String value) {
        String email = value == null ? "" : value.trim().toLowerCase(Locale.ROOT);
        return email.length() <= 320 && email.matches("[^@\\s]+@[^@\\s]+\\.[^@\\s]+") ? email : null;
    }

    /** An Indian mobile number as +91XXXXXXXXXX, or null. */
    static String phone(String value) {
        String digits = value == null ? "" : value.replaceAll("[\\s-]", "");
        if (digits.startsWith("+91")) digits = digits.substring(3);
        return digits.matches("[6-9][0-9]{9}") ? "+91" + digits : null;
    }

    static String mask(String phone) {
        String digits = phone == null ? "" : phone.replaceAll("\\D", "");
        return digits.length() < 3 ? "•••••" : "••••• ••" + digits.substring(digits.length() - 3);
    }

    private static String placeholders(int count) {
        return String.join(",", java.util.Collections.nCopies(count, "?"));
    }

    private static Object[] with(Object first, Set<String> rest) {
        List<Object> all = new ArrayList<>(List.of(first));
        all.addAll(rest);
        return all.toArray();
    }
}
