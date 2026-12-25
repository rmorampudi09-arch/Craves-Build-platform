package in.craves.auth.desk;

import in.craves.auth.exception.AuthException;
import in.craves.auth.security.CurrentUser;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * The admin centre's "Admin access" page and the FSSAI desk's password. Every route answers 404 until
 * CRAVES_DESK_ACCESS_ENABLED=true, so the code can be live before the pages are.
 */
@RestController
@RequestMapping("/api/v1")
public class DeskAccessController {
    public record RemoveRequest(UUID identityId) {}
    public record ConfirmRequest(UUID challengeId, String otp) {
        @Override public String toString() { return "ConfirmRequest[redacted]"; }
    }
    public record PasswordStartRequest(String email) {
        @Override public String toString() { return "PasswordStartRequest[redacted]"; }
    }
    public record PasswordFinishRequest(UUID challengeId, String otp, String password) {
        @Override public String toString() { return "PasswordFinishRequest[redacted]"; }
    }
    public record People(List<DeskAccessService.Person> people, Set<String> roles) {}

    private final DeskAccessService service;
    private final boolean enabled;

    public DeskAccessController(DeskAccessService service, @Value("${CRAVES_DESK_ACCESS_ENABLED:false}") boolean enabled) {
        this.service = service;
        this.enabled = enabled;
    }

    @GetMapping("/admin/access/people")
    public ResponseEntity<People> people(Authentication authentication) {
        return answer(new People(service.people(user(authentication)), DeskAccessService.managedRoles()));
    }

    @PostMapping("/admin/access/grant")
    public ResponseEntity<DeskAccessService.Challenge> grant(Authentication authentication, @RequestBody DeskAccessService.GrantRequest request) {
        return answer(service.startGrant(user(authentication), request));
    }

    @PostMapping("/admin/access/remove")
    public ResponseEntity<DeskAccessService.Challenge> remove(Authentication authentication, @RequestBody RemoveRequest request) {
        return answer(service.startRemove(user(authentication), request.identityId()));
    }

    @PostMapping("/admin/access/confirm")
    public ResponseEntity<People> confirm(Authentication authentication, @RequestBody ConfirmRequest request) {
        return answer(new People(service.confirm(user(authentication), request.challengeId(), code(request.otp())), DeskAccessService.managedRoles()));
    }

    @PostMapping("/auth/desk-password/start")
    public ResponseEntity<DeskAccessService.Challenge> passwordStart(@RequestBody PasswordStartRequest request) {
        requireEnabled();
        return answer(service.startPassword(request.email()));
    }

    @PostMapping("/auth/desk-password/finish")
    public ResponseEntity<Map<String, Boolean>> passwordFinish(@RequestBody PasswordFinishRequest request) {
        requireEnabled();
        service.finishPassword(request.challengeId(), code(request.otp()), request.password());
        return answer(Map.of("passwordSet", true));
    }

    private CurrentUser user(Authentication authentication) {
        requireEnabled();
        if (authentication == null || !(authentication.getPrincipal() instanceof CurrentUser user)) {
            throw AuthException.unauthorized("AUTHENTICATION_REQUIRED", "Authentication is required");
        }
        return user;
    }

    private void requireEnabled() {
        if (!enabled) throw new AuthException(HttpStatus.NOT_FOUND, "NOT_FOUND", "Not found");
    }

    private static String code(String otp) {
        if (otp == null || !otp.matches("[0-9]{6}")) throw AuthException.badRequest("OTP_INVALID", "Enter the 6-digit code.");
        return otp;
    }

    private static <T> ResponseEntity<T> answer(T body) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body);
    }
}
