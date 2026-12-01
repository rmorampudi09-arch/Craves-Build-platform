package in.craves.subscription.custom;

import in.craves.subscription.custom.CustomPlanModels.ChefPlanRequestResponse;
import in.craves.subscription.custom.CustomPlanModels.SuggestRequest;
import in.craves.subscription.custom.CustomPlanModels.SuggestionAnswerRequest;
import in.craves.subscription.custom.CustomPlanModels.WeekSlotResponse;
import in.craves.subscription.security.CurrentUser;
import java.util.List;
import java.util.UUID;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/chef/plan-requests")
public class ChefPlanRequestController {
    private final CustomPlanChefService service;

    public ChefPlanRequestController(CustomPlanChefService service) {
        this.service = service;
    }

    @GetMapping
    public List<ChefPlanRequestResponse> list(@AuthenticationPrincipal CurrentUser chef) {
        return service.list(chef);
    }

    @GetMapping("/{requestId}")
    public ChefPlanRequestResponse get(@PathVariable UUID requestId, @AuthenticationPrincipal CurrentUser chef) {
        return service.get(requestId, chef);
    }

    @PostMapping("/{requestId}/meals/{mealId}/accept")
    public ChefPlanRequestResponse accept(@PathVariable UUID requestId, @PathVariable UUID mealId,
                                          @AuthenticationPrincipal CurrentUser chef) {
        return service.accept(requestId, mealId, chef);
    }

    @GetMapping("/{requestId}/meals/{mealId}/week")
    public List<WeekSlotResponse> week(@PathVariable UUID requestId, @PathVariable UUID mealId,
                                       @AuthenticationPrincipal CurrentUser chef) {
        return service.week(requestId, mealId, chef);
    }

    @PostMapping("/{requestId}/meals/{mealId}/suggest")
    public ChefPlanRequestResponse suggest(@PathVariable UUID requestId, @PathVariable UUID mealId,
                                           @RequestBody SuggestRequest request, @AuthenticationPrincipal CurrentUser chef) {
        return service.suggest(requestId, mealId, request, chef);
    }

    @PostMapping("/{requestId}/swaps/{suggestionId}/answer")
    public ChefPlanRequestResponse answerSwap(@PathVariable UUID requestId, @PathVariable UUID suggestionId,
                                              @RequestBody SuggestionAnswerRequest request,
                                              @AuthenticationPrincipal CurrentUser chef) {
        return service.answerSwap(requestId, suggestionId, request, chef);
    }

    @PostMapping("/{requestId}/meals/{mealId}/reject")
    public ChefPlanRequestResponse reject(@PathVariable UUID requestId, @PathVariable UUID mealId,
                                          @AuthenticationPrincipal CurrentUser chef) {
        return service.reject(requestId, mealId, chef);
    }
}
