package in.craves.subscription.custom;

import in.craves.subscription.custom.CustomPlanModels.CreatePlanRequest;
import in.craves.subscription.custom.CustomPlanModels.EligibleChef;
import in.craves.subscription.custom.CustomPlanModels.PlanRequestResponse;
import in.craves.subscription.custom.CustomPlanModels.ReplaceChefRequest;
import in.craves.subscription.custom.CustomPlanModels.SuggestionAnswerRequest;
import in.craves.subscription.exception.ApiException;
import in.craves.subscription.security.CurrentUser;
import java.net.URI;
import java.util.List;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/subscriptions/plan-requests")
public class CustomerPlanRequestController {
    public record ConfigResponse(boolean enabled, int chefAnswerHours, int customerAnswerHours, int payHours) {}

    private final CustomPlanProperties properties;
    private final CustomPlanRequestService service;

    public CustomerPlanRequestController(CustomPlanProperties properties, CustomPlanRequestService service) {
        this.properties = properties;
        this.service = service;
    }

    /** Served even when the switch is off, so the app can decide whether to show the feature. */
    @GetMapping("/config")
    public ConfigResponse config() {
        return new ConfigResponse(properties.isEnabled(), properties.getChefAnswerHours(),
            properties.getCustomerAnswerHours(), properties.getPayHours());
    }

    @GetMapping("/eligible-chefs")
    public List<EligibleChef> eligibleChefs(@RequestParam(required = false) UUID addressId,
                                            @RequestParam(required = false) Integer isoDayOfWeek,
                                            @RequestParam(required = false) String mealSlotCode,
                                            @AuthenticationPrincipal CurrentUser user) {
        properties.requireEnabled(); // the switch answers before any parameter check
        // Optional in the signature so a missing one is our 400, not the generic handler's 500.
        if (addressId == null || isoDayOfWeek == null || mealSlotCode == null) {
            throw ApiException.badRequest("INVALID_QUERY", "addressId, isoDayOfWeek and mealSlotCode are required");
        }
        return service.eligibleChefs(addressId, isoDayOfWeek, mealSlotCode, user);
    }

    @PostMapping
    public ResponseEntity<PlanRequestResponse> create(@RequestBody CreatePlanRequest request,
                                                      @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
                                                      @AuthenticationPrincipal CurrentUser user) {
        properties.requireEnabled(); // the switch answers before any parameter check
        if (idempotencyKey == null || idempotencyKey.isBlank()) {
            throw ApiException.badRequest("IDEMPOTENCY_KEY_REQUIRED", "Idempotency-Key header is required");
        }
        PlanRequestResponse response = service.create(request, idempotencyKey, user);
        return ResponseEntity.created(URI.create("/api/v1/subscriptions/plan-requests/" + response.id())).body(response);
    }

    @GetMapping("/mine")
    public List<PlanRequestResponse> mine(@AuthenticationPrincipal CurrentUser user) {
        return service.listMine(user);
    }

    @GetMapping("/{requestId}")
    public PlanRequestResponse get(@PathVariable UUID requestId, @AuthenticationPrincipal CurrentUser user) {
        return service.getMine(requestId, user);
    }

    @PostMapping("/{requestId}/meals/{mealId}/suggestion/answer")
    public PlanRequestResponse answerSuggestion(@PathVariable UUID requestId, @PathVariable UUID mealId,
                                                @RequestBody SuggestionAnswerRequest request,
                                                @AuthenticationPrincipal CurrentUser user) {
        return service.answerSuggestion(requestId, mealId, request, user);
    }

    @PostMapping("/{requestId}/meals/{mealId}/replace")
    public PlanRequestResponse replace(@PathVariable UUID requestId, @PathVariable UUID mealId,
                                       @RequestBody ReplaceChefRequest request, @AuthenticationPrincipal CurrentUser user) {
        return service.replaceChef(requestId, mealId, request, user);
    }

    @PostMapping("/{requestId}/cancel")
    public PlanRequestResponse cancel(@PathVariable UUID requestId, @AuthenticationPrincipal CurrentUser user) {
        return service.cancel(requestId, user);
    }
}
