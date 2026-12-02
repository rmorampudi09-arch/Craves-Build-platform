package in.craves.subscription.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import in.craves.subscription.billing.SubscriptionBillingProperties;
import in.craves.subscription.billing.SubscriptionBillingRepository;
import in.craves.subscription.capacity.CapacityService;
import in.craves.subscription.credit.DayCreditRepository;
import in.craves.subscription.credit.DayCreditService;
import in.craves.subscription.exception.ApiException;
import in.craves.subscription.lifecycle.SubscriptionLifecycleRepository;
import in.craves.subscription.lifecycle.SubscriptionLifecycleRepository.PauseUsage;
import in.craves.subscription.occurrence.OccurrenceRepository;
import in.craves.subscription.plan.PlanImageRepository;
import in.craves.subscription.repository.SubscriptionRepository;
import in.craves.subscription.security.CurrentUser;
import in.craves.subscription.web.ApiDtos.CreateSubscriptionRequest;
import in.craves.subscription.web.ApiDtos.CustomerSubscriptionResponse;
import in.craves.subscription.web.ApiDtos.PlanResponse;
import in.craves.subscription.web.ApiDtos.PublicPlanResponse;
import in.craves.subscription.web.ApiDtos.SubscriptionResponse;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class SubscriptionServiceOwnershipTest {
    private static final UUID CHEF_ID = UUID.fromString("11111111-1111-4111-8111-111111111111");
    private static final UUID CUSTOMER_ID = UUID.fromString("33333333-3333-4333-8333-333333333333");
    private static final LocalDate TODAY = LocalDate.now(ZoneId.of("Asia/Kolkata"));

    private final SubscriptionRepository repository = mock(SubscriptionRepository.class);
    private final CapacityService capacityService = mock(CapacityService.class);
    private final PlanImageRepository planImages = mock(PlanImageRepository.class);
    private final SubscriptionBillingRepository billingRepository = mock(SubscriptionBillingRepository.class);
    private final SubscriptionLifecycleRepository lifecycleRepository = mock(SubscriptionLifecycleRepository.class);

    private final SubscriptionService service = new SubscriptionService(
        repository, capacityService, planImages, billing(true, 7),
        new DayCreditService(mock(DayCreditRepository.class), billingRepository, mock(OccurrenceRepository.class), false, Clock.systemUTC()), lifecycleRepository
    );

    private static final UUID SUBSCRIPTION_ID = UUID.fromString("55555555-5555-4555-8555-555555555555");
    private static final CurrentUser ADMIN = new CurrentUser(
        UUID.fromString("22222222-2222-4222-8222-222222222222"), "firebase-admin", "+917777777777", List.of("SUBSCRIPTION_ADMIN")
    );

    @Test
    void chefCannotUseAdministratorPlanListing() {
        CurrentUser chef = new CurrentUser(CHEF_ID, "firebase-chef", "+919999999999", List.of("CHEF"));

        assertThatThrownBy(() -> service.listAllPlans(chef))
            .isInstanceOf(ApiException.class)
            .extracting(error -> ((ApiException) error).getCode())
            .isEqualTo("ROLE_NOT_ALLOWED");
    }

    @Test
    void publicPlanDoesNotExposeChefIdentityWhenCapacityIsBookable() {
        UUID planId = UUID.fromString("44444444-4444-4444-8444-444444444444");
        PlanResponse stored = plan(CHEF_ID, "ACTIVE");
        when(repository.findActivePlanById(planId)).thenReturn(Optional.of(stored));
        when(capacityService.isPlanBookable(stored)).thenReturn(true);

        Object publicPlan = service.getPlan(planId);

        assertThat(publicPlan).hasNoNullFieldsOrPropertiesExcept("description", "imageUrl");
        assertThat(publicPlan.toString()).doesNotContain(CHEF_ID.toString());
    }

    @Test
    void publicPlanCarriesImageUrlOnlyWhenAnImageExists() {
        UUID planId = UUID.fromString("44444444-4444-4444-8444-444444444444");
        PlanResponse stored = plan(CHEF_ID, "ACTIVE");
        when(repository.findActivePlanById(planId)).thenReturn(Optional.of(stored));
        when(capacityService.isPlanBookable(stored)).thenReturn(true);

        assertThat(service.getPlan(planId).imageUrl()).isNull();

        String path = "/api/v1/subscriptions/plans/" + planId + "/image?v=1790000000";
        when(planImages.findImagePath(planId)).thenReturn(path);
        PublicPlanResponse withImage = service.getPlan(planId);

        assertThat(withImage.imageUrl()).isEqualTo(path);
    }

    @Test
    void planNotAcceptingSubscribersIsRejectedBeforeAnySubscriptionIsCreated() {
        CurrentUser customer = new CurrentUser(CUSTOMER_ID, "firebase-customer", "+918888888888", List.of("CUSTOMER"));
        UUID planId = UUID.fromString("44444444-4444-4444-8444-444444444444");
        PlanResponse stored = plan(CHEF_ID, "ACTIVE");
        when(repository.findActivePlanById(planId)).thenReturn(Optional.of(stored));
        when(repository.isPlanAcceptingSubscribers(planId)).thenReturn(false);
        when(capacityService.isPlanBookable(stored)).thenReturn(true);
        CreateSubscriptionRequest request = new CreateSubscriptionRequest(
            planId, LocalDate.now().plusDays(1), UUID.fromString("66666666-6666-4666-8666-666666666666"), null
        );

        assertThatThrownBy(() -> service.createSubscription(request, "enroll-key-0001", customer))
            .isInstanceOfSatisfying(ApiException.class, error -> {
                assertThat(error.getStatus()).isEqualTo(409);
                assertThat(error.getCode()).isEqualTo("PLAN_NOT_ACCEPTING_SUBSCRIBERS");
            });

        verify(repository, never()).createSubscription(any(), any(), any(), any(), any(), any());
    }

    @Test
    void addressFartherThanTenKilometresFromTheChefIsRejectedBeforeAnySubscriptionIsCreated() {
        CurrentUser customer = new CurrentUser(CUSTOMER_ID, "firebase-customer", "+918888888888", List.of("CUSTOMER"));
        UUID planId = UUID.fromString("44444444-4444-4444-8444-444444444444");
        UUID addressId = UUID.fromString("66666666-6666-4666-8666-666666666666");
        PlanResponse stored = plan(CHEF_ID, "ACTIVE");
        when(repository.findActivePlanById(planId)).thenReturn(Optional.of(stored));
        when(repository.isPlanAcceptingSubscribers(planId)).thenReturn(true);
        when(capacityService.isPlanBookable(stored)).thenReturn(true);
        when(repository.isAddressNearChef(CUSTOMER_ID, addressId, CHEF_ID, 10_000)).thenReturn(false);
        CreateSubscriptionRequest request = new CreateSubscriptionRequest(planId, LocalDate.now().plusDays(1), addressId, null);

        assertThatThrownBy(() -> service.createSubscription(request, "enroll-key-0001", customer))
            .isInstanceOfSatisfying(ApiException.class, error -> {
                assertThat(error.getStatus()).isEqualTo(400);
                assertThat(error.getCode()).isEqualTo("DELIVERY_ADDRESS_OUT_OF_RANGE");
            });

        verify(repository, never()).createSubscription(any(), any(), any(), any(), any(), any());
    }

    @Test
    void nearbyPlansNeedBothCoordinates() {
        assertThatThrownBy(() -> service.listActivePlans(17.44, null))
            .isInstanceOfSatisfying(ApiException.class, error -> assertThat(error.getCode()).isEqualTo("LOCATION_INCOMPLETE"));
        assertThatThrownBy(() -> service.listActivePlans(95.0, 78.37))
            .isInstanceOfSatisfying(ApiException.class, error -> assertThat(error.getCode()).isEqualTo("LOCATION_INVALID"));
    }

    @Test
    void missingPlanImageIsAnApiNotFound() {
        UUID planId = UUID.fromString("44444444-4444-4444-8444-444444444444");
        when(planImages.findVisibleImage(planId, null, false)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.getPlanImage(planId, null))
            .isInstanceOfSatisfying(ApiException.class, error -> {
                assertThat(error.getStatus()).isEqualTo(404);
                assertThat(error.getCode()).isEqualTo("PLAN_IMAGE_NOT_FOUND");
            });
    }

    @Test
    void planImageLookupCarriesWhoIsAskingAndOnlyAdminsAskAsAdmin() {
        UUID planId = UUID.fromString("44444444-4444-4444-8444-444444444444");
        CurrentUser customer = new CurrentUser(CUSTOMER_ID, "firebase-customer", "+918888888888", List.of("CUSTOMER"));
        when(planImages.findVisibleImage(planId, CUSTOMER_ID, false)).thenReturn(Optional.empty());
        when(planImages.findVisibleImage(planId, ADMIN.identityId(), true)).thenReturn(Optional.empty());

        // Both are refused here only because the mock holds no photo; the verify below is the point.
        assertThatThrownBy(() -> service.getPlanImage(planId, customer)).isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> service.getPlanImage(planId, ADMIN)).isInstanceOf(ApiException.class);

        org.mockito.Mockito.verify(planImages).findVisibleImage(planId, CUSTOMER_ID, false);
        org.mockito.Mockito.verify(planImages).findVisibleImage(planId, ADMIN.identityId(), true);
    }

    @Test
    void aNewSignUpGivesBackTheCustomersOtherUnpaidHoldWithTheSameChef() {
        SubscriptionResponse fresh = enrollment(SUBSCRIPTION_ID, Instant.now());
        SubscriptionResponse older = enrollment(UUID.fromString("77777777-7777-4777-8777-777777777777"), Instant.now());
        when(repository.findSubscriptionByEnrollmentKey(CUSTOMER_ID, "enroll-key-0002")).thenReturn(Optional.of(fresh));
        when(repository.listCustomerSubscriptions(CUSTOMER_ID)).thenReturn(List.of(fresh, older));
        stubCustomerView();

        service.createSubscription(enrollmentRequest(TODAY.plusDays(1)), "enroll-key-0002", CUSTOMER);

        verify(capacityService).releaseForPauseOrTerminal(eq(older), any(), any());
        verify(capacityService, never()).releaseForPauseOrTerminal(eq(fresh), any(), any());
        verify(capacityService).acquireEnrollmentHold(fresh);
    }

    @Test
    void replayingADayOldUnpaidSignUpDoesNotTakeTheHoldAgain() {
        SubscriptionResponse stale = enrollment(SUBSCRIPTION_ID, Instant.now().minusSeconds(25 * 3600));
        when(repository.findSubscriptionByEnrollmentKey(CUSTOMER_ID, "enroll-key-0003")).thenReturn(Optional.of(stale));
        stubCustomerView();

        service.createSubscription(enrollmentRequest(TODAY.plusDays(1)), "enroll-key-0003", CUSTOMER);

        verify(capacityService, never()).acquireEnrollmentHold(any());
    }

    @Test
    void startDateMoreThanSixtyDaysAheadIsRejected() {
        UUID planId = UUID.fromString("44444444-4444-4444-8444-444444444444");
        PlanResponse stored = plan(CHEF_ID, "ACTIVE");
        when(repository.findActivePlanById(planId)).thenReturn(Optional.of(stored));
        when(repository.isPlanAcceptingSubscribers(planId)).thenReturn(true);
        when(capacityService.isPlanBookable(stored)).thenReturn(true);

        assertThatThrownBy(() -> service.createSubscription(enrollmentRequest(TODAY.plusDays(61)), "enroll-key-0004", CUSTOMER))
            .isInstanceOfSatisfying(ApiException.class, error -> {
                assertThat(error.getStatus()).isEqualTo(400);
                assertThat(error.getCode()).isEqualTo("INVALID_START_DATE");
            });
        verify(repository, never()).createSubscription(any(), any(), any(), any(), any(), any());
    }

    @Test
    void soldOutPlanIsHiddenFromPublicDetail() {
        UUID planId = UUID.fromString("44444444-4444-4444-8444-444444444444");
        PlanResponse stored = plan(CHEF_ID, "ACTIVE");
        when(repository.findActivePlanById(planId)).thenReturn(Optional.of(stored));
        when(capacityService.isPlanBookable(stored)).thenReturn(false);

        assertThatThrownBy(() -> service.getPlan(planId))
            .isInstanceOf(ApiException.class)
            .extracting(error -> ((ApiException) error).getCode())
            .isEqualTo("PLAN_NOT_BOOKABLE");
    }

    @Test
    void customerSubscriptionResponseDoesNotExposeIdentityIds() {
        CurrentUser customer = new CurrentUser(CUSTOMER_ID, "firebase-customer", "+918888888888", List.of("CUSTOMER"));
        UUID subscriptionId = UUID.fromString("55555555-5555-4555-8555-555555555555");
        SubscriptionResponse stored = new SubscriptionResponse(
            subscriptionId,
            CUSTOMER_ID,
            UUID.fromString("44444444-4444-4444-8444-444444444444"),
            CHEF_ID,
            "ACTIVE",
            LocalDate.now(),
            null,
            LocalDate.now().plusDays(1),
            UUID.fromString("66666666-6666-4666-8666-666666666666"),
            null,
            Instant.parse("2026-07-30T00:00:00Z"),
            Instant.parse("2026-07-30T00:00:00Z"),
            "Weekly meals",
            "WEEKLY",
            new BigDecimal("1200.00"),
            "INR",
            TODAY.plusDays(10),
            "/api/v1/subscriptions/plans/44444444-4444-4444-8444-444444444444/image?v=1790000000"
        );
        when(repository.findSubscriptionById(subscriptionId)).thenReturn(Optional.of(stored));
        when(lifecycleRepository.currentBillStart(eq(subscriptionId), any())).thenReturn(LocalDate.now());
        when(lifecycleRepository.pauseUsage(subscriptionId)).thenReturn(new PauseUsage(null, 0, null, null));

        CustomerSubscriptionResponse response = service.getMine(subscriptionId, customer);

        assertThat(response.toString()).doesNotContain(CUSTOMER_ID.toString(), CHEF_ID.toString());
        assertThat(response.planName()).isEqualTo("Weekly meals");
        assertThat(response.billingPeriod()).isEqualTo("WEEKLY");
        assertThat(response.amount()).isEqualByComparingTo("1200.00");
        assertThat(response.currency()).isEqualTo("INR");
        // The cycle starting in 10 days is charged 7 days early.
        assertThat(response.nextBillingDate()).isEqualTo(TODAY.plusDays(3));
        assertThat(response.planImageUrl()).endsWith("/image?v=1790000000");
    }

    @Test
    void nextChargeDateIsTheBillingLeadBeforeTheNextCycleAndNeverInThePast() {
        LocalDate today = LocalDate.parse("2026-10-11");
        assertThat(SubscriptionService.nextChargeDate(LocalDate.parse("2026-10-25"), billing(true, 7), today))
            .isEqualTo("2026-10-18");
        // A weekly cycle that already started: its successor is charged now, not a week late.
        assertThat(SubscriptionService.nextChargeDate(LocalDate.parse("2026-10-15"), billing(true, 7), today))
            .isEqualTo(today);
        assertThat(SubscriptionService.nextChargeDate(null, billing(true, 7), today)).isNull();
        // With automatic billing off nothing renews, so no date is promised.
        assertThat(SubscriptionService.nextChargeDate(LocalDate.parse("2026-10-25"), billing(false, 7), today)).isNull();
    }

    @Test
    void adminResumeCarriesPausedPaidDaysForward() {
        when(repository.findSubscriptionById(SUBSCRIPTION_ID)).thenReturn(Optional.of(subscription("PAUSED", null)));

        service.adminChangeStatus(SUBSCRIPTION_ID, "ACTIVE", "Customer asked by phone", ADMIN);

        // With no next service date the admin resume starts today.
        verify(billingRepository).applyPauseCredit(eq(SUBSCRIPTION_ID), eq(TODAY), any());
        // The status change only applies if nobody changed the plan since it was read.
        verify(repository).updateSubscriptionStatus(SUBSCRIPTION_ID, "PAUSED", "ACTIVE", "Customer asked by phone", ADMIN.identityId());
    }

    @Test
    void adminActivationOfAnUnpaidSignUpAppliesNoCredit() {
        when(repository.findSubscriptionById(SUBSCRIPTION_ID)).thenReturn(Optional.of(subscription("PENDING_PAYMENT", null)));

        service.adminChangeStatus(SUBSCRIPTION_ID, "ACTIVE", "Paid by bank transfer", ADMIN);

        verify(billingRepository, never()).applyPauseCredit(any(), any(), any());
    }

    @Test
    void adminPauseCancelsQueuedMeals() {
        assertAdminChangeCancelsQueuedMeals("PAUSED");
    }

    @Test
    void adminCancelCancelsQueuedMeals() {
        assertAdminChangeCancelsQueuedMeals("CANCELLED");
    }

    @Test
    void adminExpireCancelsQueuedMeals() {
        assertAdminChangeCancelsQueuedMeals("EXPIRED");
    }

    @Test
    void adminPaymentFailedLeavesMeals() {
        when(repository.findSubscriptionById(SUBSCRIPTION_ID)).thenReturn(Optional.of(subscription("ACTIVE", null)));

        service.adminChangeStatus(SUBSCRIPTION_ID, "PAYMENT_FAILED", "Bank reversed the payment", ADMIN);

        verify(lifecycleRepository, never()).cancelUndispatchedOccurrences(any(), any(), any());
    }

    @Test
    void adminMovingAPausedPlanElsewhereEndsItsPause() {
        when(repository.findSubscriptionById(SUBSCRIPTION_ID)).thenReturn(Optional.of(subscription("PAUSED", null)));

        service.adminChangeStatus(SUBSCRIPTION_ID, "CANCELLED", "Customer asked by phone", ADMIN);

        // Otherwise a later admin pause would carry the old restart date and be restarted by the sweep.
        verify(lifecycleRepository).closePause(eq(SUBSCRIPTION_ID), any());
    }

    // The order worker sends every READY_FOR_ORDER meal without checking the plan's status.
    private void assertAdminChangeCancelsQueuedMeals(String target) {
        when(repository.findSubscriptionById(SUBSCRIPTION_ID)).thenReturn(Optional.of(subscription("ACTIVE", null)));

        service.adminChangeStatus(SUBSCRIPTION_ID, target, "Customer asked by phone", ADMIN);

        verify(lifecycleRepository).cancelUndispatchedOccurrences(SUBSCRIPTION_ID, ADMIN.identityId(), "ADMIN_STATUS_CHANGE");
    }

    private static final CurrentUser CUSTOMER = new CurrentUser(CUSTOMER_ID, "firebase-customer", "+918888888888", List.of("CUSTOMER"));

    private static CreateSubscriptionRequest enrollmentRequest(LocalDate startDate) {
        return new CreateSubscriptionRequest(
            UUID.fromString("44444444-4444-4444-8444-444444444444"), startDate, UUID.fromString("66666666-6666-4666-8666-666666666666"), null
        );
    }

    private static SubscriptionResponse enrollment(UUID id, Instant createdAt) {
        return new SubscriptionResponse(
            id, CUSTOMER_ID, UUID.fromString("44444444-4444-4444-8444-444444444444"), CHEF_ID, "PENDING_PAYMENT",
            TODAY.plusDays(1), null, null, UUID.fromString("66666666-6666-4666-8666-666666666666"), null,
            createdAt, createdAt, "Weekly meals", "WEEKLY", new BigDecimal("1200.00"), "INR", null, null
        );
    }

    private void stubCustomerView() {
        when(lifecycleRepository.currentBillStart(any(), any())).thenReturn(TODAY);
        when(lifecycleRepository.pauseUsage(any())).thenReturn(new PauseUsage(null, 0, null, null));
    }

    private static SubscriptionResponse subscription(String status, LocalDate nextServiceDate) {
        return new SubscriptionResponse(
            SUBSCRIPTION_ID, CUSTOMER_ID, UUID.fromString("44444444-4444-4444-8444-444444444444"), CHEF_ID, status,
            TODAY.minusDays(14), null, nextServiceDate, UUID.fromString("66666666-6666-4666-8666-666666666666"), null,
            Instant.parse("2026-07-30T00:00:00Z"), Instant.parse("2026-07-30T00:00:00Z"),
            "Weekly meals", "WEEKLY", new BigDecimal("1200.00"), "INR", TODAY, null
        );
    }

    private static SubscriptionBillingProperties billing(boolean generatorEnabled, int horizonDays) {
        SubscriptionBillingProperties properties = new SubscriptionBillingProperties();
        properties.setGeneratorEnabled(generatorEnabled);
        properties.setHorizonDays(horizonDays);
        return properties;
    }

    private static PlanResponse plan(UUID chefIdentityId, String status) {
        return new PlanResponse(
            UUID.fromString("44444444-4444-4444-8444-444444444444"),
            "WEEKLY-01",
            chefIdentityId,
            "Weekly meals",
            "Chef plan",
            "WEEKLY",
            new BigDecimal("1200.00"),
            "INR",
            status,
            Instant.parse("2026-07-30T00:00:00Z"),
            Instant.parse("2026-07-30T00:00:00Z")
        );
    }
}
