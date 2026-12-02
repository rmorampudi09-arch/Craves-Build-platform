package in.craves.userchef.web;

import in.craves.userchef.exception.ApiException;
import in.craves.userchef.exception.AppErrorHandler;
import in.craves.userchef.security.CurrentUser;
import in.craves.userchef.service.SupportCaseService;
import in.craves.userchef.support.SupportCaseStatus;
import in.craves.userchef.supportchat.SupportChatLimiter;
import in.craves.userchef.supportchat.SupportOrderClient;
import in.craves.userchef.web.SupportCaseDtos.AddSupportMessageRequest;
import in.craves.userchef.web.SupportCaseDtos.CreateSupportCaseRequest;
import in.craves.userchef.web.SupportCaseDtos.SupportCaseDetailResponse;
import in.craves.userchef.web.SupportCaseDtos.SupportCasePageResponse;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/support/cases")
public class SupportCaseController {
    private final SupportCaseService supportCaseService;
    private final SupportChatLimiter limiter;
    private final SupportOrderClient orders;

    public SupportCaseController(SupportCaseService supportCaseService, SupportChatLimiter limiter, SupportOrderClient orders) {
        this.supportCaseService = supportCaseService;
        this.limiter = limiter;
        this.orders = orders;
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public SupportCaseDetailResponse create(
        @AuthenticationPrincipal CurrentUser user,
        @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization,
        @RequestBody CreateSupportCaseRequest request
    ) {
        admit(user);
        if (user != null && request != null && request.orderId() != null) {
            // support_case.order_id is reference-only, so ownership is checked here, as the chat assistant does.
            String role = request.contextRole() == null ? "" : request.contextRole().trim();
            boolean chef = role.isEmpty() ? !user.hasRole("CUSTOMER") : role.equalsIgnoreCase("CHEF");
            boolean mine;
            try {
                mine = authorization != null && orders.order(authorization, chef, request.orderId()) != null;
            } catch (ApiException lookup) {
                // Order lookup down (503): people file cases exactly when orders are failing, so the case is still taken,
                // with the order as an unverified reference as before this check existed. Any other answer is rethrown.
                if (lookup.getStatus() != 503) throw lookup;
                mine = true;
            }
            if (!mine) {
                throw ApiException.notFound("ORDER_NOT_FOUND", "No order with that id on this account.");
            }
        }
        return RequesterSupportView.redact(supportCaseService.create(user, request));
    }

    @GetMapping
    public SupportCasePageResponse list(
        @AuthenticationPrincipal CurrentUser user,
        @RequestParam(defaultValue = "20") int limit,
        @RequestParam(required = false) String cursor,
        @RequestParam(required = false) SupportCaseStatus status
    ) {
        return RequesterSupportView.redact(supportCaseService.listMine(user, limit, cursor, status));
    }

    @GetMapping("/{caseId}")
    public SupportCaseDetailResponse get(
        @AuthenticationPrincipal CurrentUser user,
        @PathVariable UUID caseId
    ) {
        return RequesterSupportView.redact(supportCaseService.getMine(user, caseId));
    }

    @PostMapping("/{caseId}/messages")
    public SupportCaseDetailResponse addMessage(
        @AuthenticationPrincipal CurrentUser user,
        @PathVariable UUID caseId,
        @RequestBody AddSupportMessageRequest request
    ) {
        admit(user);
        return RequesterSupportView.redact(supportCaseService.addRequesterMessage(user, caseId, request));
    }

    /** The chat's per-user caps, in a bucket of its own so chatting does not use up the form. No user: the service refuses. */
    private void admit(CurrentUser user) {
        if (user != null && user.identityId() != null) {
            limiter.admit(UUID.nameUUIDFromBytes(("support-case:" + user.identityId()).getBytes(StandardCharsets.UTF_8)));
        }
    }

    /** Same error body as {@link AppErrorHandler}, plus Retry-After, which that handler cannot set. */
    @ExceptionHandler(SupportChatLimiter.Limited.class)
    public ResponseEntity<AppErrorHandler.ErrorBody> rateLimited(SupportChatLimiter.Limited limited) {
        return ResponseEntity.status(429)
            .header("Retry-After", Integer.toString(limited.retryAfterSeconds()))
            .body(new AppErrorHandler.ErrorBody(
                "SUPPORT_CASE_RATE_LIMITED",
                limited.daily()
                    ? "You've reached today's limit. Please email support@craves.in."
                    : "Too many support requests. Please wait a moment.",
                Instant.now(),
                List.of()));
    }
}
