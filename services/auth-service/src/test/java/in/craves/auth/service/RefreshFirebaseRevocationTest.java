package in.craves.auth.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.google.firebase.ErrorCode;
import com.google.firebase.FirebaseApp;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseAuthException;
import com.google.firebase.auth.UserRecord;
import in.craves.auth.config.JwtProperties;
import in.craves.auth.deletion.AccountDeletionService;
import in.craves.auth.domain.AuthIdentity;
import in.craves.auth.domain.RefreshSession;
import in.craves.auth.exception.AuthException;
import in.craves.auth.repository.*;
import in.craves.auth.security.*;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.util.ReflectionTestUtils;

/** CRAVES_AUTH_REFRESH_FIREBASE_REVOCATION_CHECK_ENABLED: a refresh session older than the Firebase user's last revocation is refused. */
class RefreshFirebaseRevocationTest {
    static final Instant VALID_AFTER = Instant.parse("2026-11-20T10:00:00Z");
    final FirebaseApp app = mock(FirebaseApp.class);
    final FirebaseAuth firebase = mock(FirebaseAuth.class);
    final RefreshSessionRepository refreshes = mock(RefreshSessionRepository.class);
    final AdminSessionService admin = mock(AdminSessionService.class);
    final TokenHasher hash = new TokenHasher();
    RefreshSession old;

    AuthService service(boolean enabled, Instant sessionCreatedAt) {
        var identities = mock(AuthIdentityRepository.class);
        var roles = mock(AuthIdentityRoleRepository.class);
        var jwt = mock(CravesJwtService.class);
        var generator = mock(RefreshTokenGenerator.class);
        var identity = new AuthIdentity("synthetic-uid", "+10000000000");
        UUID id = UUID.randomUUID(); ReflectionTestUtils.setField(identity, "id", id);
        identity.setStatus("ACTIVE");
        old = new RefreshSession(id, hash.sha256Base64Url("synthetic-old"), "mobile", null, Instant.now().plusSeconds(86400));
        ReflectionTestUtils.setField(old, "createdAt", sessionCreatedAt);
        when(refreshes.findByRefreshTokenHash(old.getRefreshTokenHash())).thenReturn(Optional.of(old));
        when(refreshes.save(any())).thenAnswer(i -> i.getArgument(0));
        when(identities.findById(id)).thenReturn(Optional.of(identity));
        when(roles.findRoleCodesByIdentityId(id)).thenReturn(List.of("CUSTOMER"));
        when(generator.generate()).thenReturn("synthetic-replacement");
        when(jwt.issueAccessToken(identity, List.of("CUSTOMER"), (String) null)).thenReturn("synthetic-access");
        var service = new AuthService(app, new JwtProperties(), identities, mock(AuthRoleRepository.class), roles,
            refreshes, mock(LoginAttemptRepository.class), mock(AuthAuditRepository.class), jwt, generator, hash, admin, mock(AccountDeletionService.class));
        ReflectionTestUtils.setField(service, "refreshFirebaseRevocationCheckEnabled", enabled);
        return service;
    }

    void firebaseAnswers() throws Exception {
        var user = mock(UserRecord.class);
        when(user.getTokensValidAfterTimestamp()).thenReturn(VALID_AFTER.toEpochMilli());
        when(firebase.getUser("synthetic-uid")).thenReturn(user);
    }

    String refresh(AuthService service) {
        try (var firebaseAuth = mockStatic(FirebaseAuth.class)) {
            firebaseAuth.when(() -> FirebaseAuth.getInstance(app)).thenReturn(firebase);
            var response = service.refresh("synthetic-old", null, new MockHttpServletRequest());
            return response == null ? null : response.refreshToken();
        }
    }

    @Test void sessionOlderThanFirebaseRevocationIsRefusedAndRevoked() throws Exception {
        var service = service(true, VALID_AFTER.minusSeconds(1));
        firebaseAnswers();
        var refused = assertThrows(AuthException.class, () -> refresh(service));
        assertEquals("REFRESH_TOKEN_EXPIRED", refused.getCode());
        assertEquals(401, refused.getStatus().value());
        assertEquals("FIREBASE_REVOKED", old.getRevokeReason());
        assertTrue(old.isRevoked());
        verify(refreshes, times(1)).save(any()); // only the revoked session: no replacement was issued
    }

    @Test void sessionCreatedAfterFirebaseRevocationRefreshes() throws Exception {
        var service = service(true, VALID_AFTER);
        firebaseAnswers();
        assertEquals("synthetic-replacement", refresh(service));
        assertEquals("ROTATED", old.getRevokeReason());
    }

    @Test void firebaseFailureStillRefreshes() throws Exception {
        var service = service(true, VALID_AFTER.minusSeconds(1));
        when(firebase.getUser("synthetic-uid")).thenThrow(new FirebaseAuthException(ErrorCode.UNAVAILABLE, "synthetic outage", null, null, null));
        assertEquals("synthetic-replacement", refresh(service));
        assertEquals("ROTATED", old.getRevokeReason());
    }

    @Test void switchOffNeverAsksFirebase() {
        var service = service(false, VALID_AFTER.minusSeconds(1));
        assertEquals("synthetic-replacement", refresh(service));
        verifyNoInteractions(firebase);
    }

    @Test void adminSessionRefreshIsUntouched() {
        var service = service(true, VALID_AFTER.minusSeconds(1));
        when(admin.handles(old.getRefreshTokenHash())).thenReturn(true);
        refresh(service);
        verify(admin).refresh("synthetic-old", null);
        verifyNoInteractions(firebase);
    }
}
