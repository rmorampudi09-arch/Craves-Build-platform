package in.craves.subscription.custom;

import in.craves.subscription.custom.CustomPlanModels.ChefPlanRequestResponse;
import in.craves.subscription.custom.CustomPlanModels.MealRow;
import in.craves.subscription.custom.CustomPlanModels.MealStatus;
import in.craves.subscription.custom.CustomPlanModels.RejectOutcome;
import in.craves.subscription.custom.CustomPlanModels.RequestRow;
import in.craves.subscription.custom.CustomPlanModels.KitchenRef;
import in.craves.subscription.custom.CustomPlanModels.RequestStatus;
import in.craves.subscription.custom.CustomPlanModels.SlotState;
import in.craves.subscription.custom.CustomPlanModels.SuggestRequest;
import in.craves.subscription.custom.CustomPlanModels.WeekSlotResponse;
import in.craves.subscription.exception.ApiException;
import in.craves.subscription.security.CurrentUser;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.util.Comparator;
import java.util.List;
import java.util.ArrayList;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class CustomPlanChefService {
    private static final List<String> SLOTS = List.of("BREAKFAST", "LUNCH", "DINNER");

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

    public List<WeekSlotResponse> week(UUID requestId, UUID mealId, CurrentUser chef) {
        requireChef(chef);
        MealRow meal = ownMeal(requestId, mealId, chef);
        List<MealRow> live = repository.liveMeals(requestId);
        Set<UUID> open = repository.mealsInAnOpenSuggestion(requestId);
        List<WeekSlotResponse> out = new ArrayList<>();
        for (int day = 1; day <= 6; day++) {
            for (String slot : SLOTS) {
                SlotState state = CustomPlanRules.slotState(meal, live, open, day, slot);
                if (state == SlotState.FREE && !eligibility.hasRoom(chef.identityId(), meal.menuItemId(), day, slot, meal.quantity())) {
                    state = SlotState.TAKEN;
                }
                out.add(new WeekSlotResponse(day, slot, state.name()));
            }
        }
        return out;
    }

    @Transactional
    public ChefPlanRequestResponse suggest(UUID requestId, UUID mealId, SuggestRequest request, CurrentUser chef) {
        requireChef(chef);
        RequestRow row = repository.lockRequest(requestId).orElseThrow(CustomPlanChefService::notFound);
        MealRow meal = ownMeal(requestId, mealId, chef);
        requireWaiting(row);
        CustomPlanRules.requireMaySuggest(meal);
        UUID dish = request == null ? null : request.menuItemId();
        Integer day = request == null ? null : request.isoDayOfWeek();
        String slot = request == null ? null : request.mealSlotCode();
        if (dish == null && day == null && slot == null) {
            throw ApiException.badRequest("EMPTY_SUGGESTION", "Suggest another dish or another day and slot");
        }
        String note = request.note() == null || request.note().isBlank() ? null : request.note().trim();
        if (note != null && note.length() > 200) {
            throw ApiException.badRequest("NOTE_TOO_LONG", "The note can have at most 200 characters");
        }
        if ((day == null) != (slot == null) || (day != null && (day < 1 || day > 6 || !SLOTS.contains(slot)))) {
            throw ApiException.badRequest("INVALID_MEAL", "Choose a day from Monday to Saturday and breakfast, lunch or dinner");
        }
        KitchenRef kitchen = eligibility.kitchenOf(chef.identityId()).orElseThrow(() ->
            ApiException.conflict("CHEF_FULL", "Your kitchen is not active"));
        String name = null;
        BigDecimal price = null;
        if (dish != null) {
            if (dish.equals(meal.menuItemId())) {
                throw ApiException.badRequest("SAME_DISH", "Suggest a different dish");
            }
            var item = requests.sellable(dish, chef.identityId(), kitchen);
            name = item.itemName();
            price = item.price();
        }
        UUID effectiveDish = dish != null ? dish : meal.menuItemId();
        if (day != null) {
            SlotState state = CustomPlanRules.slotState(meal, repository.liveMeals(requestId),
                repository.mealsInAnOpenSuggestion(requestId), day, slot);
            // Task 8 routes SWAPPABLE to the swap flow here.
            boolean free = state == SlotState.FREE
                && eligibility.hasRoom(chef.identityId(), effectiveDish, day, slot, meal.quantity());
            if (!free) {
                throw ApiException.conflict("SLOT_NOT_AVAILABLE", "That day and slot is not free");
            }
        } else if (!eligibility.hasRoom(chef.identityId(), effectiveDish, meal.isoDayOfWeek(), meal.mealSlotCode(), meal.quantity())) {
            throw ApiException.conflict("CHEF_FULL", "No room left for this dish on this day");
        }
        repository.insertSuggestion(mealId, dish, name, price, day, slot, null, note);
        repository.markSuggestionUsed(mealId);
        Instant answerBy = clock.instant().plusSeconds(3600L * properties.getCustomerAnswerHours());
        if (!repository.moveMeal(mealId, MealStatus.WAITING_CHEF, MealStatus.SUGGESTED, answerBy)) {
            throw ApiException.conflict("MEAL_ALREADY_ANSWERED", "This meal has already been answered");
        }
        repository.recordEvent(requestId, mealId, chef.identityId(), "CHEF", "MEAL_SUGGESTED", "{}");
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

    /** Lives in the request service so the customer side can settle too; the event is recorded only when this call won. */
    void settle(UUID requestId) {
        requests.settle(requestId);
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
