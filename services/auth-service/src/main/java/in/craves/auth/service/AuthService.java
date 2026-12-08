package in.craves.auth.service;

import com.google.firebase.FirebaseApp;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseAuthException;
import com.google.firebase.auth.FirebaseToken;
import in.craves.auth.api.AuthTokenResponse;
import in.craves.auth.api.FirebaseExchangeRequest;
import in.craves.auth.api.IdentityResponse;
import in.craves.auth.api.IdentityResponse.PendingDeletion;
import in.craves.auth.api.InternalIdentityEmailResponse;
import in.craves.auth.deletion.AccountDeletionService;
import in.craves.auth.domain.AuthAudit;
import in.craves.auth.domain.AuthIdentity;
import in.craves.auth.domain.AuthIdentityRole;
import in.craves.auth.domain.LoginAttempt;
import in.craves.auth.domain.RefreshSession;
import in.craves.auth.exception.AuthException;
import in.craves.auth.config.JwtProperties;
import in.craves.auth.repository.AuthAuditRepository;
import in.craves.auth.repository.AuthIdentityRepository;
import in.craves.auth.repository.AuthIdentityRoleRepository;
import in.craves.auth.repository.AuthRoleRepository;
import in.craves.auth.repository.LoginAttemptRepository;
import in.craves.auth.repository.RefreshSessionRepository;
import in.craves.auth.security.CravesJwtService;
import in.craves.auth.security.CurrentUser;
import in.craves.auth.security.RefreshTokenGenerator;
import in.craves.auth.security.TokenHasher;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

@Service
public class AuthService {
    private static final String ROLE_CUSTOMER = "CUSTOMER";
    private static final String ROLE_CHEF = "CHEF";
    private static final String ROLE_RIDER = "RIDER";
    private static final String STATUS_ACTIVE = "ACTIVE";
    /** A rotated refresh token shown again inside this time is a retry or two tabs; later it is a copy. */
    private static final java.time.Duration REUSE_GRACE = java.time.Duration.ofSeconds(60);
    /** Allowed difference between this server's clock and Firebase's. */
    private static final long FIREBASE_CLOCK_SLACK_MS = 5_000;
    private static final org.slf4j.Logger LOGGER = org.slf4j.LoggerFactory.getLogger(AuthService.class);

    private final FirebaseApp firebaseApp;
    private final JwtProperties jwtProperties;
    private final AuthIdentityRepository identityRepository;
    private final AuthRoleRepository roleRepository;
    private final AuthIdentityRoleRepository identityRoleRepository;
    private final RefreshSessionRepository refreshSessionRepository;
    private final LoginAttemptRepository loginAttemptRepository;
    private final AuthAuditRepository authAuditRepository;
    private final CravesJwtService jwtService;
    private final RefreshTokenGenerator refreshTokenGenerator;
    private final TokenHasher tokenHasher;
    private final AdminSessionService adminSessions;
    private final AccountDeletionService accountDeletions;
    @org.springframework.beans.factory.annotation.Autowired(required=false)
    private in.craves.auth.referrals.ReferralEnrollment referralEnrollment;
    @org.springframework.beans.factory.annotation.Autowired(required=false)
    private LoginFailureRecorder loginFailures;
    @org.springframework.beans.factory.annotation.Value("${CRAVES_CENTRAL_OTP_CLIENT_IP_HEADER:}")
    private String edgeIpHeader;

    public AuthService(
        FirebaseApp firebaseApp,
        JwtProperties jwtProperties,
        AuthIdentityRepository identityRepository,
        AuthRoleRepository roleRepository,
        AuthIdentityRoleRepository identityRoleRepository,
        RefreshSessionRepository refreshSessionRepository,
        LoginAttemptRepository loginAttemptRepository,
        AuthAuditRepository authAuditRepository,
        CravesJwtService jwtService,
        RefreshTokenGenerator refreshTokenGenerator,
        TokenHasher tokenHasher,
        AdminSessionService adminSessions,
        AccountDeletionService accountDeletions
    ) {
        this.firebaseApp = firebaseApp;
        this.jwtProperties = jwtProperties;
        this.identityRepository = identityRepository;
        this.roleRepository = roleRepository;
        this.identityRoleRepository = identityRoleRepository;
        this.refreshSessionRepository = refreshSessionRepository;
        this.loginAttemptRepository = loginAttemptRepository;
        this.authAuditRepository = authAuditRepository;
        this.jwtService = jwtService;
        this.refreshTokenGenerator = refreshTokenGenerator;
        this.tokenHasher = tokenHasher;
        this.adminSessions = adminSessions;
        this.accountDeletions = accountDeletions;
    }

    @Transactional
    public AuthTokenResponse exchangeFirebaseToken(FirebaseExchangeRequest request, HttpServletRequest httpRequest) {
        String ipAddress = clientIp(httpRequest);
        String userAgent = truncate(httpRequest.getHeader("User-Agent"), 512);
        try {
            FirebaseToken decodedToken = FirebaseAuth.getInstance(firebaseApp).verifyIdToken(request.firebaseIdToken(), true);
            String firebaseUid = decodedToken.getUid();
            String phoneNumber = firebasePhoneNumber(decodedToken);
            if (!StringUtils.hasText(phoneNumber)) {
                saveLoginAttempt(firebaseUid, null, false, "PHONE_NUMBER_MISSING", ipAddress, userAgent);
                throw AuthException.unauthorized("PHONE_NUMBER_MISSING", "Firebase token does not contain a verified phone number");
            }

            AuthIdentity identity = loadOrCreateIdentity(decodedToken, phoneNumber);
            boolean newIdentity = identity.getId() == null;
            identity.setLastLoginAt(Instant.now());
            identity = identityRepository.save(identity);
            ensureCustomerRole(identity.getId());
            if (newIdentity && request.referral() != null) {
                if (referralEnrollment == null) throw AuthException.conflict("REFERRAL_SIGNUP_UNAVAILABLE", "Referral signup is not enabled");
                identityRepository.flush();
                referralEnrollment.signup(identity, in.craves.auth.referrals.ReferralSignup.parse(request.referral()));
            }
            // Existing-account login never changes immutable creation-time referral ancestry.

            List<String> roles = identityRoleRepository.findRoleCodesByIdentityId(identity.getId());
            saveLoginAttempt(firebaseUid, phoneNumber, true, null, ipAddress, userAgent);
            saveAudit(identity.getId(), "FIREBASE_EXCHANGE", "Firebase phone token exchanged", ipAddress, userAgent);
            if (Boolean.TRUE.equals(request.adminSession()) && AdminSessionService.isAdmin(roles)) {
                identityRepository.flush();
                return adminSessions.create(identity, roles, decodedToken.getClaims().get("auth_time"));
            }
            return issueTokenPair(identity, roles, userAgent, ipAddress);
        } catch (FirebaseAuthException ex) {
            saveLoginAttempt(null, null, false, "FIREBASE_TOKEN_INVALID", ipAddress, userAgent);
            throw AuthException.unauthorized("FIREBASE_TOKEN_INVALID", "Firebase ID token is invalid or expired");
        }
    }

    @Transactional(noRollbackFor = AuthException.class)
    public AuthTokenResponse refresh(String refreshToken, UUID requestId, HttpServletRequest httpRequest) {
        String hash = tokenHasher.sha256Base64Url(refreshToken);
        if (adminSessions.handles(hash)) return adminSessions.refresh(refreshToken, requestId);
        RefreshSession session = refreshSessionRepository.findByRefreshTokenHash(hash)
            .orElseThrow(() -> AuthException.unauthorized("INVALID_REFRESH_TOKEN", "Refresh token is invalid"));

        Instant now = Instant.now();
        if (session.isRevoked()) {
            // Each refresh token works once. One that was already exchanged and comes back later is a copy, and whoever
            // used it first may be the thief: end every session of the person, so both must sign in again.
            if ("ROTATED".equals(session.getRevokeReason()) && session.getRevokedAt() != null
                && session.getRevokedAt().plus(REUSE_GRACE).isBefore(now)) {
                int ended = refreshSessionRepository.revokeAllLive(session.getIdentityId(), "REFRESH_REUSE");
                if (ended > 0) {
                    identityRepository.incrementTokenVersion(session.getIdentityId());
                    saveAudit(session.getIdentityId(), "REFRESH_REUSE_DETECTED", "Used refresh token presented again; " + ended + " sessions ended",
                        clientIp(httpRequest), truncate(httpRequest.getHeader("User-Agent"), 512));
                }
            }
            throw AuthException.unauthorized("REFRESH_TOKEN_REVOKED", "Refresh token has been revoked");
        }
        if (session.isExpired(now)) {
            session.setRevokedAt(now);
            session.setRevokeReason("EXPIRED");
            refreshSessionRepository.save(session);
            throw AuthException.unauthorized("REFRESH_TOKEN_EXPIRED", "Refresh token has expired");
        }

        AuthIdentity identity = identityRepository.findById(session.getIdentityId())
            .orElseThrow(() -> AuthException.unauthorized("IDENTITY_NOT_FOUND", "Identity was not found"));
        assertActive(identity);
        if (credentialsChangedSince(identity, session)) {
            session.setRevokedAt(now);
            session.setRevokeReason("CREDENTIAL_CHANGED");
            refreshSessionRepository.save(session);
            throw AuthException.unauthorized("REFRESH_TOKEN_REVOKED", "Refresh token has been revoked");
        }

        String ipAddress = clientIp(httpRequest);
        String userAgent = truncate(httpRequest.getHeader("User-Agent"), 512);
        String newRefreshToken = refreshTokenGenerator.generate();
        RefreshSession newSession = new RefreshSession(
            identity.getId(),
            tokenHasher.sha256Base64Url(newRefreshToken),
            userAgent,
            ipAddress,
            now.plus(jwtProperties.getRefreshTokenTtl())
        );
        newSession = refreshSessionRepository.save(newSession);

        session.setLastUsedAt(now);
        session.setRevokedAt(now);
        session.setRevokeReason("ROTATED");
        session.setReplacedBySessionId(newSession.getId());
        refreshSessionRepository.save(session);

        List<String> roles = identityRoleRepository.findRoleCodesByIdentityId(identity.getId());
        saveAudit(identity.getId(), "REFRESH_ROTATED", "Refresh token rotated", ipAddress, userAgent);
        return buildTokenResponse(identity, roles, newRefreshToken, newSession.getExpiresAt());
    }

    @Transactional
    public void logout(String refreshToken, HttpServletRequest httpRequest) {
        String hash = tokenHasher.sha256Base64Url(refreshToken);
        if (adminSessions.handles(hash)) { adminSessions.logout(hash); return; }
        Optional<RefreshSession> optionalSession = refreshSessionRepository.findByRefreshTokenHash(hash);
        if (optionalSession.isEmpty()) {
            return;
        }
        RefreshSession session = optionalSession.get();
        if (!session.isRevoked()) {
            session.setRevokedAt(Instant.now());
            session.setRevokeReason("USER_LOGOUT");
            refreshSessionRepository.save(session);
            saveAudit(session.getIdentityId(), "LOGOUT", "Refresh session revoked", clientIp(httpRequest), truncate(httpRequest.getHeader("User-Agent"), 512));
        }
    }

    @Transactional(readOnly = true)
    public IdentityResponse me(CurrentUser currentUser) {
        AuthIdentity identity = identityRepository.findById(currentUser.identityId())
            .orElseThrow(() -> AuthException.unauthorized("IDENTITY_NOT_FOUND", "Identity was not found"));
        assertActive(identity);
        List<String> roles = identityRoleRepository.findRoleCodesByIdentityId(identity.getId());
        return toIdentityResponse(identity, roles.stream().filter(currentUser.roles()::contains).toList(),
            accountDeletions.pending(identity.getId()).orElse(null));
    }

    @Transactional(readOnly = true)
    public in.craves.auth.api.InternalIdentityContactResponse internalIdentityContact(UUID identityId) {
        AuthIdentity identity = identityRepository.findById(identityId)
            .orElseThrow(() -> AuthException.badRequest("IDENTITY_NOT_FOUND", "Identity was not found"));
        return new in.craves.auth.api.InternalIdentityContactResponse(identity.getId(), identity.getPhoneNumber(), identity.getDisplayName());
    }

    @Transactional(readOnly = true)
    public InternalIdentityEmailResponse internalIdentityEmail(UUID identityId) {
        AuthIdentity identity = identityRepository.findById(identityId)
            .orElseThrow(() -> AuthException.badRequest("IDENTITY_NOT_FOUND", "Identity was not found"));
        return new InternalIdentityEmailResponse(
            identity.getId(),
            identity.getEmail(),
            identity.isEmailVerified(),
            identity.getStatus(),
            identity.getEmailRevision(),
            identity.getEmailVerifiedAt()
        );
    }

    @Transactional
    public IdentityResponse grantChefRole(UUID identityId, UUID sourceApplicationId) {
        AuthIdentity identity = identityRepository.findById(identityId)
            .orElseThrow(() -> AuthException.badRequest("IDENTITY_NOT_FOUND", "Identity was not found"));
        assertActive(identity);
        if (!identity.isEmailVerified() || !StringUtils.hasText(identity.getEmail())) {
            throw AuthException.conflict("EMAIL_VERIFICATION_REQUIRED", "Verify your email before completing chef onboarding");
        }
        ensureRole(identity.getId(), ROLE_CHEF);
        List<String> roles = identityRoleRepository.findRoleCodesByIdentityId(identity.getId());
        saveAudit(identity.getId(), "CHEF_ROLE_GRANTED", "Chef role granted from application " + sourceApplicationId, null, null);
        return toIdentityResponse(identity, roles, null);
    }

    /** Idempotent; the role reaches the JWT on the next sign-in or refresh. */
    @Transactional
    public IdentityResponse grantRiderRole(UUID identityId, UUID riderId) {
        AuthIdentity identity = identityRepository.findById(identityId)
            .orElseThrow(() -> AuthException.badRequest("IDENTITY_NOT_FOUND", "Identity was not found"));
        assertActive(identity);
        if (ensureRole(identity.getId(), ROLE_RIDER)) {
            saveAudit(identity.getId(), "RIDER_ROLE_GRANTED", "Rider role granted for rider " + riderId, null, null);
        }
        return toIdentityResponse(identity, identityRoleRepository.findRoleCodesByIdentityId(identity.getId()), null);
    }

    /**
     * Idempotent and allowed for any account status. Bumping token_version makes services that check
     * revocation reject access tokens still carrying RIDER; refresh sessions stay, so customer sign-in survives.
     */
    @Transactional
    public IdentityResponse revokeRiderRole(UUID identityId, UUID riderId) {
        AuthIdentity identity = identityRepository.findById(identityId)
            .orElseThrow(() -> AuthException.badRequest("IDENTITY_NOT_FOUND", "Identity was not found"));
        if (identityRoleRepository.deleteByIdentityIdAndRoleCode(identity.getId(), ROLE_RIDER) > 0) {
            identityRepository.incrementTokenVersion(identity.getId());
            saveAudit(identity.getId(), "RIDER_ROLE_REVOKED", "Rider role revoked for rider " + riderId, null, null);
        }
        return toIdentityResponse(identity, identityRoleRepository.findRoleCodesByIdentityId(identity.getId()), null);
    }

    private AuthIdentity loadOrCreateIdentity(FirebaseToken decodedToken, String phoneNumber) {
        String firebaseUid = decodedToken.getUid();
        Optional<AuthIdentity> byUid = identityRepository.findByFirebaseUid(firebaseUid);
        Optional<AuthIdentity> byPhone = identityRepository.findByPhoneNumber(phoneNumber);

        if (byUid.isEmpty() && byPhone.isPresent()) {
            throw AuthException.conflict("PHONE_ALREADY_LINKED", "Phone number is already linked to another identity");
        }

        AuthIdentity identity = byUid.orElseGet(() -> new AuthIdentity(firebaseUid, phoneNumber));
        if (byPhone.isPresent() && !byPhone.get().getId().equals(identity.getId())) {
            throw AuthException.conflict("PHONE_ALREADY_LINKED", "Phone number is already linked to another identity");
        }

        identity.setFirebaseUid(firebaseUid);
        identity.setPhoneNumber(phoneNumber);
        // Phone authentication never changes the Auth-owned verified email or pending replacement.
        // Email is enrolled exclusively through the authenticated email challenge lifecycle.
        identity.setDisplayName(truncate(emptyToNull(decodedToken.getName()), 160));
        if (!StringUtils.hasText(identity.getStatus())) {
            identity.setStatus(STATUS_ACTIVE);
        }
        assertActive(identity);
        return identity;
    }

    private void ensureCustomerRole(UUID identityId) {
        // The deletion lock removed it; signing in (as a chef) must not give it back before the erase completes.
        if (accountDeletions.erasingCustomerSide(identityId)) return;
        ensureRole(identityId, ROLE_CUSTOMER);
    }

    private boolean ensureRole(UUID identityId, String roleCode) {
        if (!roleRepository.existsById(roleCode)) {
            throw new IllegalStateException(roleCode + " role is missing from auth_role");
        }
        if (identityRoleRepository.existsByIdentityIdAndRoleCode(identityId, roleCode)) {
            return false;
        }
        identityRoleRepository.save(new AuthIdentityRole(identityId, roleCode));
        return true;
    }

    private AuthTokenResponse issueTokenPair(AuthIdentity identity, List<String> roles, String userAgent, String ipAddress) {
        Instant expiresAt = Instant.now().plus(jwtProperties.getRefreshTokenTtl());
        String refreshToken = refreshTokenGenerator.generate();
        RefreshSession session = new RefreshSession(
            identity.getId(),
            tokenHasher.sha256Base64Url(refreshToken),
            userAgent,
            ipAddress,
            expiresAt
        );
        refreshSessionRepository.save(session);
        return buildTokenResponse(identity, roles, refreshToken, expiresAt);
    }

    private AuthTokenResponse buildTokenResponse(AuthIdentity identity, List<String> roles, String refreshToken, Instant refreshTokenExpiresAt) {
        // Consumer/mobile sessions keep their existing lifetime and consumer permissions.
        // Privileged roles are issued only by the bounded administrator session path.
        roles = AdminSessionService.consumerRoles(roles);
        // Read at every issue (sign-in and refresh), so the claim drops after "keep my account" without a new sign-in.
        Optional<PendingDeletion> pending = accountDeletions.pending(identity.getId());
        String accessToken = jwtService.issueAccessToken(identity, roles, pending.map(PendingDeletion::scope).orElse(null));
        return AuthTokenResponse.create(
            accessToken,
            jwtProperties.getAccessTokenTtl().toSeconds(),
            refreshToken,
            refreshTokenExpiresAt,
            toIdentityResponse(identity, roles, pending.orElse(null))
        );
    }

    private IdentityResponse toIdentityResponse(AuthIdentity identity, List<String> roles, PendingDeletion pendingDeletion) {
        return new IdentityResponse(
            identity.getId(),
            identity.getFirebaseUid(),
            identity.getPhoneNumber(),
            identity.getEmail(),
            identity.isEmailVerified(),
            identity.getDisplayName(),
            identity.getStatus(),
            roles,
            identity.getLastLoginAt(),
            pendingDeletion
        );
    }

    private void assertActive(AuthIdentity identity) {
        if (!STATUS_ACTIVE.equals(identity.getStatus())) {
            throw AuthException.forbidden("IDENTITY_NOT_ACTIVE", "Identity is not active");
        }
    }

    private void saveLoginAttempt(String firebaseUid, String phoneNumber, boolean success, String failureCode, String ipAddress, String userAgent) {
        LoginAttempt attempt = new LoginAttempt(firebaseUid, phoneNumber, success, failureCode, ipAddress, userAgent);
        // A failure is followed by an exception that rolls this sign-in back: it is saved apart, so it stays.
        if (!success && loginFailures != null) loginFailures.save(attempt);
        else loginAttemptRepository.save(attempt);
    }

    /**
     * Firebase ends its own sessions when a password is changed or reset (and when staff revoke them), and says since
     * when. A Craves session that began before that moment ends at its next refresh, so a reset locks out whoever held
     * the account before it. Only a login with a verified email can have a password, so only those are asked about.
     */
    private boolean credentialsChangedSince(AuthIdentity identity, RefreshSession session) {
        if (firebaseApp == null || session.getCreatedAt() == null || !identity.isEmailVerified()) return false;
        try {
            long validAfter = FirebaseAuth.getInstance(firebaseApp).getUser(identity.getFirebaseUid()).getTokensValidAfterTimestamp();
            return session.getCreatedAt().toEpochMilli() < validAfter - FIREBASE_CLOCK_SLACK_MS;
        } catch (FirebaseAuthException | RuntimeException error) {
            // Firebase cannot be asked right now: refresh as before, and try again at the next refresh.
            LOGGER.warn("CRAVES_ALERT alert=REFRESH_CREDENTIAL_CHECK_SKIPPED error={}", error.getClass().getSimpleName());
            return false;
        }
    }

    private void saveAudit(UUID identityId, String action, String details, String ipAddress, String userAgent) {
        authAuditRepository.save(new AuthAudit(identityId, action, details, ipAddress, userAgent));
    }

    private static String firebasePhoneNumber(FirebaseToken decodedToken) {
        Object value = decodedToken.getClaims().get("phone_number");
        return value == null ? null : String.valueOf(value);
    }

    /**
     * The caller's address for sign-in and audit records. Where the edge sets its own header
     * (CRAVES_CENTRAL_OTP_CLIENT_IP_HEADER, the one the OTP limits trust) that header is used, because a caller can
     * write X-Forwarded-For. Without that setting it is read as before.
     */
    private String clientIp(HttpServletRequest request) {
        if (StringUtils.hasText(edgeIpHeader)) {
            String edge = request.getHeader(edgeIpHeader.strip());
            return truncate(StringUtils.hasText(edge) ? edge.strip() : request.getRemoteAddr(), 64);
        }
        String forwardedFor = request.getHeader("X-Forwarded-For");
        if (StringUtils.hasText(forwardedFor)) {
            return truncate(forwardedFor.split(",")[0].trim(), 64);
        }
        return truncate(request.getRemoteAddr(), 64);
    }

    private static String emptyToNull(String value) {
        return StringUtils.hasText(value) ? value : null;
    }

    private static String truncate(String value, int maxLength) {
        if (value == null || value.length() <= maxLength) {
            return value;
        }
        return value.substring(0, maxLength);
    }
}
