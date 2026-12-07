package in.craves.auth.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import in.craves.auth.config.JwtProperties;
import in.craves.auth.deletion.AccountDeletionService;
import in.craves.auth.domain.RefreshSession;
import in.craves.auth.exception.AuthException;
import in.craves.auth.repository.AuthAuditRepository;
import in.craves.auth.repository.AuthIdentityRepository;
import in.craves.auth.repository.AuthIdentityRoleRepository;
import in.craves.auth.repository.AuthRoleRepository;
import in.craves.auth.repository.LoginAttemptRepository;
import in.craves.auth.repository.RefreshSessionRepository;
import in.craves.auth.security.CravesJwtService;
import in.craves.auth.security.RefreshTokenGenerator;
import in.craves.auth.security.TokenHasher;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;

/** A refresh token works once: one that was already exchanged and comes back later ends every session of the person. */
class RefreshReuseTest {
    private final AuthIdentityRepository identities = mock(AuthIdentityRepository.class);
    private final RefreshSessionRepository refreshes = mock(RefreshSessionRepository.class);
    private final AuthAuditRepository audits = mock(AuthAuditRepository.class);
    private final TokenHasher hash = new TokenHasher();
    private final UUID id = UUID.randomUUID();
    private final AuthService service = new AuthService(null, new JwtProperties(), identities, mock(AuthRoleRepository.class),
        mock(AuthIdentityRoleRepository.class), refreshes, mock(LoginAttemptRepository.class), audits, mock(CravesJwtService.class),
        mock(RefreshTokenGenerator.class), hash, mock(AdminSessionService.class), mock(AccountDeletionService.class));

    @Test
    void aUsedTokenPresentedAgainLaterEndsEverySessionAndOldAccessTokens() {
        used("synthetic-used", "ROTATED", Instant.now().minusSeconds(120));
        when(refreshes.revokeAllLive(id, "REFRESH_REUSE")).thenReturn(2);

        assertEquals("REFRESH_TOKEN_REVOKED", refused("synthetic-used"));
        verify(refreshes).revokeAllLive(id, "REFRESH_REUSE");
        verify(identities).incrementTokenVersion(id);
        verify(audits).save(any());
    }

    @Test
    void aRetryRightAfterTheExchangeOrALoggedOutTokenEndsNothingElse() {
        used("synthetic-retry", "ROTATED", Instant.now().minusSeconds(5));
        assertEquals("REFRESH_TOKEN_REVOKED", refused("synthetic-retry"));
        used("synthetic-logout", "USER_LOGOUT", Instant.now().minusSeconds(3600));
        assertEquals("REFRESH_TOKEN_REVOKED", refused("synthetic-logout"));

        verify(refreshes, never()).revokeAllLive(any(), anyString());
        verify(identities, never()).incrementTokenVersion(any());
    }

    @Test
    void recordsTheAddressTheEdgeSetNotOneTheCallerWrote() {
        org.springframework.test.util.ReflectionTestUtils.setField(service, "edgeIpHeader", "X-Azure-SocketIP");
        used("synthetic-edge", "ROTATED", Instant.now().minusSeconds(120));
        when(refreshes.revokeAllLive(id, "REFRESH_REUSE")).thenReturn(1);
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.addHeader("X-Forwarded-For", "203.0.113.9");
        request.addHeader("X-Azure-SocketIP", "198.51.100.7");

        assertThrows(AuthException.class, () -> service.refresh("synthetic-edge", null, request));
        var saved = org.mockito.ArgumentCaptor.forClass(in.craves.auth.domain.AuthAudit.class);
        verify(audits).save(saved.capture());
        assertEquals("198.51.100.7", org.springframework.test.util.ReflectionTestUtils.getField(saved.getValue(), "ipAddress"));
    }

    private void used(String token, String reason, Instant at) {
        RefreshSession session = new RefreshSession(id, hash.sha256Base64Url(token), "mobile", null, Instant.now().plusSeconds(86400));
        session.setRevokedAt(at);
        session.setRevokeReason(reason);
        when(refreshes.findByRefreshTokenHash(session.getRefreshTokenHash())).thenReturn(Optional.of(session));
    }

    private String refused(String token) {
        return assertThrows(AuthException.class, () -> service.refresh(token, null, new MockHttpServletRequest())).getCode();
    }
}
