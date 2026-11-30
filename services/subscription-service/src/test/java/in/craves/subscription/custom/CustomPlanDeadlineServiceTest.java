package in.craves.subscription.custom;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import in.craves.subscription.custom.CustomPlanModels.KitchenRef;
import in.craves.subscription.custom.CustomPlanModels.MealRow;
import in.craves.subscription.custom.CustomPlanModels.MealStatus;
import in.craves.subscription.custom.CustomPlanModels.RequestRow;
import in.craves.subscription.custom.CustomPlanModels.RequestStatus;
import in.craves.subscription.custom.CustomPlanModels.SuggestionRow;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

class CustomPlanDeadlineServiceTest {
    private static final Instant NOW = Instant.parse("2026-12-02T06:00:00Z");
    private static final Instant LATE = NOW.minusSeconds(60);
    private static final UUID CHEF = UUID.randomUUID();
    private static final UUID OTHER_CHEF = UUID.randomUUID();

    private final CustomPlanRepository repository = mock(CustomPlanRepository.class);
    private final CustomPlanEligibility eligibility = mock(CustomPlanEligibility.class);
    private final CustomPlanChefService chefs = mock(CustomPlanChefService.class);
    private final CustomPlanSwapService swaps = mock(CustomPlanSwapService.class);
    private final CustomPlanProperties properties = new CustomPlanProperties();
    private final CustomPlanNotifier notifier = mock(CustomPlanNotifier.class);
    private CustomPlanDeadlineService service;

    @BeforeEach
    void setUp() {
        properties.setChefAnswerHours(12);
        service = new CustomPlanDeadlineService(repository, eligibility, chefs, swaps, properties, notifier,
            new TransactionTemplate(mock(PlatformTransactionManager.class)));
        when(repository.mealsOfInactiveKitchens(50)).thenReturn(List.of());
        when(repository.overdueMeals(NOW, 50)).thenReturn(List.of());
        when(repository.overduePayments(NOW, 50)).thenReturn(List.of());
        when(repository.closeRequest(any(), any(), anyString())).thenReturn(true);
        when(repository.chefsOf(any())).thenReturn(List.of(CHEF));
    }

    private static RequestRow request(RequestStatus status, Instant payBy) {
        return new RequestRow(UUID.randomUUID(), UUID.randomUUID(), "Asha", "Indiranagar", UUID.randomUUID(), "WEEKLY",
            status, null, "INR", payBy, NOW.minusSeconds(86400));
    }

    private static MealRow meal(RequestRow r, UUID chef, MealStatus status, Instant answerBy) {
        return new MealRow(UUID.randomUUID(), r.id(), 1, "LUNCH", chef, UUID.randomUUID(), "K", UUID.randomUUID(), "Dish", 2,
            new BigDecimal("100.00"), status, answerBy, false, false);
    }

    /** Puts the meal in the overdue list and makes the lock and re-read return it as it is. */
    private RequestRow overdue(MealRow m, RequestRow r) {
        when(repository.overdueMeals(NOW, 50)).thenReturn(List.of(m));
        when(repository.lockRequest(r.id())).thenReturn(Optional.of(r));
        when(repository.findMeal(r.id(), m.id())).thenReturn(Optional.of(m));
        return r;
    }

    @Test
    void lateChefCountsAsReject() {
        RequestRow r = request(RequestStatus.WAITING, null);
        MealRow m = meal(r, CHEF, MealStatus.WAITING_CHEF, LATE);
        overdue(m, r);

        assertThat(service.settleOverdue(NOW)).isEqualTo(1);

        verify(chefs).chefRejected(r, m, null, "SYSTEM");
    }

    @Test
    void lateCustomerEndsTheRequestAsExpired() {
        RequestRow r = request(RequestStatus.WAITING, null);
        MealRow m = meal(r, CHEF, MealStatus.SUGGESTED, LATE);
        overdue(m, r);

        assertThat(service.settleOverdue(NOW)).isEqualTo(1);

        verify(repository).closeRequest(r.id(), RequestStatus.EXPIRED, "CUSTOMER_TIMEOUT");
        verify(notifier).requestClosed(r.id(), r.customerIdentityId(), "CUSTOMER", "CUSTOMER_TIMEOUT");
        verify(notifier).requestClosed(r.id(), CHEF, "CHEF", "CUSTOMER_TIMEOUT");
    }

    @Test
    void lateSwapAnswerCountsAsNo() {
        RequestRow r = request(RequestStatus.WAITING, null);
        MealRow asking = meal(r, CHEF, MealStatus.SWAP_ASKED, LATE);
        MealRow target = meal(r, OTHER_CHEF, MealStatus.WAITING_CHEF, LATE);
        SuggestionRow swap = new SuggestionRow(UUID.randomUUID(), asking.id(), null, null, null, 1, "LUNCH", target.id(), null,
            "WAITING_OTHER_CHEF");
        overdue(asking, r);
        when(repository.openSuggestionForMeal(asking.id())).thenReturn(Optional.of(swap));
        when(repository.findMeal(r.id(), target.id())).thenReturn(Optional.of(target));

        assertThat(service.settleOverdue(NOW)).isEqualTo(1);

        verify(swaps).declined(r, asking, swap);
        verify(repository).moveMeal(target.id(), MealStatus.WAITING_CHEF, MealStatus.WAITING_CHEF, NOW.plusSeconds(12 * 3600));
    }

    @Test
    void silentSwapTargetGetsAFreshDeadlineNotAReject() {
        RequestRow r = request(RequestStatus.WAITING, null);
        MealRow asking = meal(r, CHEF, MealStatus.SWAP_ASKED, LATE);
        MealRow target = meal(r, OTHER_CHEF, MealStatus.WAITING_CHEF, LATE);
        SuggestionRow swap = new SuggestionRow(UUID.randomUUID(), asking.id(), null, null, null, 1, "LUNCH", target.id(), null,
            "WAITING_OTHER_CHEF");
        // the target is listed too, and even before the asking meal; the sweep must still handle the swap first
        when(repository.overdueMeals(NOW, 50)).thenReturn(List.of(target, asking));
        when(repository.lockRequest(r.id())).thenReturn(Optional.of(r));
        when(repository.findMeal(r.id(), asking.id())).thenReturn(Optional.of(asking));
        when(repository.findMeal(r.id(), target.id())).thenReturn(Optional.of(target));
        when(repository.openSuggestionForMeal(asking.id())).thenReturn(Optional.of(swap));
        when(repository.openSwapTargeting(target.id())).thenReturn(Optional.of(swap));

        assertThat(service.settleOverdue(NOW)).isEqualTo(1);

        verify(swaps).declined(r, asking, swap);
        verify(repository).moveMeal(target.id(), MealStatus.WAITING_CHEF, MealStatus.WAITING_CHEF, NOW.plusSeconds(12 * 3600));
        verify(chefs, never()).chefRejected(any(), any(), any(), anyString());
    }

    @Test
    void silentSwapTargetIsToldTheirClockRestarted() {
        RequestRow r = request(RequestStatus.WAITING, null);
        MealRow asking = meal(r, CHEF, MealStatus.SWAP_ASKED, LATE);
        MealRow target = meal(r, OTHER_CHEF, MealStatus.WAITING_CHEF, LATE);
        SuggestionRow swap = new SuggestionRow(UUID.randomUUID(), asking.id(), null, null, null, 1, "LUNCH", target.id(), null,
            "WAITING_OTHER_CHEF");
        overdue(asking, r);
        when(repository.openSuggestionForMeal(asking.id())).thenReturn(Optional.of(swap));
        when(repository.findMeal(r.id(), target.id())).thenReturn(Optional.of(target));

        service.settleOverdue(NOW);

        verify(notifier).answerNeeded(r.id(), OTHER_CHEF, target.id(), "Asha");
    }

    @Test
    void unusedReplacementChanceRejectsTheRequest() {
        RequestRow r = request(RequestStatus.WAITING, null);
        MealRow m = meal(r, CHEF, MealStatus.REJECTED, LATE);
        overdue(m, r);

        assertThat(service.settleOverdue(NOW)).isEqualTo(1);

        verify(repository).closeRequest(r.id(), RequestStatus.REJECTED, "CHEF_REJECTED");
        verify(notifier).requestClosed(r.id(), r.customerIdentityId(), "CUSTOMER", "CHEF_REJECTED");
        verify(notifier).requestClosed(r.id(), CHEF, "CHEF", "CHEF_REJECTED");
    }

    @Test
    void latePaymentExpiresTheRequest() {
        RequestRow r = request(RequestStatus.READY_TO_PAY, LATE);
        when(repository.overduePayments(NOW, 50)).thenReturn(List.of(r.id()));
        when(repository.lockRequest(r.id())).thenReturn(Optional.of(r));

        assertThat(service.settleOverdue(NOW)).isEqualTo(1);

        verify(repository).closeRequest(r.id(), RequestStatus.EXPIRED, "PAYMENT_TIMEOUT");
        verify(notifier).requestClosed(r.id(), r.customerIdentityId(), "CUSTOMER", "PAYMENT_TIMEOUT");
        verify(notifier).requestClosed(r.id(), CHEF, "CHEF", "PAYMENT_TIMEOUT");
    }

    @Test
    void inactiveKitchenCountsAsReject() {
        RequestRow r = request(RequestStatus.WAITING, null);
        MealRow m = meal(r, CHEF, MealStatus.ACCEPTED, null);
        when(repository.mealsOfInactiveKitchens(50)).thenReturn(List.of(m));
        when(repository.lockRequest(r.id())).thenReturn(Optional.of(r));
        when(repository.findMeal(r.id(), m.id())).thenReturn(Optional.of(m));
        when(eligibility.kitchenOf(CHEF)).thenReturn(Optional.empty());

        assertThat(service.settleOverdue(NOW)).isEqualTo(1);

        verify(chefs).chefRejected(eq(r), eq(m), eq(null), eq("SYSTEM"), contains("KITCHEN_INACTIVE"));
    }

    @Test
    void anAnsweredOrClosedItemIsSkippedAndNotCounted() {
        RequestRow open = request(RequestStatus.WAITING, null);
        MealRow answered = meal(open, CHEF, MealStatus.WAITING_CHEF, LATE);
        overdue(answered, open);
        when(repository.findMeal(open.id(), answered.id()))
            .thenReturn(Optional.of(meal(open, CHEF, MealStatus.ACCEPTED, null)));

        assertThat(service.settleOverdue(NOW)).isZero();

        RequestRow closed = request(RequestStatus.EXPIRED, null);
        MealRow m = meal(closed, CHEF, MealStatus.WAITING_CHEF, LATE);
        overdue(m, closed);

        assertThat(service.settleOverdue(NOW)).isZero();
        verify(chefs, never()).chefRejected(any(), any(), any(), anyString());
    }

    @Test
    void oneFailureDoesNotStopTheBatch() {
        RequestRow bad = request(RequestStatus.WAITING, null);
        RequestRow good = request(RequestStatus.WAITING, null);
        MealRow first = meal(bad, CHEF, MealStatus.WAITING_CHEF, LATE);
        MealRow second = meal(good, CHEF, MealStatus.WAITING_CHEF, LATE);
        when(repository.overdueMeals(NOW, 50)).thenReturn(List.of(first, second));
        when(repository.lockRequest(bad.id())).thenThrow(new IllegalStateException("boom"));
        when(repository.lockRequest(good.id())).thenReturn(Optional.of(good));
        when(repository.findMeal(good.id(), second.id())).thenReturn(Optional.of(second));

        assertThat(service.settleOverdue(NOW)).isEqualTo(1);

        verify(chefs).chefRejected(good, second, null, "SYSTEM");
    }

    private static String contains(String part) {
        return org.mockito.ArgumentMatchers.contains(part);
    }
}
