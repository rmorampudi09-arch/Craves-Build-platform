package in.craves.userchef.supportchat;

import com.fasterxml.jackson.databind.node.ArrayNode;
import in.craves.userchef.exception.AppErrorHandler;
import in.craves.userchef.onboarding.ChefFollowupStore;
import in.craves.userchef.security.InternalRequestAuthorizer;
import in.craves.userchef.supportchat.SupportChatController.SupportCaseRef;
import in.craves.userchef.supportchat.VoiceSupportService.Caller;
import in.craves.userchef.supportchat.VoiceSupportService.CallerContext;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Called by voice-support-gateway (the phone line) with the shared internal secret. {@code context} identifies the
 * caller by number and returns their latest orders; {@code tickets} opens a support case for them.
 * Never published through APIM.
 */
@RestController
@RequestMapping("/internal/v1/support/voice")
public class InternalVoiceSupportController {
    private static final String INTERNAL_HEADER = "X-Craves-Internal-Secret";

    private final VoiceSupportService voice;
    private final InternalRequestAuthorizer authorizer;
    private final ChefFollowupStore followups;

    public InternalVoiceSupportController(VoiceSupportService voice, InternalRequestAuthorizer authorizer, ChefFollowupStore followups) {
        this.voice = voice;
        this.authorizer = authorizer;
        this.followups = followups;
    }

    @GetMapping(value = "/context", produces = "application/json")
    public ResponseEntity<ContextResponse> context(
        @RequestHeader(name = INTERNAL_HEADER, required = false) String suppliedSecret,
        @RequestParam String phone,
        @RequestParam(required = false) String to
    ) {
        authorizer.requireValid(suppliedSecret);
        // Only the Exotel line sends "to" (the other end of the call): on a call we placed, either end may be the chef.
        FollowUp followUp = to == null ? null : followups.answer(List.of(phone, to)).map(call -> new FollowUp(
            call.id(), call.name(), call.step(), call.language(), !call.phone().equals(ChefFollowupStore.tenDigits(phone)))).orElse(null);
        CallerContext context = voice.context(followUp != null && followUp.chefIsTo() ? to : phone);
        Caller caller = context.caller();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(new ContextResponse(
            caller == null ? null : new CallerResponse(
                caller.firstName(), caller.role(), caller.applicationStatus(), caller.reviewStatus()),
            context.orders(), followUp));
    }

    /** What the person said on a follow-up call we placed; the phone line writes it once per call. */
    @PostMapping(value = "/follow-up", produces = "application/json")
    public ResponseEntity<java.util.Map<String, Boolean>> followUp(
        @RequestHeader(name = INTERNAL_HEADER, required = false) String suppliedSecret,
        @Valid @RequestBody FollowUpResult result
    ) {
        authorizer.requireValid(suppliedSecret);
        if (!ChefFollowupStore.OUTCOMES.contains(result.outcome())) {
            throw in.craves.userchef.exception.ApiException.badRequest("FOLLOW_UP_OUTCOME_INVALID", "outcome is not one of the allowed values");
        }
        String feedback = result.feedback() == null ? null : SupportAssistant.mask(result.feedback()).trim();
        boolean saved = followups.record(result.callId(), result.outcome(), feedback == null || feedback.isEmpty() ? null : feedback,
            result.language() != null && result.language().matches("en|hi|te|kn") ? result.language() : null);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(java.util.Map.of("saved", saved));
    }

    @PostMapping(value = "/tickets", produces = "application/json")
    public ResponseEntity<SupportCaseRef> ticket(
        @RequestHeader(name = INTERNAL_HEADER, required = false) String suppliedSecret,
        @Valid @RequestBody TicketRequest request
    ) {
        authorizer.requireValid(suppliedSecret);
        SupportCaseRef ticket = voice.openTicket(
            request.phone(), request.subject(), request.details(), request.callerName(), request.language());
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(ticket);
    }

    /** Same error body as {@link AppErrorHandler}, plus Retry-After, which that handler cannot set. */
    @ExceptionHandler(SupportChatLimiter.Limited.class)
    public ResponseEntity<AppErrorHandler.ErrorBody> rateLimited(SupportChatLimiter.Limited limited) {
        return ResponseEntity.status(429)
            .header("Retry-After", Integer.toString(limited.retryAfterSeconds()))
            .contentType(MediaType.APPLICATION_JSON)
            .body(new AppErrorHandler.ErrorBody(
                "VOICE_TICKET_RATE_LIMITED",
                limited.daily() ? "This number has reached today's ticket limit." : "Too many tickets. Please wait a moment.",
                Instant.now(),
                List.of()));
    }

    /** The caller's identity id never leaves this service: the phone line only needs a name and a role. */
    public record CallerResponse(String firstName, String role, String applicationStatus, String reviewStatus) {
    }

    /** {@code followUp} is set only when this call is one Craves placed to a chef applicant who stopped midway. */
    public record ContextResponse(CallerResponse caller, ArrayNode orders,
                                  @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL) FollowUp followUp) {
    }

    /** {@code chefIsTo}: the chef's number arrived as the call's "to", so tickets must use that number. */
    public record FollowUp(java.util.UUID callId, String firstName, String step, String language, boolean chefIsTo) {
    }

    public record FollowUpResult(
        @jakarta.validation.constraints.NotNull java.util.UUID callId,
        @NotBlank @Size(max = 40) String outcome,
        @Size(max = 1000) String feedback,
        @Size(max = 10) String language
    ) {
    }

    public record TicketRequest(
        @NotBlank @Size(max = 20) String phone,
        @NotBlank @Size(max = 200) String subject,
        @NotBlank @Size(max = 2000) String details,
        @Size(max = 120) String callerName,
        @Size(max = 40) String language
    ) {
    }
}
