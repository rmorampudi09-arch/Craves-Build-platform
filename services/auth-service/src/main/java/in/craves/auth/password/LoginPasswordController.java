package in.craves.auth.password;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import in.craves.auth.exception.AuthException;
import in.craves.auth.security.CurrentUser;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Whether the signed-in person can log in with email and a password, and setting their first password. */
@RestController
@RequestMapping("/api/v1/auth/password")
public class LoginPasswordController {
    private static final int MAX_BODY = 1024;

    private final LoginPasswordService service;
    private final ObjectMapper mapper;

    public LoginPasswordController(LoginPasswordService service, ObjectMapper mapper) {
        this.service = service;
        this.mapper = mapper;
    }

    @GetMapping
    public LoginPasswordService.State state(Authentication authentication) {
        return service.state(user(authentication));
    }

    @PostMapping(consumes = "application/json")
    public LoginPasswordService.State set(Authentication authentication, HttpServletRequest request) {
        CurrentUser user = user(authentication);
        return service.set(user, password(request));
    }

    /** The body is exactly {"password": "..."}: nothing else names the account, so only the signed-in person's can change. */
    private String password(HttpServletRequest request) {
        try {
            byte[] bytes = request.getInputStream().readNBytes(MAX_BODY + 1);
            if (bytes.length > MAX_BODY) throw new IllegalArgumentException();
            JsonParser parser = mapper.getFactory().createParser(bytes);
            parser.enable(JsonParser.Feature.STRICT_DUPLICATE_DETECTION);
            JsonNode body = mapper.readTree(parser);
            if (parser.nextToken() != null || body == null || !body.isObject() || body.size() != 1 || !body.path("password").isTextual()) {
                throw new IllegalArgumentException();
            }
            return body.path("password").textValue();
        } catch (Exception ignored) {
            throw AuthException.badRequest("PASSWORD_REQUEST_INVALID", "The password request is invalid");
        }
    }

    private static CurrentUser user(Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof CurrentUser user)) {
            throw AuthException.unauthorized("AUTHENTICATION_REQUIRED", "Authentication is required");
        }
        return user;
    }
}
