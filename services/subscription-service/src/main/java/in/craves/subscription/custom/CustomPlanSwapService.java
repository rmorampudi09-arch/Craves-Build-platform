package in.craves.subscription.custom;

import in.craves.subscription.custom.CustomPlanModels.MealRow;
import in.craves.subscription.custom.CustomPlanModels.MealStatus;
import in.craves.subscription.custom.CustomPlanModels.RequestRow;
import in.craves.subscription.custom.CustomPlanModels.SuggestionRow;
import in.craves.subscription.exception.ApiException;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/**
 * A chef asks for a slot another chef holds: the customer agrees first, then the other chef answers.
 * Every method runs inside the caller's transaction with the request row already locked.
 * Settling after a "yes" is the caller's job (settle lives in CustomPlanRequestService, which depends on this class).
 */
@Service
public class CustomPlanSwapService {
    private static final String WAITING_CUSTOMER = "WAITING_CUSTOMER";
    private static final String WAITING_OTHER_CHEF = "WAITING_OTHER_CHEF";

    private final CustomPlanRepository repository;
    private final CustomPlanEligibility eligibility;
    private final CustomPlanProperties properties;
    private final CustomPlanNotifier notifier;
    private final Clock clock;

    @Autowired
    public CustomPlanSwapService(CustomPlanRepository repository, CustomPlanEligibility eligibility,
                                 CustomPlanProperties properties, CustomPlanNotifier notifier) {
        this(repository, eligibility, properties, notifier, Clock.systemUTC());
    }

    CustomPlanSwapService(CustomPlanRepository repository, CustomPlanEligibility eligibility,
                          CustomPlanProperties properties, CustomPlanNotifier notifier, Clock clock) {
        this.repository = repository;
        this.eligibility = eligibility;
        this.properties = properties;
        this.notifier = notifier;
        this.clock = clock;
    }

    UUID propose(RequestRow request, MealRow asking, MealRow target, UUID suggestedMenuItemId, String itemName,
                 BigDecimal unitPrice, String note) {
        UUID dish = suggestedMenuItemId != null ? suggestedMenuItemId : asking.menuItemId();
        if (!eligibility.hasRoom(asking.chefIdentityId(), dish, target.isoDayOfWeek(), target.mealSlotCode(), asking.quantity())) {
            throw ApiException.conflict("SLOT_NOT_AVAILABLE", "That day and slot is not free");
        }
        UUID id = repository.insertSuggestion(asking.id(), suggestedMenuItemId, itemName, unitPrice, target.isoDayOfWeek(),
            target.mealSlotCode(), target.id(), note);
        repository.markSuggestionUsed(asking.id());
        Instant answerBy = clock.instant().plusSeconds(3600L * properties.getCustomerAnswerHours());
        if (!repository.moveMeal(asking.id(), MealStatus.WAITING_CHEF, MealStatus.SUGGESTED, answerBy)) {
            throw ApiException.conflict("MEAL_ALREADY_ANSWERED", "This meal has already been answered");
        }
        repository.recordEvent(request.id(), asking.id(), asking.chefIdentityId(), "CHEF", "SWAP_PROPOSED", "{}");
        return id;
    }

    void customerAnswered(RequestRow request, MealRow asking, SuggestionRow swap, boolean agreed) {
        if (!agreed) {
            declined(request, asking, swap);
            return;
        }
        MealRow target = repository.findMeal(request.id(), swap.swapWithMealId()).orElse(null);
        if (target == null || !swappable(target) || target.isoDayOfWeek() != swap.isoDayOfWeek()
            || !target.mealSlotCode().equals(swap.mealSlotCode())) {
            declined(request, asking, swap);
            return;
        }
        Instant answerBy = chefDeadline();
        if (!repository.moveSuggestion(swap.id(), WAITING_CUSTOMER, WAITING_OTHER_CHEF)
            || !repository.moveMeal(asking.id(), MealStatus.SUGGESTED, MealStatus.SWAP_ASKED, answerBy)) {
            throw ApiException.conflict("NO_OPEN_SUGGESTION", "There is no suggestion to answer for this meal");
        }
        if (target.status() == MealStatus.WAITING_CHEF) {
            repository.moveMeal(target.id(), MealStatus.WAITING_CHEF, MealStatus.WAITING_CHEF, answerBy);
        }
        repository.recordEvent(request.id(), asking.id(), request.customerIdentityId(), "CUSTOMER", "SWAP_AGREED", "{}");
        notifier.swapQuestion(request.id(), target.chefIdentityId(), swap.id(), request.customerFirstName());
    }

    /** True only when the slots were exchanged. */
    boolean otherChefAnswered(RequestRow request, SuggestionRow swap, boolean yes, UUID otherChef) {
        MealRow target = swap.swapWithMealId() == null ? null
            : repository.findMeal(request.id(), swap.swapWithMealId()).orElse(null);
        if (target == null || !target.chefIdentityId().equals(otherChef)) {
            throw ApiException.notFound("PLAN_REQUEST_NOT_FOUND", "Plan request was not found");
        }
        MealRow asking = repository.findMeal(request.id(), swap.mealId()).orElse(null);
        if (!WAITING_OTHER_CHEF.equals(swap.status()) || asking == null || asking.status() != MealStatus.SWAP_ASKED) {
            throw ApiException.conflict("NO_OPEN_SUGGESTION", "There is no swap question to answer");
        }
        if (!yes) {
            declined(request, asking, swap);
            if (target.status() == MealStatus.WAITING_CHEF) {
                repository.moveMeal(target.id(), MealStatus.WAITING_CHEF, MealStatus.WAITING_CHEF, chefDeadline());
                notifier.answerNeeded(request.id(), target.chefIdentityId(), target.id(), request.customerFirstName());
            }
            return false;
        }
        // A late "no" above is what the sweep does for a silent chef; a late "yes" gets the answer it would get after the sweep.
        if (CustomPlanRules.overdue(asking, clock.instant())) {
            throw ApiException.conflict("NO_OPEN_SUGGESTION", "The time to answer this swap question has passed");
        }
        if (!swappable(target) || target.isoDayOfWeek() != swap.isoDayOfWeek() || !target.mealSlotCode().equals(swap.mealSlotCode())) {
            declined(request, asking, swap);
            return false;
        }
        if (!eligibility.hasRoom(otherChef, target.menuItemId(), asking.isoDayOfWeek(), asking.mealSlotCode(), target.quantity())) {
            throw ApiException.conflict("CHEF_FULL", "No room left for your meal on that day and slot");
        }
        repository.applySlot(asking.id(), target.isoDayOfWeek(), target.mealSlotCode());
        repository.applySlot(target.id(), asking.isoDayOfWeek(), asking.mealSlotCode());
        if (swap.menuItemId() != null) {
            repository.applyDish(asking.id(), swap.menuItemId(), swap.itemName(), swap.unitPrice());
        }
        repository.moveMeal(asking.id(), MealStatus.SWAP_ASKED, MealStatus.ACCEPTED, null);
        if (target.status() == MealStatus.WAITING_CHEF) {
            repository.moveMeal(target.id(), MealStatus.WAITING_CHEF, MealStatus.ACCEPTED, null);
        }
        repository.moveSuggestion(swap.id(), WAITING_OTHER_CHEF, "ACCEPTED");
        repository.recordEvent(request.id(), asking.id(), otherChef, "CHEF", "SWAP_ACCEPTED", "{}");
        repository.recordEvent(request.id(), target.id(), otherChef, "CHEF", "SWAP_ACCEPTED", "{}");
        notifier.mealAccepted(request.id(), request.customerIdentityId(), asking.id(), asking.kitchenName());
        return true;
    }

    /** No-op when the swap is already closed. */
    void declined(RequestRow request, MealRow asking, SuggestionRow swap) {
        boolean open = WAITING_CUSTOMER.equals(swap.status()) || WAITING_OTHER_CHEF.equals(swap.status());
        if (!open || !repository.moveSuggestion(swap.id(), swap.status(), "DECLINED")) {
            return;
        }
        if (asking.status() == MealStatus.SUGGESTED || asking.status() == MealStatus.SWAP_ASKED) {
            repository.moveMeal(asking.id(), asking.status(), MealStatus.WAITING_CHEF, chefDeadline());
            notifier.answerNeeded(request.id(), asking.chefIdentityId(), asking.id(), request.customerFirstName());
        }
        repository.recordEvent(request.id(), asking.id(), null, "SYSTEM", "SWAP_DECLINED", "{}");
    }

    /** Call after a meal left WAITING_CHEF/ACCEPTED; declines the open swap aimed at it, if any. */
    void targetChanged(RequestRow request, MealRow target) {
        repository.openSwapTargeting(target.id()).ifPresent(swap ->
            repository.findMeal(request.id(), swap.mealId()).ifPresent(asking -> declined(request, asking, swap)));
    }

    private static boolean swappable(MealRow meal) {
        return meal.status() == MealStatus.WAITING_CHEF || meal.status() == MealStatus.ACCEPTED;
    }

    private Instant chefDeadline() {
        return clock.instant().plusSeconds(3600L * properties.getChefAnswerHours());
    }
}
