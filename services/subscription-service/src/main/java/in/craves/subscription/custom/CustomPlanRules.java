package in.craves.subscription.custom;

import in.craves.subscription.custom.CustomPlanModels.MealRow;
import in.craves.subscription.custom.CustomPlanModels.MealStatus;
import in.craves.subscription.custom.CustomPlanModels.OverdueAction;
import in.craves.subscription.custom.CustomPlanModels.RejectOutcome;
import in.craves.subscription.custom.CustomPlanModels.RequestStatus;
import in.craves.subscription.custom.CustomPlanModels.SlotState;
import in.craves.subscription.exception.ApiException;
import java.math.BigDecimal;
import java.util.List;
import java.util.Set;
import java.util.UUID;

public final class CustomPlanRules {
    private CustomPlanRules() {}

    public static RequestStatus settle(List<MealRow> liveMeals) {
        return liveMeals.stream().allMatch(m -> m.status() == MealStatus.ACCEPTED)
                ? RequestStatus.READY_TO_PAY : RequestStatus.WAITING;
    }

    public static void requireChefMayAnswer(MealRow meal, boolean incomingSwapWaitingForThisChef) {
        if (meal.status() != MealStatus.WAITING_CHEF) {
            throw ApiException.conflict("MEAL_ALREADY_ANSWERED", "This meal has already been answered");
        }
        if (incomingSwapWaitingForThisChef) {
            throw ApiException.conflict("SWAP_QUESTION_OPEN", "Answer the swap question for this slot first");
        }
    }

    public static void requireMaySuggest(MealRow meal) {
        requireChefMayAnswer(meal, false);
        if (meal.suggestionUsed()) {
            throw ApiException.conflict("SUGGESTION_ALREADY_USED", "You can suggest once for this meal");
        }
    }

    public static RejectOutcome onChefReject(MealRow meal) {
        return meal.replacementUsed() ? RejectOutcome.REJECT_REQUEST : RejectOutcome.AWAIT_REPLACEMENT;
    }

    public static void requireMayReplace(MealRow meal) {
        if (meal.status() != MealStatus.REJECTED && meal.status() != MealStatus.SUGGESTED) {
            throw ApiException.conflict("MEAL_NOT_REPLACEABLE", "This meal cannot be replaced now");
        }
        if (meal.replacementUsed()) {
            throw ApiException.conflict("REPLACEMENT_ALREADY_USED", "You can replace this meal once");
        }
    }

    public static SlotState slotState(MealRow asking, List<MealRow> liveMeals, Set<UUID> mealsInAnOpenSuggestion,
                                      int isoDayOfWeek, String mealSlotCode) {
        if (asking.isoDayOfWeek() == isoDayOfWeek && asking.mealSlotCode().equals(mealSlotCode)) {
            return SlotState.CURRENT;
        }
        MealRow there = liveMeals.stream()
                .filter(m -> m.isoDayOfWeek() == isoDayOfWeek && m.mealSlotCode().equals(mealSlotCode))
                .findFirst().orElse(null);
        if (there == null) {
            return SlotState.FREE;
        }
        if (there.chefIdentityId().equals(asking.chefIdentityId())) {
            return SlotState.YOURS;
        }
        boolean open = there.status() == MealStatus.WAITING_CHEF || there.status() == MealStatus.ACCEPTED;
        return open && !mealsInAnOpenSuggestion.contains(there.id()) ? SlotState.SWAPPABLE : SlotState.TAKEN;
    }

    /** The same boundary the deadline sweep uses: a meal is overdue from the instant of its answer_by. */
    public static boolean overdue(MealRow meal, java.time.Instant now) {
        return meal.answerBy() != null && !meal.answerBy().isAfter(now);
    }

    public static OverdueAction onOverdue(MealRow meal) {
        return switch (meal.status()) {
            case WAITING_CHEF -> OverdueAction.CHEF_TIMEOUT;
            case SUGGESTED -> OverdueAction.CUSTOMER_TIMEOUT;
            case SWAP_ASKED -> OverdueAction.SWAP_TIMEOUT;
            case REJECTED -> OverdueAction.REPLACEMENT_TIMEOUT;
            default -> throw new IllegalStateException("Meal is not waiting: " + meal.status());
        };
    }

    public static BigDecimal weeklyPrice(List<MealRow> liveMeals) {
        return liveMeals.stream()
                .map(m -> m.unitPrice().multiply(BigDecimal.valueOf(m.quantity())))
                .reduce(BigDecimal.ZERO, BigDecimal::add)
                .setScale(2);
    }

    public static BigDecimal totalPrice(List<MealRow> liveMeals, String billingPeriod) {
        return weeklyPrice(liveMeals).multiply(BigDecimal.valueOf(CustomPlanModels.weeks(billingPeriod)));
    }
}
