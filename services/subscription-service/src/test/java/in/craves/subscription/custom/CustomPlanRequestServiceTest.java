package in.craves.subscription.custom;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import in.craves.subscription.custom.CustomPlanModels.CreatePlanMeal;
import in.craves.subscription.custom.CustomPlanModels.CreatePlanRequest;
import in.craves.subscription.custom.CustomPlanModels.KitchenRef;
import in.craves.subscription.custom.CustomPlanModels.MealRow;
import in.craves.subscription.custom.CustomPlanModels.MealStatus;
import in.craves.subscription.custom.CustomPlanModels.NewMeal;
import in.craves.subscription.custom.CustomPlanModels.ReplaceChefRequest;
import in.craves.subscription.custom.CustomPlanModels.SuggestionAnswerRequest;
import in.craves.subscription.custom.CustomPlanModels.SuggestionRow;
import in.craves.subscription.custom.CustomPlanModels.PlanRequestResponse;
import in.craves.subscription.custom.CustomPlanModels.RequestRow;
import in.craves.subscription.custom.CustomPlanModels.RequestStatus;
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
import org.mockito.ArgumentCaptor;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.server.ResponseStatusException;

class CustomPlanRequestServiceTest {
    private static final Instant NOW = Instant.parse("2026-12-01T06:00:00Z");
    private static final UUID CUSTOMER_ID = UUID.randomUUID();
    private static final UUID ADDRESS = UUID.randomUUID();
    private static final UUID CHEF = UUID.randomUUID();
    private static final UUID KITCHEN = UUID.randomUUID();
    private static final UUID DISH = UUID.randomUUID();
    private static final String KEY = "key-12345678";
    private static final CurrentUser USER = new CurrentUser(CUSTOMER_ID, "uid", "+911", List.of("CUSTOMER"));

    private final CustomPlanProperties properties = new CustomPlanProperties();
    private final CustomPlanRepository repository = mock(CustomPlanRepository.class);
    private final CustomPlanEligibility eligibility = mock(CustomPlanEligibility.class);
    private final PlanCatalogClient catalog = mock(PlanCatalogClient.class);
    private final SubscriptionRepository subscriptions = mock(SubscriptionRepository.class);
    private final CustomPlanNotifier notifier = mock(CustomPlanNotifier.class);
    private CustomPlanRequestService service;

    @BeforeEach
    void setUp() {
        properties.setEnabled(true);
        Clock clock = Clock.fixed(NOW, ZoneOffset.UTC);
        service = new CustomPlanRequestService(properties, repository, eligibility, catalog, subscriptions,
            new CustomPlanSwapService(repository, eligibility, properties, notifier, clock), notifier, clock);
        when(repository.findByEnrollmentKey(any(), anyString())).thenReturn(Optional.empty());
        when(eligibility.customerNameAndArea(CUSTOMER_ID, ADDRESS)).thenReturn(Optional.of(new String[] {"Asha", "Indiranagar"}));
        when(eligibility.kitchenOf(CHEF)).thenReturn(Optional.of(new KitchenRef(KITCHEN, "Amma's Kitchen", CHEF)));
        when(subscriptions.isAddressNearChef(CUSTOMER_ID, ADDRESS, CHEF, 10000)).thenReturn(true);
        when(eligibility.hasRoom(any(), any(), anyInt(), anyString(), anyInt())).thenReturn(true);
        when(catalog.requireSellableOwnedItem(DISH, CHEF)).thenReturn(new MenuItem(DISH, KITCHEN,
            "Paneer Butter Masala", "MAIN", "VEG", new BigDecimal("160.00"), "INR", true, "ACTIVE"));
        when(repository.insertRequest(any(), any(), any(), any(), any(), any())).thenReturn(row(RequestStatus.WAITING, CUSTOMER_ID));
        when(repository.liveMeals(any())).thenReturn(List.of());
    }

    private static RequestRow row(RequestStatus status, UUID owner) {
        return new RequestRow(UUID.randomUUID(), owner, "Asha", "Indiranagar", ADDRESS, "WEEKLY", status, null, "INR", null, NOW);
    }

    private static CreatePlanMeal meal(int day, String slot) {
        return new CreatePlanMeal(day, slot, CHEF, DISH, 2);
    }

    private static CreatePlanRequest request(CreatePlanMeal... meals) {
        return new CreatePlanRequest(ADDRESS, "WEEKLY", List.of(meals));
    }

    private static void assertCode(Runnable call, int status, String code) {
        assertThatThrownBy(call::run).isInstanceOfSatisfying(ApiException.class, e -> {
            assertThat(e.getStatus()).isEqualTo(status);
            assertThat(e.getCode()).isEqualTo(code);
        });
    }

    @Test
    void sendsARequestWithSnapshotPrices() {
        service.create(request(meal(1, "LUNCH")), KEY, USER);

        ArgumentCaptor<NewMeal> stored = ArgumentCaptor.forClass(NewMeal.class);
        ArgumentCaptor<Instant> answerBy = ArgumentCaptor.forClass(Instant.class);
        verify(repository).insertMeal(any(), stored.capture(), answerBy.capture(), eq(false), eq(null));
        assertThat(stored.getValue().itemName()).isEqualTo("Paneer Butter Masala");
        assertThat(stored.getValue().unitPrice()).isEqualByComparingTo("160.00");
        assertThat(stored.getValue().kitchenName()).isEqualTo("Amma's Kitchen");
        assertThat(answerBy.getValue()).isEqualTo(NOW.plusSeconds(24 * 3600));
        verify(repository).recordEvent(any(), eq(null), eq(CUSTOMER_ID), eq("CUSTOMER"), eq("REQUEST_SENT"), anyString());
        verify(notifier, times(1)).newRequest(any(), eq(CHEF), eq("Asha"), eq(1));
    }

    @Test
    void sameIdempotencyKeyReturnsTheSameRequest() {
        service.create(request(meal(1, "LUNCH")), KEY, USER);
        RequestRow first = row(RequestStatus.WAITING, CUSTOMER_ID);
        when(repository.findByEnrollmentKey(CUSTOMER_ID, KEY)).thenReturn(Optional.of(first));

        PlanRequestResponse again = service.create(request(meal(1, "LUNCH")), KEY, USER);

        assertThat(again.id()).isEqualTo(first.id());
        verify(repository, times(1)).insertRequest(any(), any(), any(), any(), any(), any());
    }

    @Test
    void twoMealsInOneSlotAreRefused() {
        assertCode(() -> service.create(request(meal(1, "LUNCH"), meal(1, "LUNCH")), KEY, USER), 400, "DUPLICATE_MEAL_SLOT");
    }

    @Test
    void sundayIsRefused() {
        assertCode(() -> service.create(request(meal(7, "LUNCH")), KEY, USER), 400, "INVALID_MEAL");
    }

    @Test
    void chefOutOfRangeIsRefused() {
        when(subscriptions.isAddressNearChef(CUSTOMER_ID, ADDRESS, CHEF, 10000)).thenReturn(false);
        assertCode(() -> service.create(request(meal(1, "LUNCH")), KEY, USER), 400, "CHEF_OUT_OF_RANGE");
    }

    @Test
    void fullChefIsRefused() {
        when(eligibility.hasRoom(any(), any(), anyInt(), anyString(), anyInt())).thenReturn(false);
        assertCode(() -> service.create(request(meal(1, "LUNCH")), KEY, USER), 409, "CHEF_FULL");
    }

    @Test
    void dishOffSaleIsRefused() {
        when(catalog.requireSellableOwnedItem(DISH, CHEF)).thenThrow(new ResponseStatusException(HttpStatus.CONFLICT));
        assertCode(() -> service.create(request(meal(1, "LUNCH")), KEY, USER), 409, "DISH_NOT_AVAILABLE");
    }

    @Test
    void catalogFailureStoresNothing() {
        when(catalog.requireSellableOwnedItem(DISH, CHEF)).thenThrow(new ResourceAccessException("down"));
        assertCode(() -> service.create(request(meal(1, "LUNCH")), KEY, USER), 503, "CATALOG_UNAVAILABLE");
        verify(repository, never()).insertRequest(any(), any(), any(), any(), any(), any());
    }

    @Test
    void secondOpenRequestIsRefused() {
        when(repository.insertRequest(any(), any(), any(), any(), any(), any())).thenThrow(new DuplicateKeyException("one open"));
        assertCode(() -> service.create(request(meal(1, "LUNCH")), KEY, USER), 409, "PLAN_REQUEST_ALREADY_OPEN");
    }

    @Test
    void anotherCustomersRequestIsNotFound() {
        RequestRow theirs = row(RequestStatus.WAITING, UUID.randomUUID());
        when(repository.findRequest(theirs.id())).thenReturn(Optional.of(theirs));
        assertCode(() -> service.getMine(theirs.id(), USER), 404, "PLAN_REQUEST_NOT_FOUND");
    }

    @Test
    void cancelClosesAnOpenRequest() {
        RequestRow mine = row(RequestStatus.WAITING, CUSTOMER_ID);
        when(repository.lockRequest(mine.id())).thenReturn(Optional.of(mine));
        when(repository.findRequest(mine.id())).thenReturn(Optional.of(mine));
        when(repository.closeRequest(any(), any(), anyString())).thenReturn(true);
        when(repository.chefsOf(mine.id())).thenReturn(List.of(CHEF));

        service.cancel(mine.id(), USER);

        verify(repository).closeRequest(mine.id(), RequestStatus.CANCELLED, "CUSTOMER_CANCELLED");
        verify(repository).recordEvent(eq(mine.id()), eq(null), eq(CUSTOMER_ID), eq("CUSTOMER"), eq("REQUEST_CANCELLED"), anyString());
        verify(notifier).requestClosed(mine.id(), CUSTOMER_ID, "CUSTOMER", "CUSTOMER_CANCELLED");
        verify(notifier).requestClosed(mine.id(), CHEF, "CHEF", "CUSTOMER_CANCELLED");
    }

    @Test
    void cancelOfAClosedRequestIsRefused() {
        RequestRow closed = row(RequestStatus.REJECTED, CUSTOMER_ID);
        when(repository.lockRequest(closed.id())).thenReturn(Optional.of(closed));
        assertCode(() -> service.cancel(closed.id(), USER), 409, "REQUEST_CLOSED");
        verify(repository, never()).closeRequest(any(), any(), any());
    }

    private static final UUID OTHER_CHEF = UUID.randomUUID();
    private static final UUID OTHER_DISH = UUID.randomUUID();

    private static MealRow mealRow(MealStatus status, boolean replacementUsed) {
        return new MealRow(UUID.randomUUID(), UUID.randomUUID(), 1, "LUNCH", CHEF, KITCHEN, "Amma's Kitchen", DISH,
            "Paneer Butter Masala", 2, new BigDecimal("160.00"), status, NOW.plusSeconds(3600), replacementUsed, true);
    }

    private RequestRow waiting(MealRow meal) {
        RequestRow r = new RequestRow(meal.requestId(), CUSTOMER_ID, "Asha", "Indiranagar", ADDRESS, "WEEKLY",
            RequestStatus.WAITING, null, "INR", null, NOW);
        when(repository.lockRequest(r.id())).thenReturn(Optional.of(r));
        when(repository.findRequest(r.id())).thenReturn(Optional.of(r));
        when(repository.findMeal(r.id(), meal.id())).thenReturn(Optional.of(meal));
        when(repository.liveMeals(r.id())).thenReturn(List.of(meal));
        when(repository.moveMeal(any(), any(), any(), any())).thenReturn(true);
        return r;
    }

    private SuggestionRow suggestion(MealRow meal, UUID dish, String name, String price, Integer day, String slot) {
        SuggestionRow s = new SuggestionRow(UUID.randomUUID(), meal.id(), dish, name, price == null ? null : new BigDecimal(price),
            day, slot, null, null, "WAITING_CUSTOMER");
        when(repository.openSuggestionForMeal(meal.id())).thenReturn(Optional.of(s));
        return s;
    }

    private MenuItem item(UUID id, String name, String price) {
        return new MenuItem(id, KITCHEN, name, "MAIN", "VEG", new BigDecimal(price), "INR", true, "ACTIVE");
    }

    @Test
    void acceptingADishSuggestionRepricesTheMeal() {
        MealRow meal = mealRow(MealStatus.SUGGESTED, false);
        RequestRow r = waiting(meal);
        suggestion(meal, OTHER_DISH, "Veg Biryani", "190.00", null, null);
        List<MealRow> live = statefulMeals(r, meal);

        assertThat(CustomPlanRules.weeklyPrice(live)).isEqualByComparingTo("320.00");
        PlanRequestResponse response = service.answerSuggestion(r.id(), meal.id(), new SuggestionAnswerRequest("ACCEPT"), USER);

        verify(repository).applyDish(meal.id(), OTHER_DISH, "Veg Biryani", new BigDecimal("190.00"));
        verify(repository).moveMeal(meal.id(), MealStatus.SUGGESTED, MealStatus.ACCEPTED, null);
        verify(repository).recordEvent(eq(r.id()), eq(meal.id()), eq(CUSTOMER_ID), eq("CUSTOMER"), eq("SUGGESTION_ACCEPTED"), anyString());
        // The live meals only change through what the service applied.
        assertThat(response.weeklyPrice()).isEqualByComparingTo("380.00");
    }

    /** liveMeals answers from a list that applyDish and moveMeal update, whatever the call order. */
    private List<MealRow> statefulMeals(RequestRow r, MealRow meal) {
        List<MealRow> live = new java.util.ArrayList<>(List.of(meal));
        when(repository.liveMeals(r.id())).thenAnswer(i -> List.copyOf(live));
        org.mockito.Mockito.doAnswer(i -> {
            MealRow m = live.get(0);
            live.set(0, new MealRow(m.id(), m.requestId(), m.isoDayOfWeek(), m.mealSlotCode(), m.chefIdentityId(), m.kitchenId(),
                m.kitchenName(), i.getArgument(1), i.getArgument(2), m.quantity(), i.getArgument(3), m.status(), m.answerBy(),
                m.replacementUsed(), m.suggestionUsed()));
            return null;
        }).when(repository).applyDish(any(), any(), any(), any());
        when(repository.moveMeal(any(), any(), any(), any())).thenAnswer(i -> {
            MealRow m = live.get(0);
            live.set(0, new MealRow(m.id(), m.requestId(), m.isoDayOfWeek(), m.mealSlotCode(), m.chefIdentityId(), m.kitchenId(),
                m.kitchenName(), m.menuItemId(), m.itemName(), m.quantity(), m.unitPrice(), i.getArgument(2), m.answerBy(),
                m.replacementUsed(), m.suggestionUsed()));
            return true;
        });
        return live;
    }

    @Test
    void acceptingTheLastSuggestionMakesTheRequestReadyToPay() {
        MealRow meal = mealRow(MealStatus.SUGGESTED, false);
        RequestRow r = waiting(meal);
        suggestion(meal, OTHER_DISH, "Veg Biryani", "190.00", null, null);
        statefulMeals(r, meal);
        when(repository.markReadyToPay(any(), any())).thenReturn(true);

        service.answerSuggestion(r.id(), meal.id(), new SuggestionAnswerRequest("ACCEPT"), USER);

        verify(repository).markReadyToPay(r.id(), NOW.plusSeconds(24 * 3600));
        verify(repository, times(1)).recordEvent(eq(r.id()), eq(null), eq(null), eq("SYSTEM"), eq("REQUEST_READY_TO_PAY"), anyString());
        verify(notifier).readyToPay(r.id(), CUSTOMER_ID);
    }

    @Test
    void acceptingASlotSuggestionIntoAnOccupiedSlotIsRefused() {
        MealRow meal = mealRow(MealStatus.SUGGESTED, false);
        RequestRow r = waiting(meal);
        suggestion(meal, null, null, null, 4, "DINNER");
        MealRow other = new MealRow(UUID.randomUUID(), r.id(), 4, "DINNER", OTHER_CHEF, UUID.randomUUID(), "Other", OTHER_DISH,
            "Dosa", 1, new BigDecimal("90.00"), MealStatus.ACCEPTED, null, false, false);
        when(repository.liveMeals(r.id())).thenReturn(List.of(meal, other));

        assertCode(() -> service.answerSuggestion(r.id(), meal.id(), new SuggestionAnswerRequest("ACCEPT"), USER), 409, "SLOT_NOT_AVAILABLE");

        verify(repository, never()).applySlot(any(), anyInt(), anyString());
        verify(repository, never()).moveMeal(any(), any(), any(), any());
        verify(repository, never()).moveSuggestion(any(), anyString(), anyString());
    }

    @Test
    void acceptingASlotSuggestionMovesTheMeal() {
        MealRow meal = mealRow(MealStatus.SUGGESTED, false);
        RequestRow r = waiting(meal);
        suggestion(meal, null, null, null, 4, "DINNER");
        service.answerSuggestion(r.id(), meal.id(), new SuggestionAnswerRequest("ACCEPT"), USER);
        verify(repository).applySlot(meal.id(), 4, "DINNER");
        verify(repository, never()).applyDish(any(), any(), any(), any());
    }

    @Test
    void decliningADishSuggestionIsRefused() {
        MealRow meal = mealRow(MealStatus.SUGGESTED, false);
        RequestRow r = waiting(meal);
        suggestion(meal, OTHER_DISH, "Veg Biryani", "190.00", null, null);
        assertCode(() -> service.answerSuggestion(r.id(), meal.id(), new SuggestionAnswerRequest("DECLINE"), USER), 400, "DECLINE_NOT_ALLOWED");
        verify(repository, never()).applyDish(any(), any(), any(), any());
    }

    @Test
    void answeringWithoutAnOpenSuggestionIsRefused() {
        MealRow meal = mealRow(MealStatus.SUGGESTED, false);
        RequestRow r = waiting(meal);
        assertCode(() -> service.answerSuggestion(r.id(), meal.id(), new SuggestionAnswerRequest("ACCEPT"), USER), 409, "NO_OPEN_SUGGESTION");
    }

    @Test
    void replacingAfterARejectCreatesANewWaitingMeal() {
        MealRow meal = mealRow(MealStatus.REJECTED, false);
        RequestRow r = waiting(meal);
        when(eligibility.kitchenOf(OTHER_CHEF)).thenReturn(Optional.of(new KitchenRef(UUID.randomUUID(), "Other", OTHER_CHEF)));
        when(subscriptions.isAddressNearChef(CUSTOMER_ID, ADDRESS, OTHER_CHEF, 10000)).thenReturn(true);
        when(catalog.requireSellableOwnedItem(OTHER_DISH, OTHER_CHEF)).thenReturn(item(OTHER_DISH, "Dosa", "90.00"));

        service.replaceChef(r.id(), meal.id(), new ReplaceChefRequest(OTHER_CHEF, OTHER_DISH, null), USER);

        verify(repository).moveMeal(meal.id(), MealStatus.REJECTED, MealStatus.REPLACED, null);
        ArgumentCaptor<NewMeal> stored = ArgumentCaptor.forClass(NewMeal.class);
        verify(repository).insertMeal(eq(r.id()), stored.capture(), eq(NOW.plusSeconds(24 * 3600)), eq(true), eq(meal.id()));
        assertThat(stored.getValue().chefIdentityId()).isEqualTo(OTHER_CHEF);
        assertThat(stored.getValue().isoDayOfWeek()).isEqualTo(1);
        assertThat(stored.getValue().quantity()).isEqualTo(2);
        verify(repository).recordEvent(eq(r.id()), eq(meal.id()), eq(CUSTOMER_ID), eq("CUSTOMER"), eq("MEAL_REPLACED"), anyString());
        verify(notifier).newRequestForReplacement(eq(r.id()), eq(OTHER_CHEF), any(), eq("Asha"), anyInt());
        verify(repository, never()).markReadyToPay(any(), any());
    }

    @Test
    void replacementChefAlreadyInTheRequestStillGetsANotice() {
        MealRow meal = mealRow(MealStatus.REJECTED, false);
        RequestRow r = waiting(meal);
        MealRow theirs = new MealRow(UUID.randomUUID(), r.id(), 3, "DINNER", OTHER_CHEF, UUID.randomUUID(), "Other", OTHER_DISH,
            "Dosa", 1, new BigDecimal("90.00"), MealStatus.ACCEPTED, null, false, false);
        when(repository.liveMeals(r.id())).thenReturn(List.of(meal, theirs));
        when(eligibility.kitchenOf(OTHER_CHEF)).thenReturn(Optional.of(new KitchenRef(UUID.randomUUID(), "Other", OTHER_CHEF)));
        when(subscriptions.isAddressNearChef(CUSTOMER_ID, ADDRESS, OTHER_CHEF, 10000)).thenReturn(true);
        when(catalog.requireSellableOwnedItem(OTHER_DISH, OTHER_CHEF)).thenReturn(item(OTHER_DISH, "Dosa", "90.00"));
        UUID newMeal = UUID.randomUUID();
        when(repository.insertMeal(eq(r.id()), any(), any(), eq(true), eq(meal.id()))).thenReturn(newMeal);

        service.replaceChef(r.id(), meal.id(), new ReplaceChefRequest(OTHER_CHEF, OTHER_DISH, null), USER);

        verify(notifier).newRequestForReplacement(eq(r.id()), eq(OTHER_CHEF), eq(newMeal), eq("Asha"), anyInt());
        verify(notifier, never()).newRequest(any(), any(), any(), anyInt());
    }

    @Test
    void acceptingASuggestedDishThatWentOffSaleIsRefused() {
        MealRow meal = mealRow(MealStatus.SUGGESTED, false);
        RequestRow r = waiting(meal);
        suggestion(meal, OTHER_DISH, "Veg Biryani", "190.00", null, null);
        when(catalog.requireSellableOwnedItem(OTHER_DISH, CHEF)).thenThrow(new ResponseStatusException(HttpStatus.CONFLICT));

        assertCode(() -> service.answerSuggestion(r.id(), meal.id(), new SuggestionAnswerRequest("ACCEPT"), USER), 409, "DISH_NOT_AVAILABLE");

        // a swap that carries a dish is checked the same way before anything moves
        MealRow target = new MealRow(UUID.randomUUID(), r.id(), 4, "DINNER", OTHER_CHEF, UUID.randomUUID(), "Other", OTHER_DISH,
            "Dosa", 1, new BigDecimal("90.00"), MealStatus.ACCEPTED, null, false, false);
        when(repository.findMeal(r.id(), target.id())).thenReturn(Optional.of(target));
        when(repository.openSuggestionForMeal(meal.id())).thenReturn(Optional.of(new SuggestionRow(UUID.randomUUID(), meal.id(),
            OTHER_DISH, "Veg Biryani", new BigDecimal("190.00"), 4, "DINNER", target.id(), null, "WAITING_CUSTOMER")));

        assertCode(() -> service.answerSuggestion(r.id(), meal.id(), new SuggestionAnswerRequest("ACCEPT"), USER), 409, "DISH_NOT_AVAILABLE");

        verify(repository, never()).applyDish(any(), any(), any(), any());
        verify(repository, never()).applySlot(any(), anyInt(), anyString());
        verify(repository, never()).moveMeal(any(), any(), any(), any());
        verify(repository, never()).moveSuggestion(any(), anyString(), anyString());
    }

    @Test
    void deletionPendingCustomerCanStillReadAndCancel() {
        CurrentUser leaving = new CurrentUser(CUSTOMER_ID, "uid", "+911", List.of("CUSTOMER"), "CUSTOMER");
        RequestRow mine = row(RequestStatus.WAITING, CUSTOMER_ID);
        when(repository.lockRequest(mine.id())).thenReturn(Optional.of(mine));
        when(repository.findRequest(mine.id())).thenReturn(Optional.of(mine));
        when(repository.listForCustomer(CUSTOMER_ID, 10)).thenReturn(List.of(mine));
        when(repository.closeRequest(any(), any(), anyString())).thenReturn(true);

        assertThat(service.listMine(leaving)).hasSize(1);
        assertThat(service.getMine(mine.id(), leaving).id()).isEqualTo(mine.id());
        service.eligibleChefs(ADDRESS, 1, "LUNCH", leaving);
        service.cancel(mine.id(), leaving);

        verify(repository).closeRequest(mine.id(), RequestStatus.CANCELLED, "CUSTOMER_CANCELLED");
    }

    @Test
    void deletionPendingCustomerCannotCreate() {
        CurrentUser leaving = new CurrentUser(CUSTOMER_ID, "uid", "+911", List.of("CUSTOMER"), "ALL");
        assertCode(() -> service.create(request(meal(1, "LUNCH")), KEY, leaving), 409, "ACCOUNT_DELETION_PENDING");

        MealRow meal = mealRow(MealStatus.REJECTED, false);
        RequestRow r = waiting(meal);
        assertCode(() -> service.replaceChef(r.id(), meal.id(), new ReplaceChefRequest(OTHER_CHEF, OTHER_DISH, null), leaving),
            409, "ACCOUNT_DELETION_PENDING");
        verify(repository, never()).insertRequest(any(), any(), any(), any(), any(), any());
        verify(repository, never()).insertMeal(any(), any(), any(), anyBoolean(), any());
    }

    @Test
    void replacingASuggestedMealUsesTheOneChance() {
        MealRow meal = mealRow(MealStatus.SUGGESTED, false);
        RequestRow r = waiting(meal);
        SuggestionRow s = suggestion(meal, OTHER_DISH, "Veg Biryani", "190.00", null, null);
        UUID anotherDish = UUID.randomUUID();
        when(catalog.requireSellableOwnedItem(anotherDish, CHEF)).thenReturn(item(anotherDish, "Dosa", "90.00"));

        service.replaceChef(r.id(), meal.id(), new ReplaceChefRequest(CHEF, anotherDish, 3), USER);

        verify(repository).moveMeal(meal.id(), MealStatus.SUGGESTED, MealStatus.REPLACED, null);
        verify(repository).moveSuggestion(s.id(), "WAITING_CUSTOMER", "DECLINED");
        verify(repository).insertMeal(eq(r.id()), any(NewMeal.class), any(), eq(true), eq(meal.id()));
    }

    @Test
    void sameChefAndSameDishIsRefused() {
        MealRow meal = mealRow(MealStatus.REJECTED, false);
        RequestRow r = waiting(meal);
        assertCode(() -> service.replaceChef(r.id(), meal.id(), new ReplaceChefRequest(CHEF, DISH, null), USER), 400, "SAME_MEAL");
    }

    @Test
    void secondReplacementIsRefused() {
        MealRow meal = mealRow(MealStatus.REJECTED, true);
        RequestRow r = waiting(meal);
        assertCode(() -> service.replaceChef(r.id(), meal.id(), new ReplaceChefRequest(OTHER_CHEF, OTHER_DISH, null), USER),
            409, "REPLACEMENT_ALREADY_USED");
    }

    @Test
    void replacementChefIsValidatedLikeANewMeal() {
        MealRow meal = mealRow(MealStatus.REJECTED, false);
        RequestRow r = waiting(meal);
        when(eligibility.kitchenOf(OTHER_CHEF)).thenReturn(Optional.of(new KitchenRef(UUID.randomUUID(), "Other", OTHER_CHEF)));
        when(subscriptions.isAddressNearChef(CUSTOMER_ID, ADDRESS, OTHER_CHEF, 10000)).thenReturn(false);
        assertCode(() -> service.replaceChef(r.id(), meal.id(), new ReplaceChefRequest(OTHER_CHEF, OTHER_DISH, null), USER),
            400, "CHEF_OUT_OF_RANGE");

        when(subscriptions.isAddressNearChef(CUSTOMER_ID, ADDRESS, OTHER_CHEF, 10000)).thenReturn(true);
        when(catalog.requireSellableOwnedItem(OTHER_DISH, OTHER_CHEF)).thenReturn(item(OTHER_DISH, "Dosa", "90.00"));
        when(eligibility.hasRoom(eq(OTHER_CHEF), any(), anyInt(), anyString(), anyInt())).thenReturn(false);
        assertCode(() -> service.replaceChef(r.id(), meal.id(), new ReplaceChefRequest(OTHER_CHEF, OTHER_DISH, null), USER),
            409, "CHEF_FULL");
        verify(repository, never()).insertMeal(any(), any(), any(), eq(true), any());
    }

    @Test
    void switchOffRefusesEverything() {
        properties.setEnabled(false);
        UUID id = UUID.randomUUID();
        assertCode(() -> service.create(request(meal(1, "LUNCH")), KEY, USER), 404, "CUSTOM_PLANS_DISABLED");
        assertCode(() -> service.listMine(USER), 404, "CUSTOM_PLANS_DISABLED");
        assertCode(() -> service.getMine(id, USER), 404, "CUSTOM_PLANS_DISABLED");
        assertCode(() -> service.cancel(id, USER), 404, "CUSTOM_PLANS_DISABLED");
        assertCode(() -> service.answerSuggestion(id, id, new SuggestionAnswerRequest("ACCEPT"), USER), 404, "CUSTOM_PLANS_DISABLED");
        assertCode(() -> service.replaceChef(id, id, new ReplaceChefRequest(OTHER_CHEF, OTHER_DISH, null), USER),
            404, "CUSTOM_PLANS_DISABLED");
        assertCode(() -> service.eligibleChefs(ADDRESS, 1, "LUNCH", USER), 404, "CUSTOM_PLANS_DISABLED");
    }

    private static MealRow mealRowDue(MealStatus status, Instant answerBy) {
        MealRow m = mealRow(status, false);
        return new MealRow(m.id(), m.requestId(), m.isoDayOfWeek(), m.mealSlotCode(), m.chefIdentityId(), m.kitchenId(),
            m.kitchenName(), m.menuItemId(), m.itemName(), m.quantity(), m.unitPrice(), status, answerBy, false, true);
    }

    private void replacementIsValid() {
        when(eligibility.kitchenOf(OTHER_CHEF)).thenReturn(Optional.of(new KitchenRef(UUID.randomUUID(), "Other", OTHER_CHEF)));
        when(subscriptions.isAddressNearChef(CUSTOMER_ID, ADDRESS, OTHER_CHEF, 10000)).thenReturn(true);
        when(catalog.requireSellableOwnedItem(OTHER_DISH, OTHER_CHEF)).thenReturn(item(OTHER_DISH, "Dosa", "90.00"));
    }

    @Test
    void answeringASuggestionIsRefusedFromTheDeadlineOnWithoutWaitingForTheSweep() {
        for (Instant late : List.of(NOW.minusSeconds(1), NOW)) {
            MealRow meal = mealRowDue(MealStatus.SUGGESTED, late);
            RequestRow r = waiting(meal);
            suggestion(meal, OTHER_DISH, "Veg Biryani", "190.00", null, null);
            assertCode(() -> service.answerSuggestion(r.id(), meal.id(), new SuggestionAnswerRequest("ACCEPT"), USER), 409, "REQUEST_CLOSED");
        }
        verify(repository, never()).applyDish(any(), any(), any(), any());
        verify(repository, never()).moveMeal(any(), any(), any(), any());
        verify(repository, never()).moveSuggestion(any(), anyString(), anyString());
    }

    @Test
    void answeringASuggestionStillWorksOneSecondBeforeTheDeadline() {
        MealRow meal = mealRowDue(MealStatus.SUGGESTED, NOW.plusSeconds(1));
        RequestRow r = waiting(meal);
        suggestion(meal, OTHER_DISH, "Veg Biryani", "190.00", null, null);
        service.answerSuggestion(r.id(), meal.id(), new SuggestionAnswerRequest("ACCEPT"), USER);
        verify(repository).moveMeal(meal.id(), MealStatus.SUGGESTED, MealStatus.ACCEPTED, null);
    }

    @Test
    void replacingAChefIsRefusedFromTheDeadlineOnWhetherTheMealWasRejectedOrSuggested() {
        replacementIsValid();
        for (MealStatus status : List.of(MealStatus.REJECTED, MealStatus.SUGGESTED)) {
            for (Instant late : List.of(NOW.minusSeconds(1), NOW)) {
                MealRow meal = mealRowDue(status, late);
                RequestRow r = waiting(meal);
                assertCode(() -> service.replaceChef(r.id(), meal.id(), new ReplaceChefRequest(OTHER_CHEF, OTHER_DISH, null), USER),
                    409, "REQUEST_CLOSED");
            }
        }
        verify(repository, never()).moveMeal(any(), any(), any(), any());
        verify(repository, never()).insertMeal(any(), any(), any(), anyBoolean(), any());
    }

    @Test
    void replacingAChefOneSecondBeforeTheDeadlineStartsTheNewChefsClock() {
        replacementIsValid();
        for (MealStatus status : List.of(MealStatus.REJECTED, MealStatus.SUGGESTED)) {
            MealRow meal = mealRowDue(status, NOW.plusSeconds(1));
            RequestRow r = waiting(meal);
            service.replaceChef(r.id(), meal.id(), new ReplaceChefRequest(OTHER_CHEF, OTHER_DISH, null), USER);
            verify(repository).moveMeal(meal.id(), status, MealStatus.REPLACED, null);
            verify(repository).insertMeal(eq(r.id()), any(), eq(NOW.plusSeconds(24 * 3600)), eq(true), eq(meal.id()));
        }
    }
}
