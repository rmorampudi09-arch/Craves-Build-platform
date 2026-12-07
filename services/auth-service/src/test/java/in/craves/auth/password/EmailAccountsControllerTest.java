package in.craves.auth.password;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import in.craves.auth.exception.AuthException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;

class EmailAccountsControllerTest {
    private final EmailAccountsService service = mock(EmailAccountsService.class);
    private final EmailAccountsController controller = new EmailAccountsController(service, new ObjectMapper());

    @Test
    void listsAndOpensWithTheTokenFromTheBody() {
        UUID id = UUID.randomUUID();
        List<EmailAccountsService.Account> accounts = List.of(new EmailAccountsService.Account(id, "+91 ••••• 43210", List.of("CUSTOMER"), true));
        when(service.list("id-token")).thenReturn(accounts);
        when(service.choose("id-token", id)).thenReturn("custom-token");

        assertEquals(Map.of("accounts", accounts), controller.list(request("{\"firebaseIdToken\":\"id-token\"}")));
        assertEquals(Map.of("firebaseCustomToken", "custom-token"),
            controller.select(request("{\"firebaseIdToken\":\"id-token\",\"accountId\":\"" + id + "\"}")));
    }

    @Test
    void refusesExtraMissingMistypedAndOversizeBodies() {
        for (String body : List.of("{}", "{\"firebaseIdToken\":1}", "{\"firebaseIdToken\":\"t\",\"identityId\":\"x\"}", "[]",
            "{\"firebaseIdToken\":\"" + "x".repeat(9000) + "\"}")) {
            assertThrows(AuthException.class, () -> controller.list(request(body)));
        }
        for (String body : List.of("{\"firebaseIdToken\":\"t\"}", "{\"firebaseIdToken\":\"t\",\"accountId\":\"not-a-uuid\"}",
            "{\"firebaseIdToken\":\"t\",\"accountId\":7}")) {
            assertThrows(AuthException.class, () -> controller.select(request(body)));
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
