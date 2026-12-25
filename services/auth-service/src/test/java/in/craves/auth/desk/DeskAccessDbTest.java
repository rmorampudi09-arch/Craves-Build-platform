package in.craves.auth.desk;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.google.firebase.auth.AuthErrorCode;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseAuthException;
import com.google.firebase.auth.UserRecord;
import in.craves.auth.admin.InternalAdminRoleRepository;
import in.craves.auth.admin.StaffRoleGrantService;
import in.craves.auth.centralotp.CentralOtpProvider;
import in.craves.auth.exception.AuthException;
import in.craves.auth.security.CurrentUser;
import java.net.URI;
import java.time.Clock;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

/** Giving and removing access needs the administrator's code; a desk password needs the account's code. */
@EnabledIfEnvironmentVariable(named = "EMAIL_TEST_DB_URL", matches = ".+")
class DeskAccessDbTest {
    static JdbcTemplate jdbc;
    static DataSourceTransactionManager transactions;
    FirebaseAuth firebase;
    CentralOtpProvider otp;
    DeskAccessService service;

    @BeforeAll
    static void schema() {
        String url = System.getenv("EMAIL_TEST_DB_URL");
        URI uri = URI.create(url.substring("jdbc:".length()));
        if (!("true".equals(System.getenv("GITHUB_ACTIONS")) || "True".equalsIgnoreCase(System.getenv("TF_BUILD")))
            || !"true".equals(System.getenv("EMAIL_TEST_DISPOSABLE")) || !"postgresql".equals(uri.getScheme())
            || !List.of("localhost", "127.0.0.1").contains(uri.getHost()) || !"/craves_email_test".equals(uri.getPath())
            || uri.getQuery() != null || uri.getUserInfo() != null) {
            throw new IllegalStateException("Only the explicitly disposable CI PostgreSQL service is allowed");
        }
        String user = System.getenv("EMAIL_TEST_DB_USER");
        String password = System.getenv("EMAIL_TEST_DB_PASSWORD");
        var admin = new JdbcTemplate(new DriverManagerDataSource(url, user, password));
        // V7 and V9 own objects outside Flyway's schema (as in ChefRoleRevokeDbTest).
        admin.execute("DROP SCHEMA IF EXISTS academy_schema CASCADE");
        admin.execute("DROP TABLE IF EXISTS public.admin_explorer_admission CASCADE");
        admin.execute("DROP TABLE IF EXISTS public.admin_explorer_audit CASCADE");
        admin.execute("DROP FUNCTION IF EXISTS public.reject_admin_explorer_audit_mutation()");
        admin.execute("DROP SCHEMA IF EXISTS desk_access_test CASCADE");
        admin.execute("CREATE SCHEMA desk_access_test");
        var source = new DriverManagerDataSource(url + "?currentSchema=desk_access_test", user, password);
        Flyway.configure().dataSource(source).schemas("desk_access_test").defaultSchema("desk_access_test").load().migrate();
        jdbc = new JdbcTemplate(source);
        transactions = new DataSourceTransactionManager(source);
    }

    @BeforeEach
    void fresh() {
        jdbc.update("DELETE FROM auth_phone_otp_limits");
        firebase = mock(FirebaseAuth.class);
        otp = mock(CentralOtpProvider.class);
        service = new DeskAccessService(jdbc, firebase, otp, new StaffRoleGrantService(jdbc), new InternalAdminRoleRepository(jdbc),
            transactions, Clock.systemUTC());
    }

    @Test
    void aNewAgentGetsOnlyTheDeskRoleAndOnlyAfterTheAdministratorsCode() throws Exception {
        CurrentUser admin = person("PLATFORM_ADMIN");
        String phone = phone();
        String email = "agent-" + UUID.randomUUID() + "@example.com";
        FirebaseAuthException notFound = firebaseError(AuthErrorCode.USER_NOT_FOUND);
        when(firebase.getUserByPhoneNumber(phone)).thenThrow(notFound);
        UserRecord created = mock(UserRecord.class);
        when(created.getUid()).thenReturn("uid-" + UUID.randomUUID());
        when(firebase.createUser(any())).thenReturn(created);

        var challenge = service.startGrant(admin, new DeskAccessService.GrantRequest(" Asha  Rao ", email.toUpperCase(), phone.substring(3), Set.of("fssai_admin")));
        verify(otp).send(admin.phoneNumber(), false);
        assertThat(challenge.sentTo()).endsWith(admin.phoneNumber().substring(admin.phoneNumber().length() - 3)).doesNotContain(admin.phoneNumber());
        assertThat(count("SELECT count(*) FROM auth_identity WHERE phone_number = ?", phone)).isZero();

        doThrow(AuthException.badRequest("OTP_INVALID", "wrong")).when(otp).verify(admin.phoneNumber(), "000000");
        assertThatThrownBy(() -> service.confirm(admin, challenge.challengeId(), "000000")).hasMessageContaining("wrong");
        assertThat(count("SELECT count(*) FROM auth_identity WHERE phone_number = ?", phone)).isZero();
        // Another administrator cannot use this administrator's pending change.
        assertThatThrownBy(() -> service.confirm(person("PLATFORM_ADMIN"), challenge.challengeId(), "123456")).hasMessageContaining("expired");

        var people = service.confirm(admin, challenge.challengeId(), "123456");
        UUID agent = jdbc.queryForObject("SELECT id FROM auth_identity WHERE phone_number = ? AND email = ? AND email_verified AND display_name = 'Asha Rao'",
            UUID.class, phone, email);
        assertThat(roles(agent)).containsExactly("CUSTOMER", "FSSAI_ADMIN");
        assertThat(people).anySatisfy(p -> {
            assertThat(p.identityId()).isEqualTo(agent);
            assertThat(p.roles()).containsExactly("FSSAI_ADMIN");
            assertThat(p.phone()).doesNotContain(phone.substring(3, 9));
        });
        assertThat(count("SELECT count(*) FROM auth_audit WHERE identity_id = ? AND action = 'DESK_ACCESS_GRANTED' AND actor_identity_id = ?", agent, admin.identityId())).isOne();
        assertThatThrownBy(() -> service.confirm(admin, challenge.challengeId(), "123456")).hasMessageContaining("expired");
    }

    @Test
    void internalRolesOpenTheAdminPortalAndRemovingTakesEverythingAway() {
        CurrentUser admin = person("PLATFORM_ADMIN");
        CurrentUser staff = person("CUSTOMER");
        String email = "staff-" + UUID.randomUUID() + "@example.com";
        var grant = service.startGrant(admin, new DeskAccessService.GrantRequest("Deepa Joshi", email, staff.phoneNumber(), Set.of("SUPPORT_ADMIN", "FSSAI_ADMIN")));
        service.confirm(admin, grant.challengeId(), "123456");
        assertThat(roles(staff.identityId())).containsExactly("ADMIN", "CUSTOMER", "FSSAI_ADMIN", "SUPPORT_ADMIN");
        long version = jdbc.queryForObject("SELECT token_version FROM auth_identity WHERE id = ?", Long.class, staff.identityId());
        assertThat(version).isGreaterThan(1);

        assertThatThrownBy(() -> service.startRemove(admin, admin.identityId())).hasMessageContaining("own access");
        var removal = service.startRemove(admin, staff.identityId());
        assertThat(roles(staff.identityId())).contains("SUPPORT_ADMIN");
        service.confirm(admin, removal.challengeId(), "123456");
        assertThat(roles(staff.identityId())).containsExactly("CUSTOMER");
        assertThat(jdbc.queryForObject("SELECT token_version FROM auth_identity WHERE id = ?", Long.class, staff.identityId())).isGreaterThan(version);
    }

    @Test
    void onlyACurrentPlatformAdministratorCanChangeAccessAndEmailsStayOnePerAccount() {
        CurrentUser support = person("SUPPORT_ADMIN");
        var request = new DeskAccessService.GrantRequest("Some One", "one-" + UUID.randomUUID() + "@example.com", phone(), Set.of("FSSAI_ADMIN"));
        assertThatThrownBy(() -> service.startGrant(support, request)).hasMessageContaining("platform administrator");
        assertThatThrownBy(() -> service.people(support)).hasMessageContaining("platform administrator");
        CurrentUser admin = person("PLATFORM_ADMIN");
        CurrentUser stale = new CurrentUser(admin.identityId(), admin.firebaseUid(), admin.phoneNumber(), admin.roles(), admin.tokenVersion() + 1);
        assertThatThrownBy(() -> service.startGrant(stale, request)).hasMessageContaining("platform administrator");

        CurrentUser holder = person("CUSTOMER");
        jdbc.update("UPDATE auth_identity SET email = 'held@example.com', email_verified = true WHERE id = ?", holder.identityId());
        assertThatThrownBy(() -> service.startGrant(admin, new DeskAccessService.GrantRequest("Some One", "HELD@example.com", phone(), Set.of("FSSAI_ADMIN"))))
            .hasMessageContaining("another Craves account");
        assertThatThrownBy(() -> service.startGrant(admin, new DeskAccessService.GrantRequest("Some One", "other@example.com", holder.phoneNumber(), Set.of("FSSAI_ADMIN"))))
            .hasMessageContaining("different email");
        assertThatThrownBy(() -> service.startGrant(admin, new DeskAccessService.GrantRequest("Some One", "x@example.com", phone(), Set.of("CHEF"))))
            .hasMessageContaining("at least one role");
        verify(otp, never()).send(anyString(), anyBoolean());
    }

    @Test
    void aDeskPasswordIsSetOnlyWithTheAccountsOwnCode() throws Exception {
        CurrentUser agent = person("FSSAI_ADMIN");
        String email = "desk-" + UUID.randomUUID() + "@example.com";
        jdbc.update("UPDATE auth_identity SET email = ?, email_verified = true WHERE id = ?", email, agent.identityId());

        // An address with no desk access gets the same answer and no SMS; its challenge opens nothing.
        var nobody = service.startPassword("nobody-" + UUID.randomUUID() + "@example.com");
        assertThat(nobody.sentTo()).isNull();
        verify(otp, never()).send(anyString(), anyBoolean());
        assertThatThrownBy(() -> service.finishPassword(nobody.challengeId(), "123456", "a-good-password-1")).hasMessageContaining("expired");

        var challenge = service.startPassword(" " + email.toUpperCase() + " ");
        assertThat(challenge.sentTo()).isNull();
        verify(otp).send(agent.phoneNumber(), false);
        assertThatThrownBy(() -> service.finishPassword(challenge.challengeId(), "123456", "password")).hasMessageContaining("harder to guess");
        verify(firebase, never()).updateUser(any());

        service.finishPassword(challenge.challengeId(), "123456", "a-good-password-1");
        verify(otp).verify(agent.phoneNumber(), "123456");
        verify(firebase).updateUser(any());
        verify(firebase).revokeRefreshTokens(agent.firebaseUid());
        assertThat(count("SELECT count(*) FROM auth_audit WHERE identity_id = ? AND action = 'DESK_PASSWORD_SET'", agent.identityId())).isOne();
        assertThatThrownBy(() -> service.finishPassword(challenge.challengeId(), "123456", "a-good-password-2")).hasMessageContaining("expired");

        // Five wrong codes close a challenge; the sixth try is refused before the provider is asked.
        var guessed = service.startPassword(email);
        doThrow(AuthException.badRequest("OTP_INVALID", "wrong")).when(otp).verify(agent.phoneNumber(), "000000");
        for (int i = 0; i < DeskAccessService.MAX_ATTEMPTS; i++) {
            assertThatThrownBy(() -> service.finishPassword(guessed.challengeId(), "000000", "a-good-password-3")).hasMessageContaining("wrong");
        }
        assertThatThrownBy(() -> service.finishPassword(guessed.challengeId(), "123456", "a-good-password-3")).hasMessageContaining("expired");

        // A phone is sent at most PASSWORD_CODES_PER_HOUR codes an hour.
        reset(otp);
        for (int i = 0; i < DeskAccessService.PASSWORD_CODES_PER_HOUR + 2; i++) service.startPassword(email);
        verify(otp, org.mockito.Mockito.times(DeskAccessService.PASSWORD_CODES_PER_HOUR - 2)).send(agent.phoneNumber(), false);
    }

    private static FirebaseAuthException firebaseError(AuthErrorCode code) {
        FirebaseAuthException error = mock(FirebaseAuthException.class);
        when(error.getAuthErrorCode()).thenReturn(code);
        return error;
    }

    private static String phone() {
        return "+919" + String.format("%09d", Math.floorMod(UUID.randomUUID().getMostSignificantBits(), 1_000_000_000L));
    }

    private static CurrentUser person(String... roles) {
        UUID id = UUID.randomUUID();
        String phone = phone();
        jdbc.update("INSERT INTO auth_identity(id, firebase_uid, phone_number, status) VALUES (?, ?, ?, 'ACTIVE')", id, "uid-" + id, phone);
        for (String role : roles) jdbc.update("INSERT INTO auth_identity_role(identity_id, role_code) VALUES (?, ?)", id, role);
        return new CurrentUser(id, "uid-" + id, phone, List.of(roles), 1);
    }

    private static List<String> roles(UUID identity) {
        return jdbc.queryForList("SELECT role_code FROM auth_identity_role WHERE identity_id = ? ORDER BY role_code", String.class, identity);
    }

    private static long count(String sql, Object... arguments) {
        return jdbc.queryForObject(sql, Long.class, arguments);
    }
}
