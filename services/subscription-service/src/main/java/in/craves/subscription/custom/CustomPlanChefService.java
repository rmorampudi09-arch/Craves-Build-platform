package in.craves.subscription.custom;

import in.craves.subscription.custom.CustomPlanModels.ChefPlanRequestResponse;
import in.craves.subscription.custom.CustomPlanModels.MealRow;
import in.craves.subscription.custom.CustomPlanModels.MealStatus;
import in.craves.subscription.custom.CustomPlanModels.RejectOutcome;
import in.craves.subscription.custom.CustomPlanModels.RequestRow;
import in.craves.subscription.custom.CustomPlanModels.KitchenRef;
import in.craves.subscription.custom.CustomPlanModels.RequestStatus;
import in.craves.subscription.custom.CustomPlanModels.SlotState;
import in.craves.subscription.custom.CustomPlanModels.MealResponse;
import in.craves.subscription.custom.CustomPlanModels.SuggestRequest;
import in.craves.subscription.custom.CustomPlanModels.SuggestionAnswerRequest;
import in.craves.subscription.custom.CustomPlanModels.SuggestionResponse;
import in.craves.subscription.custom.CustomPlanModels.SuggestionRow;
import in.craves.subscription.custom.CustomPlanModels.SwapQuestionResponse;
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
import java.util.stream.Stream;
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
    private final CustomPlanSwapService swaps;
    private final CustomPlanNotifier notifier;
    private final Clock clock;

    @Autowired
    public CustomPlanChefService(CustomPlanProperties properties, CustomPlanRepository repository,
                                 CustomPlanEligibility eligibility, CustomPlanRequestService requests,
                                 CustomPlanSwapService swaps, CustomPlanNotifier notifier) {
        this(properties, repository, eligibility, requests, swaps, notifier, Clock.systemUTC());
    }

    CustomPlanChefService(CustomPlanProperties properties, CustomPlanRepository repository,
                          CustomPlanEligibility eligibility, CustomPlanRequestService requests,
                          CustomPlanSwapService swaps, CustomPlanNotifier notifier, Clock clock) {
        this.properties = properties;
        this.repository = repository;
        this.eligibility = eligibility;
        this.requests = requests;
        this.swaps = swaps;
        this.notifier = notifier;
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
        CustomPlanRules.requireChefMayAnswer(meal, swapWaitingFor(meal));
        requireInTime(meal);
        KitchenRef kitchen = activeKitchen(chef);
        try {
            requests.sellable(meal.menuItemId(), chef.identityId(), kitchen);
        } catch (ApiException e) {
            if ("DISH_NOT_AVAILABLE".equals(e.getCode())) {
                throw ApiException.conflict("DISH_NOT_AVAILABLE", "This dish is not on sale now. Suggest another dish or reject.");
            }
            throw e;
        }
        if (!eligibility.hasRoom(chef.identityId(), meal.menuItemId(), meal.isoDayOfWeek(), meal.mealSlotCode(), meal.quantity())) {
            throw ApiException.conflict("CHEF_FULL", "No room left for this meal. Suggest another day or reject.");
        }
        if (!repository.moveMeal(meal.id(), MealStatus.WAITING_CHEF, MealStatus.ACCEPTED, null)) {
            throw ApiException.conflict("MEAL_ALREADY_ANSWERED", "This meal has already been answered");
        }
        repository.recordEvent(requestId, meal.id(), chef.identityId(), "CHEF", "MEAL_ACCEPTED", "{}");
        notifier.mealAccepted(requestId, row.customerIdentityId(), meal.id(), meal.kitchenName());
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
                if ((state == SlotState.FREE || state == SlotState.SWAPPABLE) && !eligibility.hasRoom(chef.identityId(), meal.menuItemId(), day, slot, meal.quantity())) {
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
        CustomPlanRules.requireChefMayAnswer(meal, swapWaitingFor(meal));
        requireInTime(meal);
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
        KitchenRef kitchen = activeKitchen(chef);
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
            List<MealRow> live = repository.liveMeals(requestId);
            SlotState state = CustomPlanRules.slotState(meal, live, repository.mealsInAnOpenSuggestion(requestId), day, slot);
            if (state == SlotState.SWAPPABLE) {
                MealRow target = live.stream()
                    .filter(m -> m.isoDayOfWeek() == day && m.mealSlotCode().equals(slot)).findFirst().orElseThrow();
                swaps.propose(row, meal, target, dish, name, price, note);
                notifier.needsYourAnswer(requestId, row.customerIdentityId(), meal.id(), meal.kitchenName());
                return view(repository.findRequest(requestId).orElse(row), chef.identityId());
            }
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
        notifier.needsYourAnswer(requestId, row.customerIdentityId(), mealId, meal.kitchenName());
        return view(repository.findRequest(requestId).orElse(row), chef.identityId());
    }

    @Transactional
    public ChefPlanRequestResponse reject(UUID requestId, UUID mealId, CurrentUser chef) {
        requireChef(chef);
        RequestRow row = repository.lockRequest(requestId).orElseThrow(CustomPlanChefService::notFound);
        MealRow meal = ownMeal(requestId, mealId, chef);
        requireWaiting(row);
        CustomPlanRules.requireChefMayAnswer(meal, swapWaitingFor(meal));
        chefRejected(row, meal, chef.identityId(), "CHEF");
        return view(repository.findRequest(requestId).orElse(row), chef.identityId());
    }

    /** Reused by later tasks (timeouts, refused swaps); actor is null when the system acts. */
    void chefRejected(RequestRow request, MealRow meal, UUID actor, String actorRole) {
        chefRejected(request, meal, actor, actorRole, "{}");
    }

    void chefRejected(RequestRow request, MealRow meal, UUID actor, String actorRole, String detailJson) {
        if (CustomPlanRules.onChefReject(meal) == RejectOutcome.AWAIT_REPLACEMENT) {
            Instant answerBy = clock.instant().plusSeconds(3600L * properties.getCustomerAnswerHours());
            repository.moveMeal(meal.id(), meal.status(), MealStatus.REJECTED, answerBy);
            repository.recordEvent(request.id(), meal.id(), actor, actorRole, "MEAL_REJECTED", detailJson);
            notifier.chefSaidNo(request.id(), request.customerIdentityId(), meal.id(), meal.kitchenName());
        } else {
            boolean closed = repository.closeRequest(request.id(), RequestStatus.REJECTED, "CHEF_REJECTED");
            repository.recordEvent(request.id(), meal.id(), actor, actorRole, "REQUEST_REJECTED", detailJson);
            if (closed) {
                notifier.requestClosed(request.id(), request.customerIdentityId(), "CUSTOMER", "CHEF_REJECTED");
                repository.chefsOf(request.id()).forEach(chef -> notifier.requestClosed(request.id(), chef, "CHEF", "CHEF_REJECTED"));
            }
        }
        swaps.targetChanged(request, meal);
    }

    @Transactional
    public ChefPlanRequestResponse answerSwap(UUID requestId, UUID suggestionId, SuggestionAnswerRequest request, CurrentUser chef) {
        requireChef(chef);
        RequestRow row = repository.lockRequest(requestId).orElseThrow(CustomPlanChefService::notFound);
        SuggestionRow swap = repository.findSuggestion(requestId, suggestionId).orElseThrow(CustomPlanChefService::notFound);
        requireWaiting(row);
        String answer = request == null ? null : request.answer();
        if (!"YES".equals(answer) && !"NO".equals(answer)) {
            throw ApiException.badRequest("INVALID_ANSWER", "Answer YES or NO");
        }
        boolean yes = "YES".equals(answer);
        if (swaps.otherChefAnswered(row, swap, yes, chef.identityId())) {
            settle(requestId);
        }
        return view(repository.findRequest(requestId).orElse(row), chef.identityId());
    }

    /**
     * The sweep answers "no" for a silent chef; until it runs, a late accept or suggestion gets the answer it would get afterwards.
     * A late reject is let through: it is the sweep's own outcome.
     */
    private void requireInTime(MealRow meal) {
        if (CustomPlanRules.overdue(meal, clock.instant())) {
            throw ApiException.conflict("MEAL_ALREADY_ANSWERED", "The time to answer this meal has passed");
        }
    }

    private KitchenRef activeKitchen(CurrentUser chef) {
        return eligibility.kitchenOf(chef.identityId()).orElseThrow(() ->
            ApiException.conflict("KITCHEN_NOT_ACTIVE", "Your kitchen is not active"));
    }

    private boolean swapWaitingFor(MealRow meal) {
        return repository.openSwapTargeting(meal.id()).filter(s -> "WAITING_OTHER_CHEF".equals(s.status())).isPresent();
    }

    /** Lives in the request service so the customer side can settle too; the event is recorded only when this call won. */
    void settle(UUID requestId) {
        requests.settle(requestId);
    }

    private ChefPlanRequestResponse view(RequestRow row, UUID chef) {
        List<MealRow> live = repository.liveMeals(row.id());
        List<MealRow> own = live.stream().filter(m -> m.chefIdentityId().equals(chef)).toList();
        boolean waiting = row.status() == RequestStatus.WAITING;
        boolean open = waiting || row.status() == RequestStatus.READY_TO_PAY;
        List<MealRow> toAnswer = waiting ? own.stream().filter(m -> m.status() == MealStatus.WAITING_CHEF).toList() : List.of();
        List<SwapQuestionResponse> questions = new ArrayList<>();
        if (waiting) {
            for (MealRow m : own) {
                repository.openSwapTargeting(m.id()).filter(s -> "WAITING_OTHER_CHEF".equals(s.status()))
                    .flatMap(s -> live.stream().filter(a -> a.id().equals(s.mealId())).findFirst()
                        .map(a -> new SwapQuestionResponse(s.id(), m.id(), m.isoDayOfWeek(), m.mealSlotCode(),
                            a.isoDayOfWeek(), a.mealSlotCode(), a.answerBy())))
                    .ifPresent(questions::add);
            }
        }
        // a chef whose only meal was replaced is done with this request
        String bucket = !open || own.isEmpty() ? "CLOSED" : !toAnswer.isEmpty() || !questions.isEmpty() ? "TO_ANSWER" : "WAITING_OTHERS";
        Instant answerBy = Stream.concat(toAnswer.stream().map(MealRow::answerBy), questions.stream().map(SwapQuestionResponse::answerBy))
            .filter(Objects::nonNull).min(Comparator.naturalOrder()).orElse(null);
        int weeks = CustomPlanModels.weeks(row.billingPeriod());
        BigDecimal weekly = CustomPlanRules.weeklyPrice(own);
        return new ChefPlanRequestResponse(row.id(), bucket, row.status().name(), row.customerFirstName(), row.customerArea(),
            row.billingPeriod(), weeks, weekly, weekly.multiply(BigDecimal.valueOf(weeks)), answerBy,
            own.stream().map(m -> withoutSwapTarget(requests.mealResponse(m))).toList(), questions);
    }

    /** The swap target is another chef's meal id, so a chef never sees it. */
    private static MealResponse withoutSwapTarget(MealResponse m) {
        SuggestionResponse s = m.suggestion();
        if (s == null || s.swapWithMealId() == null) {
            return m;
        }
        return new MealResponse(m.id(), m.isoDayOfWeek(), m.mealSlotCode(), m.chefIdentityId(), m.kitchenId(), m.kitchenName(),
            m.menuItemId(), m.itemName(), m.quantity(), m.unitPrice(), m.status(), m.answerBy(), m.replacementUsed(),
            new SuggestionResponse(s.id(), s.kind(), s.menuItemId(), s.itemName(), s.unitPrice(), s.isoDayOfWeek(),
                s.mealSlotCode(), null, s.note(), s.status()));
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
