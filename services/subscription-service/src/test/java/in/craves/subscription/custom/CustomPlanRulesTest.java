package in.craves.subscription.custom;

import static in.craves.subscription.custom.CustomPlanModels.MealStatus.*;
import static org.junit.jupiter.api.Assertions.*;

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
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.function.Executable;

class CustomPlanRulesTest {
    private static final UUID CHEF_A = UUID.randomUUID();
    private static final UUID CHEF_B = UUID.randomUUID();

    private static MealRow meal(MealStatus status, UUID chef, int day, String slot, String price, int qty,
                                boolean replacementUsed, boolean suggestionUsed) {
        return new MealRow(UUID.randomUUID(), UUID.randomUUID(), day, slot, chef, UUID.randomUUID(), "K",
                UUID.randomUUID(), "Dish", qty, new BigDecimal(price), status, null, replacementUsed, suggestionUsed);
    }

    private static MealRow meal(MealStatus status) {
        return meal(status, CHEF_A, 1, "LUNCH", "100.00", 1, false, false);
    }

    private static MealRow at(MealStatus status, UUID chef, int day, String slot) {
        return meal(status, chef, day, slot, "100.00", 1, false, false);
    }

    private static String code(Executable e) {
        return assertThrows(ApiException.class, e).getCode();
    }

    @Test void allAcceptedIsReadyToPay() {
        assertEquals(RequestStatus.READY_TO_PAY, CustomPlanRules.settle(List.of(meal(ACCEPTED), meal(ACCEPTED))));
    }

    @Test void oneWaitingKeepsTheRequestWaiting() {
        assertEquals(RequestStatus.WAITING, CustomPlanRules.settle(List.of(meal(ACCEPTED), meal(WAITING_CHEF))));
    }

    @Test void firstRejectAsksForAReplacement() {
        assertEquals(RejectOutcome.AWAIT_REPLACEMENT, CustomPlanRules.onChefReject(meal(WAITING_CHEF)));
    }

    @Test void rejectAfterReplacementEndsTheRequest() {
        MealRow m = meal(WAITING_CHEF, CHEF_A, 1, "LUNCH", "100.00", 1, true, false);
        assertEquals(RejectOutcome.REJECT_REQUEST, CustomPlanRules.onChefReject(m));
    }

    @Test void aSecondSuggestionIsRefused() {
        MealRow m = meal(WAITING_CHEF, CHEF_A, 1, "LUNCH", "100.00", 1, false, true);
        assertEquals("SUGGESTION_ALREADY_USED", code(() -> CustomPlanRules.requireMaySuggest(m)));
    }

    @Test void anAnsweredMealCannotBeAnsweredAgain() {
        assertEquals("MEAL_ALREADY_ANSWERED", code(() -> CustomPlanRules.requireChefMayAnswer(meal(ACCEPTED), false)));
        assertEquals("SWAP_QUESTION_OPEN", code(() -> CustomPlanRules.requireChefMayAnswer(meal(WAITING_CHEF), true)));
    }

    @Test void aSuggestedMealMayBeReplacedOnce() {
        assertDoesNotThrow(() -> CustomPlanRules.requireMayReplace(meal(SUGGESTED)));
        MealRow used = meal(SUGGESTED, CHEF_A, 1, "LUNCH", "100.00", 1, true, false);
        assertEquals("REPLACEMENT_ALREADY_USED", code(() -> CustomPlanRules.requireMayReplace(used)));
        assertEquals("MEAL_NOT_REPLACEABLE", code(() -> CustomPlanRules.requireMayReplace(meal(ACCEPTED))));
    }

    @Test void gridStates() {
        MealRow asking = at(WAITING_CHEF, CHEF_A, 1, "LUNCH");
        MealRow mine = at(ACCEPTED, CHEF_A, 2, "LUNCH");
        MealRow accepted = at(ACCEPTED, CHEF_B, 3, "LUNCH");
        MealRow waiting = at(WAITING_CHEF, CHEF_B, 4, "LUNCH");
        MealRow rejected = at(REJECTED, CHEF_B, 5, "LUNCH");
        MealRow inSuggestion = at(ACCEPTED, CHEF_B, 6, "LUNCH");
        List<MealRow> live = List.of(asking, mine, accepted, waiting, rejected, inSuggestion);
        Set<UUID> open = Set.of(inSuggestion.id());
        assertEquals(SlotState.CURRENT, CustomPlanRules.slotState(asking, live, open, 1, "LUNCH"));
        assertEquals(SlotState.YOURS, CustomPlanRules.slotState(asking, live, open, 2, "LUNCH"));
        assertEquals(SlotState.FREE, CustomPlanRules.slotState(asking, live, open, 1, "DINNER"));
        assertEquals(SlotState.SWAPPABLE, CustomPlanRules.slotState(asking, live, open, 3, "LUNCH"));
        assertEquals(SlotState.SWAPPABLE, CustomPlanRules.slotState(asking, live, open, 4, "LUNCH"));
        assertEquals(SlotState.TAKEN, CustomPlanRules.slotState(asking, live, open, 5, "LUNCH"));
        assertEquals(SlotState.TAKEN, CustomPlanRules.slotState(asking, live, open, 6, "LUNCH"));
    }

    @Test void overdueMapsEachWaitingStatus() {
        assertEquals(OverdueAction.CHEF_TIMEOUT, CustomPlanRules.onOverdue(meal(WAITING_CHEF)));
        assertEquals(OverdueAction.CUSTOMER_TIMEOUT, CustomPlanRules.onOverdue(meal(SUGGESTED)));
        assertEquals(OverdueAction.SWAP_TIMEOUT, CustomPlanRules.onOverdue(meal(SWAP_ASKED)));
        assertEquals(OverdueAction.REPLACEMENT_TIMEOUT, CustomPlanRules.onOverdue(meal(REJECTED)));
        assertThrows(IllegalStateException.class, () -> CustomPlanRules.onOverdue(meal(ACCEPTED)));
    }

    @Test void priceIsDishTimesQuantityTimesWeeks() {
        List<MealRow> meals = List.of(
                meal(ACCEPTED, CHEF_A, 1, "LUNCH", "140.00", 1, false, false),
                meal(ACCEPTED, CHEF_A, 2, "LUNCH", "160.00", 2, false, false));
        assertEquals(new BigDecimal("460.00"), CustomPlanRules.weeklyPrice(meals));
        assertEquals(new BigDecimal("920.00"), CustomPlanRules.totalPrice(meals, "FORTNIGHTLY"));
    }

    @Test void weeksPerLength() {
        assertEquals(1, CustomPlanModels.weeks("WEEKLY"));
        assertEquals(2, CustomPlanModels.weeks("FORTNIGHTLY"));
        assertEquals(4, CustomPlanModels.weeks("MONTHLY"));
        assertThrows(IllegalArgumentException.class, () -> CustomPlanModels.weeks("DAILY"));
    }
}
