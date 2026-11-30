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

import in.craves.subscription.custom.CustomPlanModels.CreatePlanMeal;
import in.craves.subscription.custom.CustomPlanModels.CreatePlanRequest;
import in.craves.subscription.custom.CustomPlanModels.KitchenRef;
import in.craves.subscription.custom.CustomPlanModels.NewMeal;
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
    private CustomPlanRequestService service;

    @BeforeEach
    void setUp() {
        properties.setEnabled(true);
        service = new CustomPlanRequestService(properties, repository, eligibility, catalog, subscriptions,
            Clock.fixed(NOW, ZoneOffset.UTC));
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

        service.cancel(mine.id(), USER);

        verify(repository).closeRequest(mine.id(), RequestStatus.CANCELLED, "CUSTOMER_CANCELLED");
        verify(repository).recordEvent(eq(mine.id()), eq(null), eq(CUSTOMER_ID), eq("CUSTOMER"), eq("REQUEST_CANCELLED"), anyString());
    }

    @Test
    void cancelOfAClosedRequestIsRefused() {
        RequestRow closed = row(RequestStatus.REJECTED, CUSTOMER_ID);
        when(repository.lockRequest(closed.id())).thenReturn(Optional.of(closed));
        assertCode(() -> service.cancel(closed.id(), USER), 409, "REQUEST_CLOSED");
        verify(repository, never()).closeRequest(any(), any(), any());
    }

    @Test
    void switchOffRefusesEverything() {
        properties.setEnabled(false);
        UUID id = UUID.randomUUID();
        assertCode(() -> service.create(request(meal(1, "LUNCH")), KEY, USER), 404, "CUSTOM_PLANS_DISABLED");
        assertCode(() -> service.listMine(USER), 404, "CUSTOM_PLANS_DISABLED");
        assertCode(() -> service.getMine(id, USER), 404, "CUSTOM_PLANS_DISABLED");
        assertCode(() -> service.cancel(id, USER), 404, "CUSTOM_PLANS_DISABLED");
    }
}
