package in.craves.auth.password;

import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;

import com.fasterxml.jackson.databind.ObjectMapper;
import in.craves.auth.exception.AuthException;
import in.craves.auth.security.CurrentUser;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;

class LoginPasswordControllerTest {
    private final LoginPasswordService service = mock(LoginPasswordService.class);
    private final LoginPasswordController controller = new LoginPasswordController(service, new ObjectMapper());
    private final CurrentUser user = new CurrentUser(UUID.randomUUID(), "synthetic", "+10000000000", List.of("CUSTOMER"), 1);
    private final UsernamePasswordAuthenticationToken authentication = new UsernamePasswordAuthenticationToken(user, null);

    @Test
    void setsThePasswordOfTheSignedInPersonOnly() {
        controller.set(authentication, request("{\"password\":\"homefood24\"}"));
        verify(service).set(user, "homefood24");
        controller.state(authentication);
        verify(service).state(user);
    }

    @Test
    void refusesAnyoneNotSignedIn() {
        assertThrows(AuthException.class, () -> controller.state(null));
        assertThrows(AuthException.class, () -> controller.set(null, request("{\"password\":\"homefood24\"}")));
        verifyNoInteractions(service);
    }

    @Test
    void refusesExtraDuplicateMistypedOversizeAndTrailingBodies() {
        for (String body : List.of(
            "{\"password\":\"homefood24\",\"identityId\":\"" + UUID.randomUUID() + "\"}",
            "{\"password\":\"a-password\",\"password\":\"another-one\"}",
            "{\"password\":12345678}", "{}", "[\"homefood24\"]", "{\"password\":\"homefood24\"}{}",
            "{\"password\":\"" + "x".repeat(1100) + "\"}")) {
            assertThrows(AuthException.class, () -> controller.set(authentication, request(body)));
        }
        verifyNoInteractions(service);
    }

    private static MockHttpServletRequest request(String body) {
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setContentType("application/json");
        request.setContent(body.getBytes(StandardCharsets.UTF_8));
        return request;
    }
}
