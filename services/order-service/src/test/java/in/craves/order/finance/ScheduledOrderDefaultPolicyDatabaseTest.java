package in.craves.order.finance;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.mock;

import in.craves.order.config.ChefAcceptanceWindowProperties;
import in.craves.order.delivery.DeliveryCodeService;
import in.craves.order.event.ChefAcceptedOrderEventFactory;
import in.craves.order.event.RefundRequestedEventFactory;
import in.craves.order.exception.OrderApiException;
import in.craves.order.outbox.OrderCancelledEventWriter;
import in.craves.order.outbox.OrderDomainOutboxRepository;
import in.craves.order.schedule.DefaultSchedulePolicy;
import in.craves.order.schedule.ScheduledOrderAnswers;
import in.craves.order.schedule.ScheduledOrderModels.ChefResponseAction;
import in.craves.order.schedule.ScheduledOrderModels.ChefScheduleResponseRequest;
import in.craves.order.schedule.ScheduledOrderModels.ChefScheduledOrderView;
import in.craves.order.schedule.ScheduledOrderModels.CreateScheduleRequest;
import in.craves.order.schedule.ScheduledOrderModels.KitchenResponseStatus;
import in.craves.order.schedule.ScheduledOrderModels.Page;
import in.craves.order.schedule.ScheduledOrderModels.PaymentGate;
import in.craves.order.schedule.ScheduledOrderModels.SchedulePolicyRequest;
import in.craves.order.schedule.ScheduledOrderModels.ScheduleStatus;
import in.craves.order.schedule.ScheduledOrderService;
import in.craves.order.security.CravesPrincipal;
import in.craves.order.service.ChefAcceptanceResolutionService;
import in.craves.order.service.ChefAcceptanceService;
import in.craves.order.service.NotificationInternalClient;
import in.craves.order.service.NotificationOutboxRepository;
import in.craves.order.service.PaymentCallbackService;
import in.craves.order.subscription.SubscriptionOrderRepository;
import in.craves.order.web.ApiDtos.ChefAcceptRequest;
import in.craves.order.web.ApiDtos.ChefRejectRequest;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;

/** M08 on PostgreSQL: the configured policy covers kitchens without a staff row, and a chef's refusal of the paid order is refunded. */
@EnabledIfEnvironmentVariable(named = "LEDGER_TEST_JDBC_URL", matches = ".+")
class ScheduledOrderDefaultPolicyDatabaseTest extends FinancialCheckoutDatabaseTest {
    private static final String BEFORE = "PAYMENT_BEFORE_CHEF_CONFIRMATION";
    private final CravesPrincipal staff = new CravesPrincipal(UUID.randomUUID(), "", Set.of("ADMIN"));

    @Override
    void registerAdditionalOwners() {
        context.registerBean(ChefAcceptanceResolutionService.class);
        context.registerBean(RefundRequestedEventFactory.class);
        context.registerBean(OrderDomainOutboxRepository.class);
        context.registerBean(NotificationOutboxRepository.class);
        context.registerBean(SubscriptionOrderRepository.class);
        context.registerBean(OrderCancelledEventWriter.class, () -> mock(OrderCancelledEventWriter.class));
    }

    private ScheduledOrderService schedules(boolean enabled, String lead, String horizon, String gate) {
        return new ScheduledOrderService(new NamedParameterJdbcTemplate(jdbc), json, Clock.systemUTC(),
            new DefaultSchedulePolicy(enabled, lead, horizon, gate));
    }

    private ScheduledOrderService on() {
        return schedules(true, "120", "10080", BEFORE);
    }

    private CreateScheduleRequest in(Duration time) {
        return new CreateScheduleRequest(Instant.now().plus(time), "Asia/Kolkata");
    }

    @Test
    void aKitchenWithoutARowUsesTheConfiguredPolicyOnlyWhenItIsOn() {
        UUID checkout = checkout().id();
        var off = schedules(false, "120", "10080", BEFORE);
        assertEquals(List.of("SCHEDULE_POLICY_NOT_ACTIVE"), off.capability(actor, checkout).blockers());
        assertThrows(OrderApiException.class, () -> off.createSchedule(actor, checkout, "schedule-key-0001", in(Duration.ofHours(3))));

        var capability = on().capability(actor, checkout);
        assertTrue(capability.supported());
        assertEquals(120, capability.effectiveMinLeadMinutes());
        assertEquals(10_080, capability.effectiveMaxHorizonMinutes());
        assertEquals(PaymentGate.PAYMENT_BEFORE_CHEF_CONFIRMATION, capability.paymentGate());
        // Staff still see that the kitchen has no policy of its own.
        assertThrows(OrderApiException.class, () -> on().getPolicy(staff, kitchen));
    }

    @Test
    void aStaffRowAlwaysWinsAlsoAnInactiveOne() {
        UUID checkout = checkout().id();
        on().upsertPolicy(staff, kitchen, new SchedulePolicyRequest(false, 60, 600, PaymentGate.PAYMENT_AFTER_ALL_CHEFS_CONFIRM, null), "Kitchen asked not to be scheduled");
        assertEquals(List.of("SCHEDULE_POLICY_NOT_ACTIVE"), on().capability(actor, checkout).blockers());
        on().upsertPolicy(staff, kitchen, new SchedulePolicyRequest(true, 60, 600, PaymentGate.PAYMENT_AFTER_ALL_CHEFS_CONFIRM, 1), "Kitchen may be scheduled again");
        var capability = on().capability(actor, checkout);
        assertEquals(60, capability.effectiveMinLeadMinutes());
        assertEquals(PaymentGate.PAYMENT_AFTER_ALL_CHEFS_CONFIRM, capability.paymentGate());
    }

    @Test
    void anInvalidDefaultStaysOff() {
        UUID checkout = checkout().id();
        for (String[] bad : new String[][]{{"120", "120", BEFORE}, {"-1", "600", BEFORE}, {"two hours", "600", BEFORE}, {"120", "600000", BEFORE}, {"120", "600", "PAY_LATER"}}) {
            assertFalse(schedules(true, bad[0], bad[1], bad[2]).capability(actor, checkout).supported(), String.join(" ", bad));
        }
    }

    @Test
    void aPaidScheduledOrderTheChefDeclinesAsksForAFullRefund() {
        var checkout = checkout();
        assertThrows(OrderApiException.class, () -> on().createSchedule(actor, checkout.id(), "schedule-key-0002", in(Duration.ofMinutes(60))));
        var schedule = tx.execute(s -> on().createSchedule(actor, checkout.id(), "schedule-key-0003", in(Duration.ofHours(3))));
        assertEquals(ScheduleStatus.PENDING_CHEF_CONFIRMATION, schedule.status());
        assertTrue(on().paymentEligibility(checkout.id()).paymentEligible());
        new PaymentCallbackService(jdbc, mock(NotificationInternalClient.class), new ChefAcceptanceWindowProperties()).markCheckoutPaid(checkout.id(), null, "Paid");

        UUID order = checkout.orders().getFirst().id();
        context.getBean(ChefAcceptanceResolutionService.class).reject(new CravesPrincipal(chef, "", Set.of("CHEF")), order,
            new ChefRejectRequest("Closed that day"), UUID.randomUUID(), "decline-scheduled-1");

        assertEquals("SCHEDULED", jdbc.queryForObject("SELECT fulfilment_mode FROM order_schema.customer_order", String.class));
        assertEquals("CHEF_REJECTED", jdbc.queryForObject("SELECT status FROM order_schema.customer_order", String.class));
        assertEquals(checkout.grandTotal(), jdbc.queryForObject("SELECT refund_requested_amount FROM order_schema.customer_order", BigDecimal.class));
        assertEquals(1, jdbc.queryForObject("SELECT count(*) FROM order_schema.domain_event_outbox WHERE event_type = 'REFUND_REQUESTED'", Integer.class));
    }

    private UUID paidSchedule(UUID checkout, String key) {
        UUID schedule = tx.execute(s -> on().createSchedule(actor, checkout, key, in(Duration.ofHours(3)))).scheduleRequestId();
        assertEquals(0, chefList().items().size(), "not shown before it is paid");
        new PaymentCallbackService(jdbc, mock(NotificationInternalClient.class), new ChefAcceptanceWindowProperties()).markCheckoutPaid(checkout, null, "Paid");
        assertEquals(1, chefList().items().size());
        return schedule;
    }

    private Page<ChefScheduledOrderView> chefList() {
        return on().listChefScheduleQueue(cook(), null, KitchenResponseStatus.PENDING, null, null);
    }

    private CravesPrincipal cook() {
        return new CravesPrincipal(chef, "", Set.of("CHEF"));
    }

    private ChefAcceptanceService acceptance() {
        return new ChefAcceptanceService(jdbc, orders, new ChefAcceptedOrderEventFactory(json), new OrderDomainOutboxRepository(jdbc), mock(DeliveryCodeService.class));
    }

    private void answerOnTheList(UUID schedule, UUID order, ChefResponseAction action) {
        var answers = new ScheduledOrderAnswers(jdbc, on(), acceptance(), context.getBean(ChefAcceptanceResolutionService.class));
        tx.executeWithoutResult(s -> answers.respond(cook(), schedule, order, new ChefScheduleResponseRequest(action, null, 1)));
    }

    private void assertAnswered(String order, String schedule, int refunds) {
        assertEquals(order, jdbc.queryForObject("SELECT status FROM order_schema.customer_order", String.class));
        assertEquals(schedule, jdbc.queryForObject("SELECT status FROM order_schema.scheduled_order_request", String.class));
        assertEquals(0, chefList().items().size());
        assertEquals(refunds, jdbc.queryForObject("SELECT count(*) FROM order_schema.domain_event_outbox WHERE event_type = 'REFUND_REQUESTED'", Integer.class));
    }

    @Test
    void noOnTheScheduledListRefundsThePaidOrderOnce() {
        var checkout = checkout();
        UUID order = checkout.orders().getFirst().id();
        UUID schedule = paidSchedule(checkout.id(), "schedule-key-0004");
        answerOnTheList(schedule, order, ChefResponseAction.REJECT);
        assertAnswered("CHEF_REJECTED", "REJECTED", 1);
        answerOnTheList(schedule, order, ChefResponseAction.REJECT);
        assertAnswered("CHEF_REJECTED", "REJECTED", 1);
    }

    @Test
    void yesOnTheScheduledListAcceptsThePaidOrder() {
        var checkout = checkout();
        UUID order = checkout.orders().getFirst().id();
        UUID schedule = paidSchedule(checkout.id(), "schedule-key-0005");
        answerOnTheList(schedule, order, ChefResponseAction.ACCEPT);
        assertAnswered("CHEF_ACCEPTED", "CONFIRMED", 0);
        answerOnTheList(schedule, order, ChefResponseAction.ACCEPT);
        assertThrows(OrderApiException.class, () -> answerOnTheList(schedule, order, ChefResponseAction.REJECT));
        assertAnswered("CHEF_ACCEPTED", "CONFIRMED", 0);
    }

    @Test
    void acceptingTheOrderItselfAlsoAnswersTheScheduledList() {
        var checkout = checkout();
        paidSchedule(checkout.id(), "schedule-key-0006");
        tx.executeWithoutResult(s -> acceptance().accept(cook(), checkout.orders().getFirst().id(), new ChefAcceptRequest(20, null), null, "accept-scheduled-1"));
        assertAnswered("CHEF_ACCEPTED", "CONFIRMED", 0);
    }
}
