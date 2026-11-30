package in.craves.subscription.custom;

import in.craves.subscription.custom.CustomPlanModels.ChefPlanRequestResponse;
import in.craves.subscription.custom.CustomPlanModels.MealRow;
import in.craves.subscription.custom.CustomPlanModels.MealStatus;
import in.craves.subscription.custom.CustomPlanModels.RejectOutcome;
import in.craves.subscription.custom.CustomPlanModels.RequestRow;
import in.craves.subscription.custom.CustomPlanModels.RequestStatus;
import in.craves.subscription.exception.ApiException;
import in.craves.subscription.security.CurrentUser;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.util.Comparator;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class CustomPlanChefService {
    private final CustomPlanProperties properties;
    private final CustomPlanRepository repository;
    private final CustomPlanEligibility eligibility;
    private final CustomPlanRequestService requests;
    private final Clock clock;

    @Autowired
    public CustomPlanChefService(CustomPlanProperties properties, CustomPlanRepository repository,
                                 CustomPlanEligibility eligibility, CustomPlanRequestService requests) {
        this(properties, repository, eligibility, requests, Clock.systemUTC());
    }

    CustomPlanChefService(CustomPlanProperties properties, CustomPlanRepository repository,
                          CustomPlanEligibility eligibility, CustomPlanRequestService requests, Clock clock) {
        this.properties = properties;
        this.repository = repository;
        this.eligibility = eligibility;
        this.requests = requests;
        this.clock = clock;
    }

    public List<ChefPlanRequestResponse> list(CurrentUser chef) {
        requireChef(chef);
        return repository.requestIdsForChef(chef.identityId(), 50).stream()
            .map(id -> repository.findRequest(id).map(r -> view(r, chef.identityId())).orElse(null))
            .filter(Objects::nonNull).toList();
    }

    public ChefPlanRequestResponse get(UUID requestId, CurrentUser chef) {
        requireChef(chef);
        RequestRow row = repository.findRequest(requestId).orElseThrow(CustomPlanChefService::notFound);
        // shortcut: replaced meals are only visible through the 1000 newest requests of the chef; add a repository query if that ever matters.
        if (ownLive(requestId, chef.identityId()).isEmpty()
            && !repository.requestIdsForChef(chef.identityId(), 1000).contains(requestId)) {
            throw notFound();
        }
        return view(row, chef.identityId());
    }

    @Transactional
    public ChefPlanRequestResponse accept(UUID requestId, UUID mealId, CurrentUser chef) {
        requireChef(chef);
        RequestRow row = repository.lockRequest(requestId).orElseThrow(CustomPlanChefService::notFound);
        MealRow meal = ownMeal(requestId, mealId, chef);
        requireWaiting(row);
        CustomPlanRules.requireChefMayAnswer(meal, false);
        if (eligibility.kitchenOf(chef.identityId()).isEmpty()
            || !eligibility.hasRoom(chef.identityId(), meal.menuItemId(), meal.isoDayOfWeek(), meal.mealSlotCode(), meal.quantity())) {
            throw ApiException.conflict("CHEF_FULL", "No room left for this meal. Suggest another day or reject.");
        }
        if (!repository.moveMeal(meal.id(), MealStatus.WAITING_CHEF, MealStatus.ACCEPTED, null)) {
            throw ApiException.conflict("MEAL_ALREADY_ANSWERED", "This meal has already been answered");
        }
        repository.recordEvent(requestId, meal.id(), chef.identityId(), "CHEF", "MEAL_ACCEPTED", "{}");
        settle(requestId);
        return view(repository.findRequest(requestId).orElse(row), chef.identityId());
    }

    @Transactional
    public ChefPlanRequestResponse reject(UUID requestId, UUID mealId, CurrentUser chef) {
        requireChef(chef);
        RequestRow row = repository.lockRequest(requestId).orElseThrow(CustomPlanChefService::notFound);
        MealRow meal = ownMeal(requestId, mealId, chef);
        requireWaiting(row);
        CustomPlanRules.requireChefMayAnswer(meal, false);
        chefRejected(row, meal, chef.identityId(), "CHEF");
        return view(repository.findRequest(requestId).orElse(row), chef.identityId());
    }

    /** Reused by later tasks (timeouts, refused swaps); actor is null when the system acts. */
    void chefRejected(RequestRow request, MealRow meal, UUID actor, String actorRole) {
        if (CustomPlanRules.onChefReject(meal) == RejectOutcome.AWAIT_REPLACEMENT) {
            Instant answerBy = clock.instant().plusSeconds(3600L * properties.getCustomerAnswerHours());
            repository.moveMeal(meal.id(), meal.status(), MealStatus.REJECTED, answerBy);
            repository.recordEvent(request.id(), meal.id(), actor, actorRole, "MEAL_REJECTED", "{}");
        } else {
            repository.closeRequest(request.id(), RequestStatus.REJECTED, "CHEF_REJECTED");
            repository.recordEvent(request.id(), meal.id(), actor, actorRole, "REQUEST_REJECTED", "{}");
        }
    }

    /** Moves the request to READY_TO_PAY once every live meal is accepted. */
    void settle(UUID requestId) {
        List<MealRow> live = repository.liveMeals(requestId);
        if (live.isEmpty() || CustomPlanRules.settle(live) != RequestStatus.READY_TO_PAY) {
            return;
        }
        repository.markReadyToPay(requestId, clock.instant().plusSeconds(3600L * properties.getPayHours()));
        repository.recordEvent(requestId, null, null, "SYSTEM", "REQUEST_READY_TO_PAY", "{}");
    }

    private ChefPlanRequestResponse view(RequestRow row, UUID chef) {
        List<MealRow> own = ownLive(row.id(), chef);
        boolean waiting = row.status() == RequestStatus.WAITING;
        boolean open = waiting || row.status() == RequestStatus.READY_TO_PAY;
        List<MealRow> toAnswer = waiting ? own.stream().filter(m -> m.status() == MealStatus.WAITING_CHEF).toList() : List.of();
        String bucket = !open ? "CLOSED" : !toAnswer.isEmpty() ? "TO_ANSWER" : "WAITING_OTHERS";
        Instant answerBy = toAnswer.stream().map(MealRow::answerBy).filter(Objects::nonNull)
            .min(Comparator.naturalOrder()).orElse(null);
        int weeks = CustomPlanModels.weeks(row.billingPeriod());
        BigDecimal weekly = CustomPlanRules.weeklyPrice(own);
        return new ChefPlanRequestResponse(row.id(), bucket, row.status().name(), row.customerFirstName(), row.customerArea(),
            row.billingPeriod(), weeks, weekly, weekly.multiply(BigDecimal.valueOf(weeks)), answerBy,
            own.stream().map(requests::mealResponse).toList(), List.of());
    }

    private List<MealRow> ownLive(UUID requestId, UUID chef) {
        return repository.liveMeals(requestId).stream().filter(m -> m.chefIdentityId().equals(chef)).toList();
    }

    private MealRow ownMeal(UUID requestId, UUID mealId, CurrentUser chef) {
        MealRow meal = repository.findMeal(requestId, mealId).orElseThrow(CustomPlanChefService::notFound);
        if (!meal.chefIdentityId().equals(chef.identityId())) {
            throw notFound();
        }
        return meal;
    }

    private static void requireWaiting(RequestRow row) {
        if (row.status() != RequestStatus.WAITING) {
            throw ApiException.conflict("REQUEST_CLOSED", "This request is already closed");
        }
    }

    private static ApiException notFound() {
        return ApiException.notFound("PLAN_REQUEST_NOT_FOUND", "Plan request was not found");
    }

    private void requireChef(CurrentUser user) {
        properties.requireEnabled();
        if (user == null || !user.hasRole("CHEF")) {
            throw ApiException.forbidden("ROLE_NOT_ALLOWED", "User does not have the required role");
        }
    }
}
