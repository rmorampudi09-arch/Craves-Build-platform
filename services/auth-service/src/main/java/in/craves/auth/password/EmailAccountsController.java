package in.craves.auth.password;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import in.craves.auth.exception.AuthException;
import jakarta.servlet.http.HttpServletRequest;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * The accounts on an email, for the chooser after an email + password sign-in. There is no Craves session yet, so the
 * caller is known only by the Firebase ID token in the body.
 */
@RestController
@RequestMapping("/api/v1/auth/email-accounts")
public class EmailAccountsController {
    /** A Firebase ID token is about 1 to 2 KB. */
    private static final int MAX_BODY = 8192;

    private final EmailAccountsService service;
    private final ObjectMapper mapper;

    public EmailAccountsController(EmailAccountsService service, ObjectMapper mapper) {
        this.service = service;
        this.mapper = mapper;
    }

    @PostMapping(consumes = "application/json")
    public Map<String, List<EmailAccountsService.Account>> list(HttpServletRequest request) {
        JsonNode body = body(request, Set.of("firebaseIdToken"));
        return Map.of("accounts", service.list(body.path("firebaseIdToken").textValue()));
    }

    @PostMapping(value = "/select", consumes = "application/json")
    public Map<String, String> select(HttpServletRequest request) {
        JsonNode body = body(request, Set.of("firebaseIdToken", "accountId"));
        UUID accountId;
        try {
            accountId = UUID.fromString(body.path("accountId").textValue());
        } catch (IllegalArgumentException invalid) {
            throw invalid();
        }
        return Map.of("firebaseCustomToken", service.choose(body.path("firebaseIdToken").textValue(), accountId));
    }

    /** Exactly the expected text fields, nothing else. */
    private JsonNode body(HttpServletRequest request, Set<String> expected) {
        try {
            byte[] bytes = request.getInputStream().readNBytes(MAX_BODY + 1);
            if (bytes.length > MAX_BODY) throw new IllegalArgumentException();
            JsonParser parser = mapper.getFactory().createParser(bytes);
            parser.enable(JsonParser.Feature.STRICT_DUPLICATE_DETECTION);
            JsonNode body = mapper.readTree(parser);
            if (parser.nextToken() != null || body == null || !body.isObject()) throw new IllegalArgumentException();
            Set<String> actual = new HashSet<>();
            body.fieldNames().forEachRemaining(actual::add);
            if (!actual.equals(expected)) throw new IllegalArgumentException();
            for (String field : expected) {
                if (!body.path(field).isTextual()) throw new IllegalArgumentException();
            }
            return body;
        } catch (Exception ignored) {
            throw invalid();
        }
    }

    private static AuthException invalid() {
        return AuthException.badRequest("EMAIL_ACCOUNTS_REQUEST_INVALID", "The request is invalid");
    }
}
