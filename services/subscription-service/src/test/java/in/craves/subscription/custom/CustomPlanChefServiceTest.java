package in.craves.subscription.custom;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import in.craves.subscription.custom.CustomPlanModels.ChefPlanRequestResponse;
import in.craves.subscription.custom.CustomPlanModels.KitchenRef;
import in.craves.subscription.custom.CustomPlanModels.MealRow;
import in.craves.subscription.custom.CustomPlanModels.MealStatus;
import in.craves.subscription.custom.CustomPlanModels.RequestRow;
import in.craves.subscription.custom.CustomPlanModels.RequestStatus;
import in.craves.subscription.exception.ApiException;
import in.craves.subscription.custom.CustomPlanModels.SuggestRequest;
import in.craves.subscription.custom.CustomPlanModels.WeekSlotResponse;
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

class CustomPlanChefServiceTest {
    private static final Instant NOW = Instant.parse("2026-12-01T06:00:00Z");
    private static final UUID CHEF_A = UUID.randomUUID();
    private static final UUID CHEF_B = UUID.randomUUID();
    private static final UUID REQUEST = UUID.randomUUID();
    private static final CurrentUser A = new CurrentUser(CHEF_A, "uid-a", "+911", List.of("CHEF"));

    private final CustomPlanProperties properties = new CustomPlanProperties();
    private final CustomPlanRepository repository = mock(CustomPlanRepository.class);
    private final CustomPlanEligibility eligibility = mock(CustomPlanEligibility.class);
    private final PlanCatalogClient catalog = mock(PlanCatalogClient.class);
    private final CustomPlanNotifier notifier = mock(CustomPlanNotifier.class);
    private CustomPlanChefService service;

    @BeforeEach
    void setUp() {
        properties.setEnabled(true);
        Clock clock = Clock.fixed(NOW, ZoneOffset.UTC);
        CustomPlanSwapService swaps = new CustomPlanSwapService(repository, eligibility, properties, notifier, clock);
        CustomPlanRequestService requests = new CustomPlanRequestService(properties, repository, eligibility,
            catalog, null, swaps, notifier, clock);
        service = new CustomPlanChefService(properties, repository, eligibility, requests, swaps, notifier, clock);
        when(repository.lockRequest(REQUEST)).thenReturn(Optional.of(request(RequestStatus.WAITING)));
        when(repository.findRequest(REQUEST)).thenReturn(Optional.of(request(RequestStatus.WAITING)));
        when(repository.openSuggestionForMeal(any())).thenReturn(Optional.empty());
        when(eligibility.kitchenOf(CHEF_A)).thenReturn(Optional.of(new KitchenRef(UUID.randomUUID(), "K", CHEF_A)));
        when(eligibility.hasRoom(any(), any(), anyInt(), anyString(), anyInt())).thenReturn(true);
        when(repository.moveMeal(any(), any(), any(), any())).thenReturn(true);
    }

    private static RequestRow request(RequestStatus status) {
        return new RequestRow(REQUEST, UUID.randomUUID(), "Asha", "Indiranagar", UUID.randomUUID(), "WEEKLY", status,
            null, "INR", null, NOW);
    }

    private static MealRow meal(UUID chef, int day, MealStatus status, boolean replacementUsed, String price) {
        return new MealRow(UUID.randomUUID(), REQUEST, day, "LUNCH", chef, UUID.randomUUID(), "K", UUID.randomUUID(),
            "Dish", 2, new BigDecimal(price), status, NOW.plusSeconds(3600), replacementUsed, false);
    }

    private void given(MealRow... meals) {
        when(repository.liveMeals(REQUEST)).thenReturn(List.of(meals));
        for (MealRow m : meals) {
            when(repository.findMeal(REQUEST, m.id())).thenReturn(Optional.of(m));
        }
    }

    private static void assertCode(Runnable call, int status, String code) {
        assertThatThrownBy(call::run).isInstanceOfSatisfying(ApiException.class, e -> {
            assertThat(e.getStatus()).isEqualTo(status);
            assertThat(e.getCode()).isEqualTo(code);
        });
    }

    @Test
    void chefSeesOnlyTheirOwnMeals() {
        MealRow mine = meal(CHEF_A, 1, MealStatus.WAITING_CHEF, false, "100.00");
        given(mine, meal(CHEF_B, 2, MealStatus.WAITING_CHEF, false, "50.00"));
        ChefPlanRequestResponse r = service.get(REQUEST, A);
        assertThat(r.meals()).extracting(m -> m.id()).containsExactly(mine.id());
        assertThat(r.weeklyAmount()).isEqualByComparingTo("200.00");
        assertThat(r.customerFirstName()).isEqualTo("Asha");
    }

    @Test
    void aMealOfAnotherChefIsNotFound() {
        MealRow theirs = meal(CHEF_B, 2, MealStatus.WAITING_CHEF, false, "50.00");
        given(theirs);
        assertCode(() -> service.accept(REQUEST, theirs.id(), A), 404, "PLAN_REQUEST_NOT_FOUND");
        verify(repository, never()).moveMeal(any(), any(), any(), any());
    }

    @Test
    void acceptMovesTheMealAndSettles() {
        MealRow mine = meal(CHEF_A, 1, MealStatus.WAITING_CHEF, false, "100.00");
        when(repository.liveMeals(REQUEST)).thenReturn(List.of(meal(CHEF_A, 1, MealStatus.ACCEPTED, false, "100.00")));
        when(repository.findMeal(REQUEST, mine.id())).thenReturn(Optional.of(mine));
        when(repository.markReadyToPay(any(), any())).thenReturn(true);
        service.accept(REQUEST, mine.id(), A);
        verify(repository).moveMeal(mine.id(), MealStatus.WAITING_CHEF, MealStatus.ACCEPTED, null);
        verify(repository).markReadyToPay(REQUEST, NOW.plusSeconds(24 * 3600));
        verify(repository).recordEvent(eq(REQUEST), eq(mine.id()), eq(CHEF_A), eq("CHEF"), eq("MEAL_ACCEPTED"), anyString());
        verify(notifier).mealAccepted(eq(REQUEST), any(), eq(mine.id()), eq("K"));
        verify(repository).recordEvent(eq(REQUEST), any(), any(), eq("SYSTEM"), eq("REQUEST_READY_TO_PAY"), anyString());
        verify(notifier).readyToPay(eq(REQUEST), any());
    }

    @Test
    void acceptWithoutRoomIsRefused() {
        MealRow mine = meal(CHEF_A, 1, MealStatus.WAITING_CHEF, false, "100.00");
        given(mine);
        when(eligibility.hasRoom(any(), any(), anyInt(), anyString(), anyInt())).thenReturn(false);
        assertCode(() -> service.accept(REQUEST, mine.id(), A), 409, "CHEF_FULL");
        verify(repository, never()).moveMeal(any(), any(), any(), any());
    }

    @Test
    void answeringAnAnsweredMealIsRefused() {
        MealRow done = meal(CHEF_A, 1, MealStatus.ACCEPTED, false, "100.00");
        given(done);
        assertCode(() -> service.accept(REQUEST, done.id(), A), 409, "MEAL_ALREADY_ANSWERED");
        assertCode(() -> service.reject(REQUEST, done.id(), A), 409, "MEAL_ALREADY_ANSWERED");

        MealRow raced = meal(CHEF_A, 2, MealStatus.WAITING_CHEF, false, "100.00");
        given(raced);
        when(repository.moveMeal(raced.id(), MealStatus.WAITING_CHEF, MealStatus.ACCEPTED, null)).thenReturn(false);
        assertCode(() -> service.accept(REQUEST, raced.id(), A), 409, "MEAL_ALREADY_ANSWERED");
        verify(repository, never()).markReadyToPay(any(), any());
    }

    @Test
    void firstRejectWaitsForAReplacement() {
        MealRow mine = meal(CHEF_A, 1, MealStatus.WAITING_CHEF, false, "100.00");
        given(mine);
        service.reject(REQUEST, mine.id(), A);
        verify(repository).moveMeal(mine.id(), MealStatus.WAITING_CHEF, MealStatus.REJECTED, NOW.plusSeconds(24 * 3600));
        verify(repository).recordEvent(eq(REQUEST), eq(mine.id()), eq(CHEF_A), eq("CHEF"), eq("MEAL_REJECTED"), anyString());
        verify(notifier).chefSaidNo(eq(REQUEST), any(), eq(mine.id()), eq("K"));
        verify(notifier, never()).requestClosed(any(), any(), any(), any());
        verify(repository, never()).closeRequest(any(), any(), any());
    }

    @Test
    void rejectOfAReplacementMealEndsTheRequest() {
        MealRow mine = meal(CHEF_A, 1, MealStatus.WAITING_CHEF, true, "100.00");
        given(mine);
        when(repository.closeRequest(any(), any(), anyString())).thenReturn(true);
        when(repository.chefsOf(REQUEST)).thenReturn(List.of(CHEF_A, CHEF_B));
        service.reject(REQUEST, mine.id(), A);
        verify(repository).closeRequest(REQUEST, RequestStatus.REJECTED, "CHEF_REJECTED");
        verify(repository).recordEvent(eq(REQUEST), eq(mine.id()), eq(CHEF_A), eq("CHEF"), eq("REQUEST_REJECTED"), anyString());
        verify(notifier).requestClosed(eq(REQUEST), any(), eq("CUSTOMER"), eq("CHEF_REJECTED"));
        verify(notifier).requestClosed(REQUEST, CHEF_A, "CHEF", "CHEF_REJECTED");
        verify(notifier).requestClosed(REQUEST, CHEF_B, "CHEF", "CHEF_REJECTED");
        verify(repository, never()).moveMeal(any(), any(), any(), any());
    }

    @Test
    void actionsOnAClosedRequestAreRefused() {
        MealRow mine = meal(CHEF_A, 1, MealStatus.WAITING_CHEF, false, "100.00");
        given(mine);
        when(repository.lockRequest(REQUEST)).thenReturn(Optional.of(request(RequestStatus.CANCELLED)));
        assertCode(() -> service.accept(REQUEST, mine.id(), A), 409, "REQUEST_CLOSED");
        assertCode(() -> service.reject(REQUEST, mine.id(), A), 409, "REQUEST_CLOSED");
    }

    @Test
    void bucketIsToAnswerWhileAMealWaits() {
        given(meal(CHEF_A, 1, MealStatus.WAITING_CHEF, false, "100.00"));
        ChefPlanRequestResponse waiting = service.get(REQUEST, A);
        assertThat(waiting.bucket()).isEqualTo("TO_ANSWER");
        assertThat(waiting.answerBy()).isEqualTo(NOW.plusSeconds(3600));

        given(meal(CHEF_A, 1, MealStatus.ACCEPTED, false, "100.00"), meal(CHEF_B, 2, MealStatus.WAITING_CHEF, false, "50.00"));
        assertThat(service.get(REQUEST, A).bucket()).isEqualTo("WAITING_OTHERS");

        when(repository.findRequest(REQUEST)).thenReturn(Optional.of(request(RequestStatus.REJECTED)));
        assertThat(service.get(REQUEST, A).bucket()).isEqualTo("CLOSED");
    }

    @Test
    void replacedOnlyChefSeesTheRequestAsClosed() {
        given(meal(CHEF_B, 2, MealStatus.WAITING_CHEF, false, "50.00"));
        when(repository.requestIdsForChef(CHEF_A, 1000)).thenReturn(List.of(REQUEST));
        ChefPlanRequestResponse r = service.get(REQUEST, A);
        assertThat(r.meals()).isEmpty();
        assertThat(r.bucket()).isEqualTo("CLOSED");
        assertThat(r.status()).isEqualTo("WAITING");
    }

    @Test
    void acceptOfAnOffSaleDishIsRefused() {
        MealRow mine = meal(CHEF_A, 1, MealStatus.WAITING_CHEF, false, "100.00");
        given(mine);
        when(catalog.requireSellableOwnedItem(mine.menuItemId(), CHEF_A))
            .thenThrow(new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.CONFLICT));
        assertThatThrownBy(() -> service.accept(REQUEST, mine.id(), A)).isInstanceOfSatisfying(ApiException.class, e -> {
            assertThat(e.getStatus()).isEqualTo(409);
            assertThat(e.getCode()).isEqualTo("DISH_NOT_AVAILABLE");
            assertThat(e.getMessage()).isEqualTo("This dish is not on sale now. Suggest another dish or reject.");
        });

        org.mockito.Mockito.reset(catalog);
        when(catalog.requireSellableOwnedItem(mine.menuItemId(), CHEF_A))
            .thenThrow(new org.springframework.web.client.ResourceAccessException("down"));
        assertCode(() -> service.accept(REQUEST, mine.id(), A), 503, "CATALOG_UNAVAILABLE");

        verify(repository, never()).moveMeal(any(), any(), any(), any());
        verify(repository, never()).recordEvent(any(), any(), any(), any(), any(), any());
    }

    @Test
    void inactiveKitchenIsRefusedWithItsOwnCode() {
        MealRow mine = meal(CHEF_A, 1, MealStatus.WAITING_CHEF, false, "100.00");
        given(mine);
        when(eligibility.kitchenOf(CHEF_A)).thenReturn(Optional.empty());
        assertCode(() -> service.accept(REQUEST, mine.id(), A), 409, "KITCHEN_NOT_ACTIVE");
        assertCode(() -> service.suggest(REQUEST, mine.id(), new SuggestRequest(null, 4, "DINNER", null), A), 409, "KITCHEN_NOT_ACTIVE");
        verify(repository, never()).moveMeal(any(), any(), any(), any());
    }

    @Test
    void switchOffRefusesEveryChefAction() {
        properties.setEnabled(false);
        UUID id = UUID.randomUUID();
        assertCode(() -> service.list(A), 404, "CUSTOM_PLANS_DISABLED");
        assertCode(() -> service.get(REQUEST, A), 404, "CUSTOM_PLANS_DISABLED");
        assertCode(() -> service.accept(REQUEST, id, A), 404, "CUSTOM_PLANS_DISABLED");
        assertCode(() -> service.reject(REQUEST, id, A), 404, "CUSTOM_PLANS_DISABLED");
        assertCode(() -> service.suggest(REQUEST, id, new SuggestRequest(null, 4, "DINNER", null), A), 404, "CUSTOM_PLANS_DISABLED");
        assertCode(() -> service.week(REQUEST, id, A), 404, "CUSTOM_PLANS_DISABLED");
        assertCode(() -> service.answerSwap(REQUEST, id, new in.craves.subscription.custom.CustomPlanModels.SuggestionAnswerRequest("YES"), A),
            404, "CUSTOM_PLANS_DISABLED");
        verify(repository, never()).lockRequest(any());
    }

    @Test
    void aChefWithNoMealInTheRequestGetsNotFound() {
        given(meal(CHEF_B, 2, MealStatus.WAITING_CHEF, false, "50.00"));
        assertCode(() -> service.get(REQUEST, A), 404, "PLAN_REQUEST_NOT_FOUND");
    }

    @Test
    void customerNotAllowedOnChefRoutes() {
        CurrentUser customer = new CurrentUser(UUID.randomUUID(), "uid", "+912", List.of("CUSTOMER"));
        assertCode(() -> service.list(customer), 403, "ROLE_NOT_ALLOWED");
        assertCode(() -> service.accept(REQUEST, UUID.randomUUID(), customer), 403, "ROLE_NOT_ALLOWED");
    }

    @Test
    void settleRecordsReadyToPayOnlyOnce() {
        when(repository.liveMeals(REQUEST)).thenReturn(List.of(meal(CHEF_A, 1, MealStatus.ACCEPTED, false, "100.00")));
        when(repository.markReadyToPay(any(), any())).thenReturn(false);
        service.settle(REQUEST);
        verify(repository).markReadyToPay(REQUEST, NOW.plusSeconds(24 * 3600));
        verify(repository, never()).recordEvent(any(), any(), any(), eq("SYSTEM"), eq("REQUEST_READY_TO_PAY"), anyString());
    }

    @Test
    void suggestADishStoresCatalogNameAndPrice() {
        MealRow mine = meal(CHEF_A, 1, MealStatus.WAITING_CHEF, false, "100.00");
        given(mine);
        UUID dish = UUID.randomUUID();
        when(catalog.requireSellableOwnedItem(dish, CHEF_A)).thenReturn(new MenuItem(dish, UUID.randomUUID(),
            "Veg Biryani", "MAIN", "VEG", new BigDecimal("120.00"), "INR", true, "ACTIVE"));
        service.suggest(REQUEST, mine.id(), new SuggestRequest(dish, null, null, " less spicy "), A);
        verify(repository).insertSuggestion(mine.id(), dish, "Veg Biryani", new BigDecimal("120.00"), null, null, null, "less spicy");
        verify(repository).markSuggestionUsed(mine.id());
        verify(repository).moveMeal(mine.id(), MealStatus.WAITING_CHEF, MealStatus.SUGGESTED, NOW.plusSeconds(24 * 3600));
        verify(repository).recordEvent(eq(REQUEST), eq(mine.id()), eq(CHEF_A), eq("CHEF"), eq("MEAL_SUGGESTED"), anyString());
        verify(notifier).needsYourAnswer(eq(REQUEST), any(), eq(mine.id()), eq("K"));
    }

    @Test
    void suggestAFreeSlotIsStored() {
        MealRow mine = meal(CHEF_A, 1, MealStatus.WAITING_CHEF, false, "100.00");
        given(mine);
        service.suggest(REQUEST, mine.id(), new SuggestRequest(null, 4, "DINNER", null), A);
        verify(repository).insertSuggestion(mine.id(), null, null, null, 4, "DINNER", null, null);
        verify(repository).moveMeal(mine.id(), MealStatus.WAITING_CHEF, MealStatus.SUGGESTED, NOW.plusSeconds(24 * 3600));
    }

    @Test
    void suggestATakenSlotIsRefusedHere() {
        MealRow mine = meal(CHEF_A, 1, MealStatus.WAITING_CHEF, false, "100.00");
        // A WAITING_CHEF or ACCEPTED meal of another chef is SWAPPABLE since Task 8; a SUGGESTED one stays TAKEN.
        MealRow theirs = meal(CHEF_B, 4, MealStatus.SUGGESTED, false, "50.00");
        given(mine, theirs);
        assertCode(() -> service.suggest(REQUEST, mine.id(), new SuggestRequest(null, 4, "LUNCH", null), A), 409, "SLOT_NOT_AVAILABLE");
        verify(repository, never()).insertSuggestion(any(), any(), any(), any(), any(), any(), any(), any());
    }

    @Test
    void emptySuggestionIsRefused() {
        MealRow mine = meal(CHEF_A, 1, MealStatus.WAITING_CHEF, false, "100.00");
        given(mine);
        assertCode(() -> service.suggest(REQUEST, mine.id(), new SuggestRequest(null, null, null, "hi"), A), 400, "EMPTY_SUGGESTION");
    }

    @Test
    void secondSuggestionIsRefused() {
        MealRow used = new MealRow(UUID.randomUUID(), REQUEST, 1, "LUNCH", CHEF_A, UUID.randomUUID(), "K", UUID.randomUUID(),
            "Dish", 2, new BigDecimal("100.00"), MealStatus.WAITING_CHEF, NOW.plusSeconds(3600), false, true);
        given(used);
        assertCode(() -> service.suggest(REQUEST, used.id(), new SuggestRequest(null, 4, "DINNER", null), A), 409, "SUGGESTION_ALREADY_USED");
    }

    @Test
    void weekHasEighteenSlotsWithStates() {
        MealRow mine = meal(CHEF_A, 1, MealStatus.WAITING_CHEF, false, "100.00");
        given(mine);
        when(eligibility.hasRoom(CHEF_A, mine.menuItemId(), 2, "LUNCH", 2)).thenReturn(false);
        List<WeekSlotResponse> week = service.week(REQUEST, mine.id(), A);
        assertThat(week).hasSize(18);
        assertThat(week).contains(new WeekSlotResponse(1, "LUNCH", "CURRENT"), new WeekSlotResponse(2, "LUNCH", "TAKEN"),
            new WeekSlotResponse(3, "LUNCH", "FREE"));
    }

    @Test
    void settleDoesNothingForAnEmptyList() {
        when(repository.liveMeals(REQUEST)).thenReturn(List.of());
        service.settle(REQUEST);
        verify(repository, never()).markReadyToPay(any(), any());
    }

    private static MealRow mealDue(Instant answerBy) {
        return new MealRow(UUID.randomUUID(), REQUEST, 1, "LUNCH", CHEF_A, UUID.randomUUID(), "K", UUID.randomUUID(),
            "Dish", 2, new BigDecimal("100.00"), MealStatus.WAITING_CHEF, answerBy, false, false);
    }

    @Test
    void acceptAndSuggestAreRefusedFromTheDeadlineOnWithoutWaitingForTheSweep() {
        UUID dish = UUID.randomUUID();
        when(catalog.requireSellableOwnedItem(any(), eq(CHEF_A))).thenReturn(new MenuItem(dish, UUID.randomUUID(),
            "Veg Biryani", "MAIN", "VEG", new BigDecimal("120.00"), "INR", true, "ACTIVE"));
        for (Instant late : List.of(NOW.minusSeconds(1), NOW)) {
            MealRow mine = mealDue(late);
            given(mine);
            assertCode(() -> service.accept(REQUEST, mine.id(), A), 409, "MEAL_ALREADY_ANSWERED");
            assertCode(() -> service.suggest(REQUEST, mine.id(), new SuggestRequest(dish, null, null, null), A), 409, "MEAL_ALREADY_ANSWERED");
        }
        verify(repository, never()).moveMeal(any(), any(), any(), any());
        verify(repository, never()).insertSuggestion(any(), any(), any(), any(), any(), any(), any(), any());
        verify(repository, never()).recordEvent(any(), any(), any(), any(), any(), any());
    }

    @Test
    void acceptAndSuggestStillWorkOneSecondBeforeTheDeadline() {
        MealRow accepted = mealDue(NOW.plusSeconds(1));
        given(accepted);
        service.accept(REQUEST, accepted.id(), A);
        verify(repository).moveMeal(accepted.id(), MealStatus.WAITING_CHEF, MealStatus.ACCEPTED, null);

        MealRow suggested = mealDue(NOW.plusSeconds(1));
        given(suggested);
        UUID dish = UUID.randomUUID();
        when(catalog.requireSellableOwnedItem(dish, CHEF_A)).thenReturn(new MenuItem(dish, UUID.randomUUID(),
            "Veg Biryani", "MAIN", "VEG", new BigDecimal("120.00"), "INR", true, "ACTIVE"));
        service.suggest(REQUEST, suggested.id(), new SuggestRequest(dish, null, null, null), A);
        // the suggestion starts the customer's clock
        verify(repository).moveMeal(suggested.id(), MealStatus.WAITING_CHEF, MealStatus.SUGGESTED, NOW.plusSeconds(24 * 3600));
    }

    @Test
    void aLateRejectIsLetThroughBecauseItIsWhatTheSweepWouldDo() {
        MealRow mine = mealDue(NOW.minusSeconds(1));
        given(mine);
        service.reject(REQUEST, mine.id(), A);
        verify(repository).moveMeal(mine.id(), MealStatus.WAITING_CHEF, MealStatus.REJECTED, NOW.plusSeconds(24 * 3600));
    }
}
