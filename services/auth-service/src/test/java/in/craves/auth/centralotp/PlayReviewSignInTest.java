package in.craves.auth.centralotp;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import in.craves.auth.domain.AuthIdentity;
import in.craves.auth.exception.AuthException;
import in.craves.auth.repository.AuthIdentityRepository;
import in.craves.auth.repository.AuthIdentityRoleRepository;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;

class PlayReviewSignInTest {
    private static final String PHONE = "+919876543210";
    private static final String CODE = "482913";
    private final AuthIdentityRepository identities = mock(AuthIdentityRepository.class);
    private final AuthIdentityRoleRepository roles = mock(AuthIdentityRoleRepository.class);

    private PlayReviewSignIn holding(String... held) {
        AuthIdentity identity = mock(AuthIdentity.class);
        UUID id = UUID.randomUUID();
        when(identity.getId()).thenReturn(id);
        when(identities.findByPhoneNumber(PHONE)).thenReturn(Optional.of(identity));
        when(roles.findRoleCodesByIdentityId(id)).thenReturn(List.of(held));
        return new PlayReviewSignIn(identities, roles, PHONE, CODE);
    }

    @Test void theCodeOpensOnlyThatNumberInTheRiderApp() {
        PlayReviewSignIn review = holding("CUSTOMER", "RIDER");
        assertTrue(review.accepts(PHONE, CODE, true));
        assertFalse(review.accepts(PHONE, CODE, false), "the customer app and the website");
        assertFalse(review.accepts(PHONE, "482914", true), "a wrong code");
        assertFalse(review.accepts("+919876543211", CODE, true), "another number");
    }

    @Test void itNeverOpensAChefOrStaffAccountOrOneThatIsNotAnApprovedRiders() {
        for (String role : List.of("CHEF", "ADMIN", "SUPER_ADMIN", "OPERATIONS_ADMIN", "A_ROLE_ADDED_LATER")) {
            assertFalse(holding("CUSTOMER", "RIDER", role).accepts(PHONE, CODE, true), role);
        }
        assertFalse(holding("CUSTOMER").accepts(PHONE, CODE, true), "an applicant");
        when(identities.findByPhoneNumber(PHONE)).thenReturn(Optional.empty());
        assertFalse(new PlayReviewSignIn(identities, roles, PHONE, CODE).accepts(PHONE, CODE, true), "no account yet");
    }

    @Test void itIsOffUntilBothSettingsAreSetAndATypoStopsTheStartWithoutShowingThem() {
        PlayReviewSignIn off = new PlayReviewSignIn(identities, roles, "", "");
        assertFalse(off.accepts(PHONE, CODE, true));
        assertFalse(off.accepts("", "", true));
        for (String[] bad : new String[][] {{PHONE, ""}, {"", CODE}, {"9876543210", CODE}, {PHONE, "4829"}, {PHONE, "48291a"}}) {
            String message = assertThrows(IllegalArgumentException.class,
                () -> new PlayReviewSignIn(identities, roles, bad[0], bad[1])).getMessage();
            assertFalse(message.contains("9876543210") || message.contains("4829"), message);
        }
    }

    @Test void aReviewerNeedsNoSmsAndEveryoneElseStillNeedsTheirs() {
        CentralOtpStore store = mock(CentralOtpStore.class);
        CentralOtpProvider provider = mock(CentralOtpProvider.class);
        CentralOtpIdentity identity = mock(CentralOtpIdentity.class);
        String challenge = "c".repeat(43);
        var claim = new CentralOtpStore.Claim(PHONE, challenge, UUID.randomUUID(), 0, 0);
        when(store.send(anyString(), any(), any())).thenReturn(claim);
        when(store.verify(anyString(), any())).thenReturn(claim);
        when(store.finish(any(), anyString())).thenReturn(true);
        when(identity.issue(PHONE)).thenReturn("custom-token");
        doThrow(AuthException.badRequest("OTP_INVALID", "Incorrect code")).when(provider).verify(PHONE, CODE);
        var controller = new CentralOtpController(store, provider, identity, new CentralOtpCaller("", ""),
            holding("CUSTOMER", "RIDER"), true);
        var rider = new MockHttpServletRequest();
        rider.addHeader("X-Craves-App", "rider");
        var request = new CentralOtpController.VerifyRequest(challenge, CODE);

        controller.send(new CentralOtpController.SendRequest("9876543210", "91", null), rider);
        verify(provider).send(PHONE, true);
        assertEquals("custom-token", controller.verify(request, rider).getBody().firebaseCustomToken());
        verify(provider, never()).verify(anyString(), anyString());
        verify(store).finish(claim, "CONSUMED");

        assertEquals("OTP_INVALID", assertThrows(AuthException.class,
            () -> controller.verify(request, new MockHttpServletRequest())).getCode());
        controller.verify(new CentralOtpController.VerifyRequest(challenge, "111111"), rider);
        verify(provider).verify(PHONE, "111111");
    }
}
