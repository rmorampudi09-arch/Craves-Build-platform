package in.craves.auth.password;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.google.firebase.auth.AuthErrorCode;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseAuthException;
import com.google.firebase.auth.UserInfo;
import com.google.firebase.auth.UserRecord;
import in.craves.auth.exception.AuthException;
import in.craves.auth.repository.AuthAuditRepository;
import in.craves.auth.security.CurrentUser;
import java.sql.ResultSet;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;

class LoginPasswordServiceTest {
    private static final String UID = "synthetic-uid";
    private static final String EMAIL = "asha@example.test";

    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    private final FirebaseAuth firebase = mock(FirebaseAuth.class);
    private final AuthAuditRepository audits = mock(AuthAuditRepository.class);
    private final LoginPasswordService service = new LoginPasswordService(jdbc, firebase, audits);
    private final UUID id = UUID.randomUUID();
    private final CurrentUser user = new CurrentUser(id, UID, "+10000000000", List.of("CUSTOMER"), 3);
    private final UserRecord record = mock(UserRecord.class);
    /** auth_identity.last_login_at: the last OTP or password sign-in. */
    private Instant signedInAt = Instant.now();

    @BeforeEach
    void setup() throws Exception {
        identity(EMAIL, true, "ACTIVE", 3);
        when(firebase.getUser(UID)).thenReturn(record);
        providers("phone");
    }

    @Test
    void setsTheVerifiedEmailAndPasswordOnALoginThatHasNone() throws Exception {
        LoginPasswordService.State state = service.set(user, "homefood24");

        assertTrue(state.passwordSet());
        assertEquals(EMAIL, state.email());
        verify(firebase).updateUser(any());
        verify(audits).save(any());
    }

    @Test
    void refusesWithoutAVerifiedEmail() throws Exception {
        identity(EMAIL, false, "ACTIVE", 3);
        assertEquals("EMAIL_VERIFICATION_REQUIRED", refused("homefood24"));
        identity(null, true, "ACTIVE", 3);
        assertEquals("EMAIL_VERIFICATION_REQUIRED", refused("homefood24"));
        verify(firebase, never()).updateUser(any());
    }

    @Test
    void neverReplacesAPasswordThatIsAlreadySet() throws Exception {
        providers("phone", "password");
        assertTrue(service.state(user).passwordSet());
        assertEquals("PASSWORD_ALREADY_SET", refused("homefood24"));
        verify(firebase, never()).updateUser(any());
        verifyNoInteractions(audits);
    }

    @Test
    void saysThePasswordIsSharedWhenTheOtherAccountOnTheEmailHasIt() throws Exception {
        UserRecord holder = mock(UserRecord.class);
        UserInfo password = mock(UserInfo.class);
        when(password.getProviderId()).thenReturn("password");
        when(holder.getUid()).thenReturn("other-uid");
        when(holder.getProviderData()).thenReturn(new UserInfo[] {password});
        when(firebase.getUserByEmail(EMAIL)).thenReturn(holder);
        when(jdbc.queryForObject(anyString(), eq(Integer.class), eq("other-uid"), eq(EMAIL))).thenReturn(1);

        LoginPasswordService.State state = service.state(user);
        assertFalse(state.passwordSet());
        assertTrue(state.sharedPassword());

        // The holder is not an account on this email (a stray login): "Set a password" stays on offer.
        when(jdbc.queryForObject(anyString(), eq(Integer.class), eq("other-uid"), eq(EMAIL))).thenReturn(0);
        assertFalse(service.state(user).sharedPassword());
    }

    @Test
    void offersSetAPasswordWhenNoLoginHasTheEmail() throws Exception {
        when(firebase.getUserByEmail(EMAIL)).thenThrow(mock(FirebaseAuthException.class));
        LoginPasswordService.State state = service.state(user);
        assertFalse(state.passwordSet());
        assertFalse(state.sharedPassword());
    }

    @Test
    void refusesAPasswordThatIsTooShortOrTooLongBeforeAnyLookup() {
        assertEquals("PASSWORD_INVALID", refused("1234567"));
        assertEquals("PASSWORD_INVALID", refused("x".repeat(129)));
        assertEquals("PASSWORD_INVALID", refused(null));
        verifyNoInteractions(firebase, jdbc);
    }

    @Test
    void aSessionWithoutARecentSignInCannotAddAPassword() throws Exception {
        signedInAt = Instant.now().minus(LoginPasswordService.RECENT_SIGN_IN).minusSeconds(5);
        assertEquals("RECENT_SIGN_IN_REQUIRED", refused("homefood24"));
        signedInAt = null;
        assertEquals("RECENT_SIGN_IN_REQUIRED", refused("homefood24"));
        verify(firebase, never()).updateUser(any());
        verifyNoInteractions(audits);
    }

    @Test
    void refusesAPasswordThatIsEasyToGuess() throws Exception {
        assertEquals("PASSWORD_WEAK", refused("        "));
        assertEquals("PASSWORD_WEAK", refused("Password123"));
        assertEquals("PASSWORD_WEAK", refused("aaaaaaaaaa"));
        assertEquals("PASSWORD_WEAK", refused("0000000000"));
        assertEquals("PASSWORD_WEAK", refused("ASHA@example.test"));
        verify(firebase, never()).updateUser(any());
    }

    @Test
    void aFollowThatFailsOnceIsTriedAgainButNotWhenAnotherLoginHoldsTheAddress() throws Exception {
        providers("phone", "password");
        when(record.getEmail()).thenReturn("old@example.test");
        when(firebase.updateUser(any())).thenThrow(mock(FirebaseAuthException.class)).thenReturn(record);
        service.followVerifiedEmail(id);
        verify(firebase, times(2)).updateUser(any());

        FirebaseAuthException taken = mock(FirebaseAuthException.class);
        when(taken.getAuthErrorCode()).thenReturn(AuthErrorCode.EMAIL_ALREADY_EXISTS);
        when(firebase.updateUser(any())).thenThrow(taken);
        assertDoesNotThrow(() -> service.followVerifiedEmail(id));
        verify(firebase, times(3)).updateUser(any());
    }

    @Test
    void aLoginSomebodyMadeDirectlyOnTheAddressIsRemovedButNeverOneWithAPhoneOrAnAccount() throws Exception {
        FirebaseAuthException taken = mock(FirebaseAuthException.class);
        when(taken.getAuthErrorCode()).thenReturn(AuthErrorCode.EMAIL_ALREADY_EXISTS);
        UserRecord holder = mock(UserRecord.class);
        when(holder.getUid()).thenReturn("stray-uid");
        when(firebase.getUserByEmail(EMAIL)).thenReturn(holder);

        // No phone number and no Craves account: it could never sign in to Craves, so it goes and the password is set.
        when(jdbc.queryForObject(anyString(), eq(Integer.class), eq("stray-uid"))).thenReturn(0);
        when(firebase.updateUser(any())).thenThrow(taken).thenReturn(record);
        assertTrue(service.set(user, "homefood24").passwordSet());
        verify(firebase).deleteUser("stray-uid");

        // It has a Craves account, or a phone number: left alone, and the person is told the email is in use.
        when(firebase.updateUser(any())).thenThrow(taken);
        when(jdbc.queryForObject(anyString(), eq(Integer.class), eq("stray-uid"))).thenReturn(1);
        assertEquals("EMAIL_IN_USE", refused("homefood24"));
        when(jdbc.queryForObject(anyString(), eq(Integer.class), eq("stray-uid"))).thenReturn(0);
        when(holder.getPhoneNumber()).thenReturn("+919812345678");
        assertEquals("EMAIL_IN_USE", refused("homefood24"));
        verify(firebase, times(1)).deleteUser(anyString());
    }

    @Test
    void tellsThePersonWhenAPasswordIsAdded() throws Exception {
        AccountChangeNotices notices = mock(AccountChangeNotices.class);
        org.springframework.test.util.ReflectionTestUtils.setField(service, "notices", notices);
        service.set(user, "homefood24");
        verify(notices).tell(eq(id), eq(List.of("CUSTOMER")), eq("PASSWORD_ADDED"), anyString(), anyString(), isNull());
    }

    @Test
    void saysSoWhenAnotherLoginAlreadyHasTheEmail() throws Exception {
        FirebaseAuthException taken = mock(FirebaseAuthException.class);
        when(taken.getAuthErrorCode()).thenReturn(AuthErrorCode.EMAIL_ALREADY_EXISTS);
        when(firebase.updateUser(any())).thenThrow(taken);
        assertEquals("EMAIL_IN_USE", refused("homefood24"));
        verifyNoInteractions(audits);
    }

    @Test
    void refusesAStaleOrInactiveSession() throws Exception {
        identity(EMAIL, true, "ACTIVE", 4);
        assertEquals("AUTHENTICATION_REQUIRED", refused("homefood24"));
        identity(EMAIL, true, "SUSPENDED", 3);
        assertEquals("IDENTITY_NOT_ACTIVE", refused("homefood24"));
        verify(firebase, never()).updateUser(any());
    }

    @Test
    void aLoginWithAPasswordFollowsANewVerifiedEmail() throws Exception {
        providers("phone", "password");
        when(record.getEmail()).thenReturn("old@example.test");
        service.followVerifiedEmail(id);
        verify(firebase).updateUser(any());
    }

    @Test
    void aLoginWithoutAPasswordOrAlreadyOnTheEmailIsLeftAlone() throws Exception {
        service.followVerifiedEmail(id);
        providers("phone", "password");
        when(record.getEmail()).thenReturn("Asha@Example.test");
        service.followVerifiedEmail(id);
        verify(firebase, never()).updateUser(any());
    }

    @Test
    void aFailedFollowNeverFailsTheVerification() throws Exception {
        providers("phone", "password");
        when(record.getEmail()).thenReturn("old@example.test");
        when(firebase.updateUser(any())).thenThrow(mock(FirebaseAuthException.class));
        assertDoesNotThrow(() -> service.followVerifiedEmail(id));
        assertFalse(service.state(user).email().isEmpty());
    }

    private String refused(String password) {
        return assertThrows(AuthException.class, () -> service.set(user, password)).getCode();
    }

    private void providers(String... ids) {
        UserInfo[] providers = new UserInfo[ids.length];
        for (int i = 0; i < ids.length; i++) {
            providers[i] = mock(UserInfo.class);
            when(providers[i].getProviderId()).thenReturn(ids[i]);
        }
        when(record.getProviderData()).thenReturn(providers);
    }

    /** The identity row both queries read: firebase_uid, email, email_verified, status, token_version. */
    @SuppressWarnings("unchecked")
    private void identity(String email, boolean verified, String status, long tokenVersion) throws Exception {
        when(jdbc.query(anyString(), any(RowMapper.class), eq(id))).thenAnswer(call -> {
            ResultSet rs = mock(ResultSet.class);
            when(rs.getString(1)).thenReturn(UID);
            when(rs.getString(2)).thenReturn(email);
            when(rs.getBoolean(3)).thenReturn(verified);
            when(rs.getString(4)).thenReturn(status);
            when(rs.getLong(5)).thenReturn(tokenVersion);
            when(rs.getTimestamp(6)).thenReturn(signedInAt == null ? null : Timestamp.from(signedInAt));
            return List.of(((RowMapper<Object>) call.getArgument(1)).mapRow(rs, 0));
        });
    }
}
