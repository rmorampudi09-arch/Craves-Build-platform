package in.craves.subscription.custom;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import in.craves.subscription.custom.CustomPlanModels.ChefPlanRequestResponse;
import in.craves.subscription.custom.CustomPlanModels.KitchenRef;
import in.craves.subscription.custom.CustomPlanModels.MealRow;
import in.craves.subscription.custom.CustomPlanModels.MealStatus;
import in.craves.subscription.custom.CustomPlanModels.PlanRequestResponse;
import in.craves.subscription.custom.CustomPlanModels.RequestRow;
import in.craves.subscription.custom.CustomPlanModels.RequestStatus;
import in.craves.subscription.custom.CustomPlanModels.SuggestRequest;
import in.craves.subscription.custom.CustomPlanModels.SuggestionAnswerRequest;
import in.craves.subscription.custom.CustomPlanModels.SuggestionRow;
import in.craves.subscription.custom.CustomPlanModels.SwapQuestionResponse;
import in.craves.subscription.exception.ApiException;
import in.craves.subscription.repository.SubscriptionRepository;
import in.craves.subscription.schedule.PlanCatalogClient;
import in.craves.subscription.schedule.PlanCatalogClient.MenuItem;
import in.craves.subscription.security.CurrentUser;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class CustomPlanSwapServiceTest {
    private static final Instant NOW = Instant.parse("2026-12-01T06:00:00Z");
    private static final Instant CHEF_DEADLINE = NOW.plusSeconds(12 * 3600);
    private static final Instant CUSTOMER_DEADLINE = NOW.plusSeconds(24 * 3600);
    private static final UUID CUSTOMER = UUID.randomUUID();
    private static final UUID CHEF_A = UUID.randomUUID();
    private static final UUID CHEF_B = UUID.randomUUID();
    private static final UUID REQUEST = UUID.randomUUID();
    private static final CurrentUser A = new CurrentUser(CHEF_A, "uid-a", "+911", List.of("CHEF"));
    private static final CurrentUser B = new CurrentUser(CHEF_B, "uid-b", "+912", List.of("CHEF"));
    private static final CurrentUser CUST = new CurrentUser(CUSTOMER, "uid-c", "+913", List.of("CUSTOMER"));
    private static final RequestRow ROW = new RequestRow(REQUEST, CUSTOMER, "Asha", "Indiranagar", UUID.randomUUID(), "WEEKLY",
        RequestStatus.WAITING, null, "INR", null, NOW);

    private final CustomPlanProperties properties = new CustomPlanProperties();
    private final CustomPlanRepository repository = mock(CustomPlanRepository.class);
    private final CustomPlanEligibility eligibility = mock(CustomPlanEligibility.class);
    private final PlanCatalogClient catalog = mock(PlanCatalogClient.class);
    private final SubscriptionRepository subscriptions = mock(SubscriptionRepository.class);
    private final CustomPlanNotifier notifier = mock(CustomPlanNotifier.class);
    private CustomPlanSwapService swaps;
    private CustomPlanRequestService requests;
    private CustomPlanChefService chefs;

    @BeforeEach
    void setUp() {
        properties.setEnabled(true);
        properties.setChefAnswerHours(12);
        properties.setCustomerAnswerHours(24);
        properties.setPayHours(48);
        Clock clock = Clock.fixed(NOW, ZoneOffset.UTC);
        swaps = new CustomPlanSwapService(repository, eligibility, properties, notifier, clock);
        requests = new CustomPlanRequestService(properties, repository, eligibility, catalog, subscriptions, swaps, notifier, clock);
        chefs = new CustomPlanChefService(properties, repository, eligibility, requests, swaps, notifier, clock);
        when(repository.lockRequest(REQUEST)).thenReturn(Optional.of(ROW));
        when(repository.findRequest(REQUEST)).thenReturn(Optional.of(ROW));
        when(eligibility.kitchenOf(CHEF_A)).thenReturn(Optional.of(new KitchenRef(UUID.randomUUID(), "A's", CHEF_A)));
        when(eligibility.kitchenOf(CHEF_B)).thenReturn(Optional.of(new KitchenRef(UUID.randomUUID(), "B's", CHEF_B)));
        when(eligibility.hasRoom(any(), any(), anyInt(), anyString(), anyInt())).thenReturn(true);
        when(repository.moveMeal(any(), any(), any(), any())).thenReturn(true);
        when(repository.moveSuggestion(any(), anyString(), anyString())).thenReturn(true);
    }

    private static MealRow meal(UUID chef, int day, MealStatus status, Instant answerBy) {
        return new MealRow(UUID.randomUUID(), REQUEST, day, "LUNCH", chef, UUID.randomUUID(), "K", UUID.randomUUID(),
            "Dish", 2, new BigDecimal("100.00"), status, answerBy, false, false);
    }

    private void given(MealRow... meals) {
        when(repository.liveMeals(REQUEST)).thenReturn(List.of(meals));
        for (MealRow m : meals) {
            when(repository.findMeal(REQUEST, m.id())).thenReturn(Optional.of(m));
        }
    }

    private SuggestionRow swap(MealRow asking, MealRow target, String status, UUID dish) {
        SuggestionRow s = new SuggestionRow(UUID.randomUUID(), asking.id(), dish, dish == null ? null : "Veg Biryani",
            dish == null ? null : new BigDecimal("190.00"), target.isoDayOfWeek(), target.mealSlotCode(), target.id(), null, status);
        when(repository.openSuggestionForMeal(asking.id())).thenReturn(Optional.of(s));
        when(repository.openSwapTargeting(target.id())).thenReturn(Optional.of(s));
        when(repository.findSuggestion(REQUEST, s.id())).thenReturn(Optional.of(s));
        return s;
    }

    private static void assertCode(Runnable call, int status, String code) {
        assertThatThrownBy(call::run).isInstanceOfSatisfying(ApiException.class, e -> {
            assertThat(e.getStatus()).isEqualTo(status);
            assertThat(e.getCode()).isEqualTo(code);
        });
    }

    private static SuggestionAnswerRequest answer(String value) {
        return new SuggestionAnswerRequest(value);
    }

    @Test
    void proposingASwapWaitsForTheCustomer() {
        MealRow asking = meal(CHEF_A, 1, MealStatus.WAITING_CHEF, NOW.plusSeconds(60));
        MealRow target = meal(CHEF_B, 4, MealStatus.ACCEPTED, null);
        given(asking, target);

        chefs.suggest(REQUEST, asking.id(), new SuggestRequest(null, 4, "LUNCH", null), A);

        verify(eligibility).hasRoom(CHEF_A, asking.menuItemId(), 4, "LUNCH", 2);
        verify(repository).insertSuggestion(asking.id(), null, null, null, 4, "LUNCH", target.id(), null);
        verify(repository).markSuggestionUsed(asking.id());
        verify(repository).moveMeal(asking.id(), MealStatus.WAITING_CHEF, MealStatus.SUGGESTED, CUSTOMER_DEADLINE);
        verify(notifier).needsYourAnswer(eq(REQUEST), eq(CUSTOMER), eq(asking.id()), anyString());
        verify(repository, never()).moveMeal(eq(target.id()), any(), any(), any());
        verify(repository, never()).applySlot(any(), anyInt(), anyString());

        // The asking chef's view never carries the other chef's meal id.
        swap(asking, target, "WAITING_CUSTOMER", null);
        ChefPlanRequestResponse view = chefs.get(REQUEST, A);
        assertThat(view.meals().get(0).suggestion().kind()).isEqualTo("SWAP");
        assertThat(view.meals().get(0).suggestion().swapWithMealId()).isNull();
        assertThat(view.swapQuestions()).isEmpty();
    }

    @Test
    void proposingASwapWithoutRoomIsRefused() {
        MealRow asking = meal(CHEF_A, 1, MealStatus.WAITING_CHEF, NOW.plusSeconds(60));
        MealRow target = meal(CHEF_B, 4, MealStatus.WAITING_CHEF, NOW.plusSeconds(60));
        given(asking, target);
        when(eligibility.hasRoom(CHEF_A, asking.menuItemId(), 4, "LUNCH", 2)).thenReturn(false);
        assertCode(() -> chefs.suggest(REQUEST, asking.id(), new SuggestRequest(null, 4, "LUNCH", null), A), 409, "SLOT_NOT_AVAILABLE");
        verify(repository, never()).insertSuggestion(any(), any(), any(), any(), any(), any(), any(), any());
    }

    @Test
    void customerNoSendsTheAskingChefBackToAcceptOrReject() {
        MealRow asking = meal(CHEF_A, 1, MealStatus.SUGGESTED, CUSTOMER_DEADLINE);
        MealRow target = meal(CHEF_B, 4, MealStatus.ACCEPTED, null);
        given(asking, target);
        SuggestionRow s = swap(asking, target, "WAITING_CUSTOMER", null);

        requests.answerSuggestion(REQUEST, asking.id(), answer("DECLINE"), CUST);

        verify(repository).moveSuggestion(s.id(), "WAITING_CUSTOMER", "DECLINED");
        verify(repository).moveMeal(asking.id(), MealStatus.SUGGESTED, MealStatus.WAITING_CHEF, CHEF_DEADLINE);
        verify(repository).recordEvent(eq(REQUEST), eq(asking.id()), any(), anyString(), eq("SWAP_DECLINED"), anyString());
        verify(repository, never()).moveMeal(eq(target.id()), any(), any(), any());
        verify(repository, never()).applySlot(any(), anyInt(), anyString());
    }

    @Test
    void customerYesAsksTheOtherChef() {
        MealRow asking = meal(CHEF_A, 1, MealStatus.SUGGESTED, CUSTOMER_DEADLINE);
        MealRow target = meal(CHEF_B, 4, MealStatus.WAITING_CHEF, NOW.plusSeconds(60));
        given(asking, target);
        SuggestionRow s = swap(asking, target, "WAITING_CUSTOMER", null);

        PlanRequestResponse view = requests.answerSuggestion(REQUEST, asking.id(), answer("ACCEPT"), CUST);

        verify(repository).moveSuggestion(s.id(), "WAITING_CUSTOMER", "WAITING_OTHER_CHEF");
        verify(repository).moveMeal(asking.id(), MealStatus.SUGGESTED, MealStatus.SWAP_ASKED, CHEF_DEADLINE);
        verify(repository).moveMeal(target.id(), MealStatus.WAITING_CHEF, MealStatus.WAITING_CHEF, CHEF_DEADLINE);
        verify(repository, never()).applySlot(any(), anyInt(), anyString());
        verify(repository, never()).markReadyToPay(any(), any());
        verify(notifier).swapQuestion(REQUEST, CHEF_B, s.id(), "Asha");
        // The customer sees which meal the swap is with.
        assertThat(view.meals().get(0).suggestion().swapWithMealId()).isEqualTo(target.id());
    }

    @Test
    void customerYesLeavesAnAcceptedTargetsClockAlone() {
        MealRow asking = meal(CHEF_A, 1, MealStatus.SUGGESTED, CUSTOMER_DEADLINE);
        MealRow target = meal(CHEF_B, 4, MealStatus.ACCEPTED, null);
        given(asking, target);
        SuggestionRow s = swap(asking, target, "WAITING_CUSTOMER", null);
        swaps.customerAnswered(ROW, asking, s, true);
        verify(repository).moveMeal(asking.id(), MealStatus.SUGGESTED, MealStatus.SWAP_ASKED, CHEF_DEADLINE);
        verify(repository, never()).moveMeal(eq(target.id()), any(), any(), any());
    }

    @Test
    void otherChefYesExchangesTheSlots() {
        MealRow asking = meal(CHEF_A, 1, MealStatus.SWAP_ASKED, CHEF_DEADLINE);
        MealRow target = meal(CHEF_B, 4, MealStatus.ACCEPTED, null);
        given(asking, target);
        SuggestionRow s = swap(asking, target, "WAITING_OTHER_CHEF", null);
        when(repository.markReadyToPay(any(), any())).thenReturn(true);
        // after the exchange settle reads both meals accepted
        when(repository.liveMeals(REQUEST)).thenReturn(
            List.of(meal(CHEF_A, 4, MealStatus.ACCEPTED, null), meal(CHEF_B, 1, MealStatus.ACCEPTED, null)));

        chefs.answerSwap(REQUEST, s.id(), answer("YES"), B);

        verify(eligibility).hasRoom(CHEF_B, target.menuItemId(), 1, "LUNCH", 2);
        verify(repository).applySlot(asking.id(), 4, "LUNCH");
        verify(repository).applySlot(target.id(), 1, "LUNCH");
        verify(repository).moveMeal(asking.id(), MealStatus.SWAP_ASKED, MealStatus.ACCEPTED, null);
        verify(repository).moveSuggestion(s.id(), "WAITING_OTHER_CHEF", "ACCEPTED");
        verify(repository, times(2)).recordEvent(eq(REQUEST), any(), eq(CHEF_B), eq("CHEF"), eq("SWAP_ACCEPTED"), anyString());
        verify(repository, never()).applyDish(any(), any(), any(), any());
        // settled exactly once, by the chef service after the swap service returns
        verify(repository, times(1)).markReadyToPay(REQUEST, NOW.plusSeconds(48 * 3600));
        verify(repository, times(1)).recordEvent(eq(REQUEST), any(), any(), eq("SYSTEM"), eq("REQUEST_READY_TO_PAY"), anyString());
    }

    @Test
    void swapYesTellsTheCustomer() {
        MealRow asking = meal(CHEF_A, 1, MealStatus.SWAP_ASKED, CHEF_DEADLINE);
        MealRow target = meal(CHEF_B, 4, MealStatus.WAITING_CHEF, CHEF_DEADLINE);
        given(asking, target);
        SuggestionRow s = swap(asking, target, "WAITING_OTHER_CHEF", null);

        chefs.answerSwap(REQUEST, s.id(), answer("YES"), B);

        verify(notifier, times(1)).mealAccepted(REQUEST, CUSTOMER, asking.id(), asking.kitchenName());
        verify(notifier, times(1)).mealAccepted(any(), any(), any(), any());
        verify(notifier, never()).answerNeeded(any(), any(), any(), any());
    }

    @Test
    void declinedSwapTellsTheAskingChef() {
        // the customer says no
        MealRow asking = meal(CHEF_A, 1, MealStatus.SUGGESTED, CUSTOMER_DEADLINE);
        MealRow target = meal(CHEF_B, 4, MealStatus.ACCEPTED, null);
        given(asking, target);
        swap(asking, target, "WAITING_CUSTOMER", null);
        requests.answerSuggestion(REQUEST, asking.id(), answer("DECLINE"), CUST);
        verify(notifier).answerNeeded(REQUEST, CHEF_A, asking.id(), "Asha");

        // the other chef says no while their own meal still waits: both clocks restart, both chefs are told
        MealRow asked = meal(CHEF_A, 2, MealStatus.SWAP_ASKED, CHEF_DEADLINE);
        MealRow waiting = meal(CHEF_B, 5, MealStatus.WAITING_CHEF, CHEF_DEADLINE);
        given(asked, waiting);
        SuggestionRow s = swap(asked, waiting, "WAITING_OTHER_CHEF", null);
        chefs.answerSwap(REQUEST, s.id(), answer("NO"), B);
        verify(notifier).answerNeeded(REQUEST, CHEF_A, asked.id(), "Asha");
        verify(notifier).answerNeeded(REQUEST, CHEF_B, waiting.id(), "Asha");

        // the target changed: the swap is declined and the asking chef is told
        MealRow asking3 = meal(CHEF_A, 3, MealStatus.SUGGESTED, CUSTOMER_DEADLINE);
        MealRow rejected = meal(CHEF_B, 6, MealStatus.REJECTED, CUSTOMER_DEADLINE);
        given(asking3, rejected);
        SuggestionRow s3 = swap(asking3, rejected, "WAITING_CUSTOMER", null);
        swaps.customerAnswered(ROW, asking3, s3, true);
        verify(notifier).answerNeeded(REQUEST, CHEF_A, asking3.id(), "Asha");
        verify(notifier, never()).mealAccepted(any(), any(), any(), any());
    }

    @Test
    void otherChefYesOnAWaitingMealAlsoAcceptsIt() {
        MealRow asking = meal(CHEF_A, 1, MealStatus.SWAP_ASKED, CHEF_DEADLINE);
        MealRow target = meal(CHEF_B, 4, MealStatus.WAITING_CHEF, CHEF_DEADLINE);
        given(asking, target);
        SuggestionRow s = swap(asking, target, "WAITING_OTHER_CHEF", null);
        swaps.otherChefAnswered(ROW, s, true, CHEF_B);
        verify(repository).moveMeal(target.id(), MealStatus.WAITING_CHEF, MealStatus.ACCEPTED, null);
        verify(repository).moveMeal(asking.id(), MealStatus.SWAP_ASKED, MealStatus.ACCEPTED, null);
    }

    @Test
    void otherChefNoKeepsTheirMealAndRestartsTheirClock() {
        MealRow asking = meal(CHEF_A, 1, MealStatus.SWAP_ASKED, NOW.plusSeconds(60));
        MealRow target = meal(CHEF_B, 4, MealStatus.WAITING_CHEF, NOW.plusSeconds(60));
        given(asking, target);
        SuggestionRow s = swap(asking, target, "WAITING_OTHER_CHEF", null);

        chefs.answerSwap(REQUEST, s.id(), answer("NO"), B);

        verify(repository).moveSuggestion(s.id(), "WAITING_OTHER_CHEF", "DECLINED");
        verify(repository).moveMeal(asking.id(), MealStatus.SWAP_ASKED, MealStatus.WAITING_CHEF, CHEF_DEADLINE);
        verify(repository).moveMeal(target.id(), MealStatus.WAITING_CHEF, MealStatus.WAITING_CHEF, CHEF_DEADLINE);
        verify(repository, never()).applySlot(any(), anyInt(), anyString());
        verify(repository, never()).markReadyToPay(any(), any());
    }

    @Test
    void yesOnATargetThatChangedIsRefused() {
        MealRow asking = meal(CHEF_A, 1, MealStatus.SWAP_ASKED, CHEF_DEADLINE);
        MealRow moved = meal(CHEF_B, 5, MealStatus.ACCEPTED, null);
        given(asking, moved);
        // the swap still names day 4, but the target meal now sits on day 5
        SuggestionRow s = swap(asking, meal(CHEF_B, 4, MealStatus.ACCEPTED, null), "WAITING_OTHER_CHEF", null);
        SuggestionRow stored = new SuggestionRow(s.id(), asking.id(), null, null, null, 4, "LUNCH", moved.id(), null, "WAITING_OTHER_CHEF");

        assertThat(swaps.otherChefAnswered(ROW, stored, true, CHEF_B)).isFalse();

        verify(repository).moveSuggestion(s.id(), "WAITING_OTHER_CHEF", "DECLINED");
        verify(repository).moveMeal(asking.id(), MealStatus.SWAP_ASKED, MealStatus.WAITING_CHEF, CHEF_DEADLINE);
        verify(repository, never()).applySlot(any(), anyInt(), anyString());
        verify(repository, never()).moveSuggestion(any(), anyString(), eq("ACCEPTED"));
    }

    @Test
    void answerSwapDoesNotSettleWhenNothingWasExchanged() {
        MealRow asking = meal(CHEF_A, 1, MealStatus.SWAP_ASKED, CHEF_DEADLINE);
        MealRow moved = meal(CHEF_B, 5, MealStatus.ACCEPTED, null);
        given(asking, moved);
        SuggestionRow s = swap(asking, moved, "WAITING_OTHER_CHEF", null);
        SuggestionRow stored = new SuggestionRow(s.id(), asking.id(), null, null, null, 4, "LUNCH", moved.id(), null, "WAITING_OTHER_CHEF");
        when(repository.findSuggestion(REQUEST, s.id())).thenReturn(Optional.of(stored));
        // a settle would find every live meal accepted and mark the request ready to pay
        when(repository.liveMeals(REQUEST)).thenReturn(List.of(meal(CHEF_A, 1, MealStatus.ACCEPTED, null), moved));

        chefs.answerSwap(REQUEST, s.id(), answer("YES"), B);

        verify(repository, never()).markReadyToPay(any(), any());
    }

    @Test
    void otherChefYesWithoutRoomIsRefused() {
        MealRow asking = meal(CHEF_A, 1, MealStatus.SWAP_ASKED, CHEF_DEADLINE);
        MealRow target = meal(CHEF_B, 4, MealStatus.ACCEPTED, null);
        given(asking, target);
        SuggestionRow s = swap(asking, target, "WAITING_OTHER_CHEF", null);
        when(eligibility.hasRoom(CHEF_B, target.menuItemId(), 1, "LUNCH", 2)).thenReturn(false);

        assertCode(() -> chefs.answerSwap(REQUEST, s.id(), answer("YES"), B), 409, "CHEF_FULL");

        verify(repository, never()).applySlot(any(), anyInt(), anyString());
        verify(repository, never()).moveMeal(any(), any(), any(), any());
        verify(repository, never()).moveSuggestion(any(), anyString(), anyString());
    }

    @Test
    void onlyTheTargetChefMayAnswerTheSwap() {
        MealRow asking = meal(CHEF_A, 1, MealStatus.SWAP_ASKED, CHEF_DEADLINE);
        MealRow target = meal(CHEF_B, 4, MealStatus.ACCEPTED, null);
        given(asking, target);
        SuggestionRow s = swap(asking, target, "WAITING_OTHER_CHEF", null);

        assertCode(() -> chefs.answerSwap(REQUEST, s.id(), answer("YES"), A), 404, "PLAN_REQUEST_NOT_FOUND");
        assertCode(() -> chefs.answerSwap(REQUEST, UUID.randomUUID(), answer("YES"), B), 404, "PLAN_REQUEST_NOT_FOUND");
        verify(repository, never()).applySlot(any(), anyInt(), anyString());

        SuggestionRow notYet = new SuggestionRow(s.id(), s.mealId(), null, null, null, 4, "LUNCH", target.id(), null, "WAITING_CUSTOMER");
        when(repository.findSuggestion(REQUEST, s.id())).thenReturn(Optional.of(notYet));
        assertCode(() -> chefs.answerSwap(REQUEST, s.id(), answer("YES"), B), 409, "NO_OPEN_SUGGESTION");

        when(repository.lockRequest(REQUEST)).thenReturn(Optional.of(new RequestRow(REQUEST, CUSTOMER, "Asha", "Indiranagar",
            UUID.randomUUID(), "WEEKLY", RequestStatus.CANCELLED, null, "INR", null, NOW)));
        assertCode(() -> chefs.answerSwap(REQUEST, s.id(), answer("YES"), B), 409, "REQUEST_CLOSED");
    }

    @Test
    void swapIsDeclinedWhenTheTargetStopsBeingSwappable() {
        MealRow asking = meal(CHEF_A, 1, MealStatus.SUGGESTED, CUSTOMER_DEADLINE);
        MealRow rejected = meal(CHEF_B, 4, MealStatus.REJECTED, CUSTOMER_DEADLINE);
        given(asking, rejected);
        SuggestionRow s = swap(asking, rejected, "WAITING_CUSTOMER", null);

        swaps.customerAnswered(ROW, asking, s, true);

        verify(repository).moveSuggestion(s.id(), "WAITING_CUSTOMER", "DECLINED");
        verify(repository).moveMeal(asking.id(), MealStatus.SUGGESTED, MealStatus.WAITING_CHEF, CHEF_DEADLINE);
        verify(repository, never()).moveSuggestion(s.id(), "WAITING_CUSTOMER", "WAITING_OTHER_CHEF");

        // The target chef rejects: the open swap aimed at their meal is declined.
        MealRow asking2 = meal(CHEF_A, 2, MealStatus.SUGGESTED, CUSTOMER_DEADLINE);
        MealRow target2 = meal(CHEF_B, 5, MealStatus.WAITING_CHEF, NOW.plusSeconds(60));
        given(asking2, target2);
        SuggestionRow s2 = swap(asking2, target2, "WAITING_CUSTOMER", null);
        chefs.reject(REQUEST, target2.id(), B);
        verify(repository).moveMeal(target2.id(), MealStatus.WAITING_CHEF, MealStatus.REJECTED, CUSTOMER_DEADLINE);
        verify(repository).moveSuggestion(s2.id(), "WAITING_CUSTOMER", "DECLINED");
        verify(repository).moveMeal(asking2.id(), MealStatus.SUGGESTED, MealStatus.WAITING_CHEF, CHEF_DEADLINE);

        // A closed swap is left alone.
        SuggestionRow closed = new SuggestionRow(s2.id(), asking2.id(), null, null, null, 5, "LUNCH", target2.id(), null, "DECLINED");
        swaps.declined(ROW, asking2, closed);
        verify(repository, never()).moveSuggestion(s2.id(), "DECLINED", "DECLINED");
        when(repository.openSwapTargeting(target2.id())).thenReturn(Optional.empty());
        swaps.targetChanged(ROW, target2);
        verify(repository, times(1)).moveSuggestion(s2.id(), "WAITING_CUSTOMER", "DECLINED");
    }

    @Test
    void replacingATargetMealDeclinesTheSwap() {
        MealRow asking = meal(CHEF_A, 1, MealStatus.SUGGESTED, CUSTOMER_DEADLINE);
        MealRow target = meal(CHEF_B, 4, MealStatus.REJECTED, CUSTOMER_DEADLINE);
        given(asking, target);
        SuggestionRow s = swap(asking, target, "WAITING_CUSTOMER", null);
        when(repository.openSuggestionForMeal(target.id())).thenReturn(Optional.empty());
        UUID dish = UUID.randomUUID();
        when(catalog.requireSellableOwnedItem(dish, CHEF_A)).thenReturn(new MenuItem(dish, UUID.randomUUID(), "Dosa", "MAIN",
            "VEG", new BigDecimal("90.00"), "INR", true, "ACTIVE"));
        when(subscriptions.isAddressNearChef(CUSTOMER, ROW.deliveryAddressId(), CHEF_A, 10000)).thenReturn(true);

        requests.replaceChef(REQUEST, target.id(), new CustomPlanModels.ReplaceChefRequest(CHEF_A, dish, null), CUST);

        verify(repository).moveMeal(target.id(), MealStatus.REJECTED, MealStatus.REPLACED, null);
        verify(repository).moveSuggestion(s.id(), "WAITING_CUSTOMER", "DECLINED");
        verify(repository).moveMeal(asking.id(), MealStatus.SUGGESTED, MealStatus.WAITING_CHEF, CHEF_DEADLINE);
    }

    @Test
    void aMealInAnOpenSwapCannotBeAnsweredDirectly() {
        MealRow asking = meal(CHEF_A, 1, MealStatus.SWAP_ASKED, CHEF_DEADLINE);
        MealRow target = meal(CHEF_B, 4, MealStatus.WAITING_CHEF, CHEF_DEADLINE);
        given(asking, target);
        swap(asking, target, "WAITING_OTHER_CHEF", null);

        assertCode(() -> chefs.accept(REQUEST, target.id(), B), 409, "SWAP_QUESTION_OPEN");
        assertCode(() -> chefs.reject(REQUEST, target.id(), B), 409, "SWAP_QUESTION_OPEN");
        assertCode(() -> chefs.suggest(REQUEST, target.id(), new SuggestRequest(null, 6, "LUNCH", null), B), 409, "SWAP_QUESTION_OPEN");
        verify(repository, never()).moveMeal(any(), any(), any(), any());
    }

    @Test
    void targetChefSeesTheSwapQuestion() {
        MealRow asking = meal(CHEF_A, 1, MealStatus.SWAP_ASKED, CHEF_DEADLINE);
        MealRow target = meal(CHEF_B, 4, MealStatus.ACCEPTED, null);
        given(asking, target);
        SuggestionRow s = swap(asking, target, "WAITING_OTHER_CHEF", null);

        ChefPlanRequestResponse view = chefs.get(REQUEST, B);

        assertThat(view.bucket()).isEqualTo("TO_ANSWER");
        assertThat(view.answerBy()).isEqualTo(CHEF_DEADLINE);
        assertThat(view.swapQuestions()).containsExactly(
            new SwapQuestionResponse(s.id(), target.id(), 4, "LUNCH", 1, "LUNCH", CHEF_DEADLINE));
        assertThat(view.meals()).extracting(m -> m.id()).containsExactly(target.id());
        assertThat(chefs.get(REQUEST, A).swapQuestions()).isEmpty();
    }

    @Test
    void swapWithADishChangeAppliesTheDish() {
        UUID dish = UUID.randomUUID();
        MealRow asking = meal(CHEF_A, 1, MealStatus.WAITING_CHEF, NOW.plusSeconds(60));
        MealRow target = meal(CHEF_B, 4, MealStatus.ACCEPTED, null);
        given(asking, target);
        when(catalog.requireSellableOwnedItem(dish, CHEF_A)).thenReturn(new MenuItem(dish, UUID.randomUUID(), "Veg Biryani",
            "MAIN", "VEG", new BigDecimal("190.00"), "INR", true, "ACTIVE"));
        chefs.suggest(REQUEST, asking.id(), new SuggestRequest(dish, 4, "LUNCH", "more rice"), A);
        verify(eligibility).hasRoom(CHEF_A, dish, 4, "LUNCH", 2);
        verify(repository).insertSuggestion(asking.id(), dish, "Veg Biryani", new BigDecimal("190.00"), 4, "LUNCH", target.id(), "more rice");

        MealRow asked = new MealRow(asking.id(), REQUEST, 1, "LUNCH", CHEF_A, asking.kitchenId(), "K", asking.menuItemId(), "Dish", 2,
            new BigDecimal("100.00"), MealStatus.SWAP_ASKED, CHEF_DEADLINE, false, true);
        given(asked, target);
        SuggestionRow s = swap(asked, target, "WAITING_OTHER_CHEF", dish);
        swaps.otherChefAnswered(ROW, s, true, CHEF_B);
        verify(repository).applyDish(asked.id(), dish, "Veg Biryani", new BigDecimal("190.00"));
        verify(repository).applySlot(asked.id(), 4, "LUNCH");
    }

    @Test
    void aLateYesToASwapQuestionIsRefusedAndALateNoStillRestartsBothClocks() {
        for (Instant late : List.of(NOW.minusSeconds(1), NOW)) {
            MealRow asking = meal(CHEF_A, 1, MealStatus.SWAP_ASKED, late);
            MealRow target = meal(CHEF_B, 4, MealStatus.WAITING_CHEF, late);
            given(asking, target);
            SuggestionRow s = swap(asking, target, "WAITING_OTHER_CHEF", null);
            assertCode(() -> chefs.answerSwap(REQUEST, s.id(), answer("YES"), B), 409, "NO_OPEN_SUGGESTION");
        }
        verify(repository, never()).applySlot(any(), anyInt(), anyString());
        verify(repository, never()).moveMeal(any(), any(), any(), any());
        verify(repository, never()).moveSuggestion(any(), anyString(), anyString());

        // "no" is the sweep's own outcome for a silent chef, so it is not blocked and the clocks restart as before
        MealRow asking = meal(CHEF_A, 1, MealStatus.SWAP_ASKED, NOW.minusSeconds(1));
        MealRow target = meal(CHEF_B, 4, MealStatus.WAITING_CHEF, NOW.minusSeconds(1));
        given(asking, target);
        SuggestionRow s = swap(asking, target, "WAITING_OTHER_CHEF", null);
        chefs.answerSwap(REQUEST, s.id(), answer("NO"), B);
        verify(repository).moveSuggestion(s.id(), "WAITING_OTHER_CHEF", "DECLINED");
        verify(repository).moveMeal(asking.id(), MealStatus.SWAP_ASKED, MealStatus.WAITING_CHEF, CHEF_DEADLINE);
        verify(repository).moveMeal(target.id(), MealStatus.WAITING_CHEF, MealStatus.WAITING_CHEF, CHEF_DEADLINE);
    }

    @Test
    void aYesToASwapQuestionOneSecondBeforeTheDeadlineExchangesTheSlots() {
        MealRow asking = meal(CHEF_A, 1, MealStatus.SWAP_ASKED, NOW.plusSeconds(1));
        MealRow target = meal(CHEF_B, 4, MealStatus.WAITING_CHEF, NOW.plusSeconds(1));
        given(asking, target);
        SuggestionRow s = swap(asking, target, "WAITING_OTHER_CHEF", null);
        chefs.answerSwap(REQUEST, s.id(), answer("YES"), B);
        verify(repository).applySlot(asking.id(), 4, "LUNCH");
        verify(repository).applySlot(target.id(), 1, "LUNCH");
        verify(repository).moveMeal(asking.id(), MealStatus.SWAP_ASKED, MealStatus.ACCEPTED, null);
    }

    @Test
    void theCustomersSwapAnswerIsRefusedFromTheirDeadlineOnAndOneSecondBeforeItStartsTheOtherChefsClock() {
        MealRow late = meal(CHEF_A, 1, MealStatus.SUGGESTED, NOW.minusSeconds(1));
        MealRow target = meal(CHEF_B, 4, MealStatus.WAITING_CHEF, CHEF_DEADLINE);
        given(late, target);
        swap(late, target, "WAITING_CUSTOMER", null);
        assertCode(() -> requests.answerSuggestion(REQUEST, late.id(), answer("ACCEPT"), CUST), 409, "REQUEST_CLOSED");
        assertCode(() -> requests.answerSuggestion(REQUEST, late.id(), answer("DECLINE"), CUST), 409, "REQUEST_CLOSED");
        verify(repository, never()).moveMeal(any(), any(), any(), any());

        MealRow asking = meal(CHEF_A, 2, MealStatus.SUGGESTED, NOW.plusSeconds(1));
        MealRow other = meal(CHEF_B, 5, MealStatus.WAITING_CHEF, NOW.plusSeconds(60));
        given(asking, other);
        SuggestionRow s = swap(asking, other, "WAITING_CUSTOMER", null);
        requests.answerSuggestion(REQUEST, asking.id(), answer("ACCEPT"), CUST);
        verify(repository).moveSuggestion(s.id(), "WAITING_CUSTOMER", "WAITING_OTHER_CHEF");
        verify(repository).moveMeal(asking.id(), MealStatus.SUGGESTED, MealStatus.SWAP_ASKED, CHEF_DEADLINE);
        verify(repository).moveMeal(other.id(), MealStatus.WAITING_CHEF, MealStatus.WAITING_CHEF, CHEF_DEADLINE);
    }
}
