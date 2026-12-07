package in.craves.auth.password;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseAuthException;
import com.google.firebase.auth.FirebaseToken;
import in.craves.auth.exception.AuthException;
import in.craves.auth.repository.AuthAuditRepository;
import java.sql.ResultSet;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;

class EmailAccountsServiceTest {
    private static final String EMAIL = "asha@example.test";
    private static final Instant NOW = Instant.parse("2026-12-07T08:00:00Z");

    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    private final FirebaseAuth firebase = mock(FirebaseAuth.class);
    private final AuthAuditRepository audits = mock(AuthAuditRepository.class);
    private final EmailAccountsService service = new EmailAccountsService(jdbc, firebase, audits, Clock.fixed(NOW, ZoneOffset.UTC));
    private final FirebaseToken token = mock(FirebaseToken.class);
    private final UUID first = UUID.randomUUID();
    private final UUID second = UUID.randomUUID();

    @BeforeEach
    void setup() throws Exception {
        when(jdbc.queryForObject(contains("auth_phone_otp_limits"), eq(Integer.class), any(), any())).thenReturn(1);
        when(firebase.verifyIdToken("id-token", true)).thenReturn(token);
        when(token.getUid()).thenReturn("uid-first");
        when(token.getEmail()).thenReturn("Asha@Example.test");
        when(token.isEmailVerified()).thenReturn(true);
        claims("password", NOW.minusSeconds(60));
        owner(account(first, "uid-first", "+919876543210", EMAIL, true, "ACTIVE"));
        sameEmail(account(first, "uid-first", "+919876543210", EMAIL, true, "ACTIVE"),
            account(second, "uid-second", "+919812378901", EMAIL, true, "ACTIVE"));
        when(jdbc.queryForList(anyString(), eq(String.class), eq(first))).thenReturn(List.of("CUSTOMER", "CHEF"));
        when(jdbc.queryForList(anyString(), eq(String.class), eq(second))).thenReturn(List.of("CUSTOMER"));
    }

    @Test
    void listsTheCallersOwnAccountOnlyEvenWhenAnotherAccountHoldsTheSameEmail() {
        List<EmailAccountsService.Account> accounts = service.list("id-token");

        assertEquals(List.of(new EmailAccountsService.Account(first, "+91 ••••• 43210", List.of("CUSTOMER", "CHEF"), true)), accounts);
    }

    @Test
    void opensTheCallersOwnAccount() throws Exception {
        when(firebase.createCustomToken("uid-first")).thenReturn("custom-token");

        assertEquals("custom-token", service.choose("id-token", first));
    }

    @Test
    void neverOpensAnotherAccountEvenOneThatHoldsTheSameVerifiedEmail() throws Exception {
        assertEquals("EMAIL_SIGN_IN_REQUIRED", assertThrows(AuthException.class, () -> service.choose("id-token", second)).getCode());
        assertEquals("EMAIL_SIGN_IN_REQUIRED", assertThrows(AuthException.class, () -> service.choose("id-token", UUID.randomUUID())).getCode());
        verify(firebase, never()).createCustomToken(anyString());
    }

    @Test
    void refusesEveryCallerOnceTheHourlyLimitIsSpentWithoutAskingFirebase() throws Exception {
        when(jdbc.queryForObject(contains("auth_phone_otp_limits"), eq(Integer.class), any(), any())).thenReturn(EmailAccountsService.HOURLY_LIMIT + 1);
        assertEquals("EMAIL_ACCOUNTS_RATE_LIMIT", assertThrows(AuthException.class, () -> service.list("id-token")).getCode());
        verifyNoInteractions(firebase);
    }

    @Test
    void aSignInThatProvesNoEmailListsNothingAndOpensNothing() throws Exception {
        claims("phone", NOW.minusSeconds(60));
        assertTrue(service.list("id-token").isEmpty());
        claims("password", NOW.minusSeconds(60));
        when(token.isEmailVerified()).thenReturn(false);
        assertTrue(service.list("id-token").isEmpty());
        assertThrows(AuthException.class, () -> service.choose("id-token", second));
        verify(firebase, never()).createCustomToken(anyString());
    }

    @Test
    void anOldSignInMustBeDoneAgain() {
        claims("password", NOW.minus(EmailAccountsService.FRESH).minusSeconds(1));
        assertTrue(service.list("id-token").isEmpty());
        assertThrows(AuthException.class, () -> service.choose("id-token", second));
    }

    @Test
    void aLoginWhoseOwnAccountDoesNotHoldTheEmailReachesNothing() throws Exception {
        // A Firebase user somebody made with this address, or an account whose Craves email is another one.
        owner();
        assertTrue(service.list("id-token").isEmpty());
        owner(account(first, "uid-first", "+919876543210", "other@example.test", true, "ACTIVE"));
        assertTrue(service.list("id-token").isEmpty());
        owner(account(first, "uid-first", "+919876543210", EMAIL, false, "ACTIVE"));
        assertTrue(service.list("id-token").isEmpty());
        owner(account(first, "uid-first", "+919876543210", EMAIL, true, "SUSPENDED"));
        assertThrows(AuthException.class, () -> service.choose("id-token", second));
        verify(firebase, never()).createCustomToken(anyString());
    }

    @Test
    void aBadOrMissingTokenIsRefusedBeforeAnyAccountLookup() throws Exception {
        when(firebase.verifyIdToken("forged", true)).thenThrow(mock(FirebaseAuthException.class));
        assertThrows(AuthException.class, () -> service.list("forged"));
        assertThrows(AuthException.class, () -> service.list(" "));
        verify(jdbc, never()).queryForList(anyString(), eq(String.class), any(UUID.class));
    }

    @Test
    void masksAPhoneToItsLastFiveDigits() {
        assertEquals("+91 ••••• 43210", EmailAccountsService.maskPhone("+919876543210"));
        assertEquals("••••• 43210", EmailAccountsService.maskPhone("9876543210"));
        assertEquals("•••••", EmailAccountsService.maskPhone(null));
    }

    private void claims(String provider, Instant signedInAt) {
        when(token.getClaims()).thenReturn(Map.of("firebase", Map.of("sign_in_provider", provider), "auth_time", signedInAt.getEpochSecond()));
    }

    private Object[] account(UUID id, String uid, String phone, String email, boolean verified, String status) {
        return new Object[] {id, uid, phone, email, verified, status};
    }

    private void owner(Object[]... rows) {
        when(jdbc.query(contains("firebase_uid = ?"), any(RowMapper.class), eq("uid-first"))).thenAnswer(call -> mapped(call.getArgument(1), rows));
    }

    private void sameEmail(Object[]... rows) {
        when(jdbc.query(contains("lower(email) = lower(?)"), any(RowMapper.class), eq(EMAIL))).thenAnswer(call -> mapped(call.getArgument(1), rows));
    }

    private static List<Object> mapped(RowMapper<Object> mapper, Object[][] rows) throws Exception {
        List<Object> out = new ArrayList<>();
        for (Object[] row : rows) {
            ResultSet rs = mock(ResultSet.class);
            when(rs.getObject("id", UUID.class)).thenReturn((UUID) row[0]);
            when(rs.getString("firebase_uid")).thenReturn((String) row[1]);
            when(rs.getString("phone_number")).thenReturn((String) row[2]);
            when(rs.getString("email")).thenReturn((String) row[3]);
            when(rs.getBoolean("email_verified")).thenReturn((Boolean) row[4]);
            when(rs.getString("status")).thenReturn((String) row[5]);
            out.add(mapper.mapRow(rs, 0));
        }
        return out;
    }
}
