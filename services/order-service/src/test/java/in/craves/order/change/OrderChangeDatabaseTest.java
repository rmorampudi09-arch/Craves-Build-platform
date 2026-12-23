package in.craves.order.change;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import in.craves.order.change.OrderChangeDtos.ChangeKind;
import in.craves.order.change.OrderChangeDtos.ChangedLine;
import in.craves.order.change.OrderChangeDtos.OrderChangeRequest;
import in.craves.order.change.OrderChangeDtos.OrderChangesResponse;
import in.craves.order.change.OrderChangeDtos.OrderNotice;
import in.craves.order.change.OrderChangeDtos.OrderNoticeRequest;
import in.craves.order.change.OrderChangeDtos.PartyNotice;
import in.craves.order.change.OrderChangeDtos.PartyNoticeRequest;
import in.craves.order.config.ChefAcceptanceWindowProperties;
import in.craves.order.config.DomainEventOutboxProperties;
import in.craves.order.event.OrderCancelledEventFactory;
import in.craves.order.event.RefundRequestedEventFactory;
import in.craves.order.exception.OrderApiException;
import in.craves.order.outbox.OrderCancelledEventWriter;
import in.craves.order.outbox.OrderDomainOutboxRepository;
import in.craves.order.refund.RefundStatusCustomerNotificationService;
import in.craves.order.refund.RefundStatusEventValidator;
import in.craves.order.refund.RefundStatusModels.EventEnvelope;
import in.craves.order.refund.RefundStatusModels.RefundStatusChangedData;
import in.craves.order.refund.RefundStatusTransitionPolicy;
import in.craves.order.refund.RefundStatusUpdateService;
import in.craves.order.security.CravesPrincipal;
import in.craves.order.service.CatalogClient;
import in.craves.order.service.CatalogClient.CatalogKitchen;
import in.craves.order.service.CatalogClient.CatalogMenuItem;
import in.craves.order.service.CheckoutSnapshotFactory;
import in.craves.order.service.ChefAcceptanceResolutionService;
import in.craves.order.service.CustomerAddressClient;
import in.craves.order.service.CustomerAddressClient.CustomerAddress;
import in.craves.order.service.NotificationInternalClient;
import in.craves.order.service.NotificationOutboxRepository;
import in.craves.order.service.OrderService;
import in.craves.order.service.PaymentCallbackService;
import in.craves.order.subscription.SubscriptionOrderRepository;
import in.craves.order.web.ApiDtos.AddCartItemRequest;
import in.craves.order.web.ApiDtos.CheckoutRequest;
import in.craves.order.web.ApiDtos.ChefRejectRequest;
import in.craves.order.web.ApiDtos.OrderStatus;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.annotation.EnableTransactionManagement;

/** A customer's cancel, agreed changes and dispute refunds: what is refunded, once, and never more than the order's total. */
@EnabledIfEnvironmentVariable(named = "LEDGER_TEST_JDBC_URL", matches = ".+")
class OrderChangeDatabaseTest {
    @Configuration
    @EnableTransactionManagement(proxyTargetClass = true)
    static class Config {
    }

    private final ObjectMapper json = new ObjectMapper().findAndRegisterModules().disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS);
    private final UUID customer = UUID.randomUUID();
    private final UUID chef = UUID.randomUUID();
    private final UUID kitchen = UUID.randomUUID();
    private final UUID menu = UUID.randomUUID();
    private final UUID address = UUID.randomUUID();
    private final CravesPrincipal customerActor = new CravesPrincipal(customer, "", Set.of("CUSTOMER"));
    private final CravesPrincipal chefActor = new CravesPrincipal(chef, "", Set.of("CHEF"));
    private AnnotationConfigApplicationContext context;
    private JdbcTemplate jdbc;
    private OrderService orders;
    private ChefAcceptanceResolutionService resolution;
    private OrderChangeService changes;
    private RefundStatusUpdateService refundStatus;

    @BeforeEach
    void setup() {
        String url = System.getenv("LEDGER_TEST_JDBC_URL");
        assertTrue(url.matches("jdbc:postgresql://localhost:[0-9]+/chef_ledger_test"));
        var ds = new DriverManagerDataSource(url, System.getenv("LEDGER_TEST_DB_USER"), System.getenv("LEDGER_TEST_DB_PASSWORD"));
        jdbc = new JdbcTemplate(ds);
        jdbc.execute("DROP SCHEMA IF EXISTS order_schema CASCADE");
        jdbc.execute("CREATE SCHEMA IF NOT EXISTS catalog_schema");
        jdbc.execute("CREATE TABLE IF NOT EXISTS catalog_schema.kitchen_profile(id UUID PRIMARY KEY,identity_id UUID NOT NULL UNIQUE)");
        jdbc.update("DELETE FROM catalog_schema.kitchen_profile");
        jdbc.update("INSERT INTO catalog_schema.kitchen_profile(id,identity_id) VALUES (?,?)", kitchen, chef);
        Flyway.configure().dataSource(ds).defaultSchema("order_schema").schemas("order_schema").locations("classpath:db/migration").load().migrate();

        CatalogClient catalog = mock(CatalogClient.class);
        CustomerAddressClient addresses = mock(CustomerAddressClient.class);
        when(catalog.getActiveMenuItem(menu)).thenReturn(new CatalogMenuItem(menu, kitchen, "Test meal", "Test meal", "MEAL",
            "VEG", new BigDecimal("100.00"), "INR", 1, 20, "MILD", 500, false, true, "ACTIVE"));
        when(catalog.getKitchen(kitchen)).thenReturn(new CatalogKitchen(kitchen, chef, "Test kitchen", "Test chef", "Test",
            "9000000000", "test@example.invalid", "Test pickup", null, null, "Test area", "Hyderabad", "Telangana", "500001",
            new BigDecimal("17.40"), new BigDecimal("78.40"), "ACTIVE"));
        when(addresses.getActiveOwnedAddress(customer, address)).thenReturn(new CustomerAddress(address, customer,
            "Home", "Test customer", "9000000001", "Test dropoff", null, null, "Test area", "Hyderabad", "Telangana",
            "500001", new BigDecimal("17.41"), new BigDecimal("78.41"), true, true, Instant.now(), Instant.now()));

        var manager = new DataSourceTransactionManager(ds);
        context = new AnnotationConfigApplicationContext();
        context.register(Config.class);
        context.registerBean(JdbcTemplate.class, () -> jdbc);
        context.registerBean(ObjectMapper.class, () -> json);
        context.registerBean(DataSourceTransactionManager.class, () -> manager);
        context.registerBean(CatalogClient.class, () -> catalog);
        context.registerBean(CustomerAddressClient.class, () -> addresses);
        context.registerBean(CheckoutSnapshotFactory.class, CheckoutSnapshotFactory::new);
        context.registerBean(NotificationInternalClient.class, () -> mock(NotificationInternalClient.class));
        context.registerBean(ChefAcceptanceWindowProperties.class, ChefAcceptanceWindowProperties::new);
        context.registerBean(DomainEventOutboxProperties.class, DomainEventOutboxProperties::new);
        for (Class<?> bean : List.of(NotificationOutboxRepository.class, OrderService.class, PaymentCallbackService.class,
            RefundRequestedEventFactory.class, OrderCancelledEventFactory.class, OrderDomainOutboxRepository.class, OrderCancelledEventWriter.class,
            SubscriptionOrderRepository.class, ChefAcceptanceResolutionService.class, RefundStatusTransitionPolicy.class,
            RefundStatusCustomerNotificationService.class, RefundStatusEventValidator.class, OrderChangeService.class, OrderNoticeService.class,
            RefundStatusUpdateService.class)) {
            context.registerBean(bean);
        }
        context.refresh();
        orders = context.getBean(OrderService.class);
        resolution = context.getBean(ChefAcceptanceResolutionService.class);
        changes = context.getBean(OrderChangeService.class);
        refundStatus = context.getBean(RefundStatusUpdateService.class);
    }

    @AfterEach
    void close() {
        if (context != null) context.close();
    }

    @Test
    void aCustomerCancelsOnceForAFullRefundAndBothSidesAreTold() throws Exception {
        UUID id = paidOrder(2);
        assertTrue(changes.forCustomer(customerActor, id).canCancel());

        assertEquals(OrderStatus.CANCELLED, resolution.cancelByCustomer(customerActor, id, null).status());
        assertEquals(OrderStatus.CANCELLED, resolution.cancelByCustomer(customerActor, id, null).status());

        JsonNode refund = refunds(id).getFirst();
        assertEquals(1, refunds(id).size());
        assertEquals("CUSTOMER_CANCELLED", refund.path("data").path("reason").asText());
        assertEquals(0, total(id).compareTo(refund.path("data").path("refundAmount").decimalValue()));
        assertFalse(changes.forCustomer(customerActor, id).canCancel());
        assertEquals(List.of("CHEF", "CUSTOMER"), jdbc.queryForList("SELECT user_role FROM order_schema.notification_outbox WHERE aggregate_id = ? "
            + "AND (event_key LIKE 'customer-cancelled%' OR body LIKE 'You cancelled%') ORDER BY user_role", String.class, id));

        assertTrue(status(refund, id, UUID.randomUUID(), "REFUND_PENDING", "CUSTOMER_CANCELLED"));
        assertEquals("REFUND_PENDING", jdbc.queryForObject("SELECT status FROM order_schema.customer_order WHERE id = ?", String.class, id));
    }

    @Test
    void nobodyElseAndNotAfterTheChefAnswered() {
        UUID id = paidOrder(1);
        assertThrows(org.springframework.web.server.ResponseStatusException.class, () -> resolution.cancelByCustomer(new CravesPrincipal(UUID.randomUUID(), "", Set.of("CUSTOMER")), id, null));
        jdbc.update("UPDATE order_schema.customer_order SET status = 'CHEF_ACCEPTED', accepted_at = now(), prep_time_minutes = 20, ready_at = now() + INTERVAL '20 minutes' WHERE id = ?", id);
        assertEquals("ORDER_NOT_CANCELLABLE", refused(() -> resolution.cancelByCustomer(customerActor, id, null)));
        assertEquals(List.of(), refunds(id));
    }

    @Test
    void theOwnersTimeToCancelIsKept() {
        UUID id = paidOrder(1);
        jdbc.execute("ALTER TABLE order_schema.order_financial_snapshot DISABLE TRIGGER USER");
        jdbc.update("INSERT INTO order_schema.order_financial_snapshot(chef_order_id,snapshot_id,snapshot_hash,payload) VALUES (?,?,?,CAST(? AS jsonb))",
            id, UUID.randomUUID(), "0".repeat(64), "{\"policy\":{\"customerCancellationSeconds\":60}}");
        assertTrue(changes.forCustomer(customerActor, id).canCancel());
        jdbc.update("UPDATE order_schema.customer_order SET chef_acceptance_requested_at = now() - INTERVAL '2 minutes' WHERE id = ?", id);
        assertFalse(changes.forCustomer(customerActor, id).canCancel());
        assertEquals("CANCEL_WINDOW_OVER", refused(() -> resolution.cancelByCustomer(customerActor, id, null)));
    }

    @Test
    void anAgreedChangeRefundsItsPartOnceAndALaterDeclineRefundsTheRest() throws Exception {
        UUID id = paidOrder(3);
        jdbc.update("UPDATE order_schema.customer_order SET tax_amount = 15, grand_total = grand_total + 15 WHERE id = ?", id);
        BigDecimal total = total(id);
        UUID change = UUID.randomUUID();
        var request = new OrderChangeRequest(change, ChangeKind.ORDER_CHANGED, 10_000, line(3, 2));

        assertEquals("APPLIED", changes.apply(id, request).result());
        BigDecimal part = changes.apply(id, request).refundAmount();
        // 100 of 300 food, and its share of the tax.
        assertTrue(part.compareTo(new BigDecimal("100")) > 0 && part.compareTo(new BigDecimal("105")) <= 0, part.toPlainString());
        assertEquals(1, refunds(id).size());
        assertEquals("ORDER_CHANGED", refunds(id).getFirst().path("data").path("reason").asText());
        assertEquals("CHEF_ACCEPTANCE_PENDING", jdbc.queryForObject("SELECT status FROM order_schema.customer_order WHERE id = ?", String.class, id));

        UUID refundId = UUID.randomUUID();
        JsonNode asked = refunds(id).getFirst();
        assertTrue(status(asked, id, refundId, "REFUND_PENDING", "ORDER_CHANGED"));
        assertTrue(status(asked, id, refundId, "REFUNDED", "ORDER_CHANGED"));
        OrderChangesResponse seen = changes.forCustomer(customerActor, id);
        assertEquals("REFUNDED", seen.changes().getFirst().refundStatus());
        assertEquals(2, seen.changes().getFirst().lines().getFirst().quantityAfter());
        assertNull(changes.forChef(chefActor, id).getFirst().refundAmount());

        resolution.reject(chefActor, id, new ChefRejectRequest(null), null, "decline-" + id);
        BigDecimal rest = refunds(id).stream().filter(event -> "CHEF_DECLINED".equals(event.path("data").path("reason").asText()))
            .findFirst().orElseThrow().path("data").path("refundAmount").decimalValue();
        assertEquals(0, total.compareTo(part.add(rest)));
        assertEquals("NOT_NEEDED", changes.apply(id, new OrderChangeRequest(UUID.randomUUID(), ChangeKind.ORDER_CHANGED, 100, line(2, 1))).result());
    }

    @Test
    void aDisputeIsPaidOnlyForADeliveredOrderAndNeverAboveWhatIsLeft() {
        UUID id = paidOrder(1);
        long paise = total(id).movePointRight(2).longValueExact();
        assertEquals("ORDER_NOT_DELIVERED", refused(() -> changes.apply(id, dispute(100))));
        assertEquals("REFUND_ABOVE_REMAINING", refused(() -> changes.apply(id,
            new OrderChangeRequest(UUID.randomUUID(), ChangeKind.ORDER_CHANGED, paise * 2, line(1, 0)))));
        jdbc.update("UPDATE order_schema.customer_order SET status = 'DELIVERED' WHERE id = ?", id);
        assertEquals("APPLIED", changes.apply(id, dispute(100)).result());
        assertEquals("REFUND_ABOVE_REMAINING", refused(() -> changes.apply(id, dispute(paise))));
        assertEquals("APPLIED", changes.apply(id, dispute(paise - 100)).result());
        assertEquals(2, refunds(id).size());
        assertEquals(List.of(), changes.forChef(chefActor, id));
    }

    @Test
    void aNoticeIsSentOnceToTheRightSide() {
        UUID id = paidOrder(1);
        var notice = new OrderNoticeRequest(UUID.randomUUID(), OrderNotice.ORDER_CHANGE_ASKED);
        context.getBean(OrderNoticeService.class).send(id, notice);
        context.getBean(OrderNoticeService.class).send(id, notice);
        assertEquals(List.of(chef), jdbc.queryForList("SELECT user_identity_id FROM order_schema.notification_outbox WHERE event_type = 'CHEF_ORDER_CHANGE_ASKED'", UUID.class));
    }

    @Test
    void aPartyRequestTellsTheKitchensChefAndThePriceTellsTheCustomer() {
        UUID request = UUID.randomUUID();
        var notices = context.getBean(OrderNoticeService.class);
        for (PartyNotice notice : List.of(PartyNotice.PARTY_REQUEST_SENT, PartyNotice.PARTY_PRICE_READY)) {
            notices.sendParty(request, new PartyNoticeRequest(UUID.randomUUID(), notice, kitchen, customer));
        }
        assertEquals(List.of(chef, customer), jdbc.queryForList(
            "SELECT user_identity_id FROM order_schema.notification_outbox WHERE target_id = ? ORDER BY event_type", UUID.class, request));
    }

    private boolean status(JsonNode asked, UUID orderId, UUID refundId, String status, String reason) throws Exception {
        Instant now = Instant.now();
        JsonNode data = asked.path("data");
        var event = new EventEnvelope<>(UUID.randomUUID(), "REFUND_STATUS_CHANGED", asked.path("eventVersion").asText(), now,
            UUID.fromString(data.path("checkoutId").asText()),
            UUID.fromString(asked.path("eventId").asText()), "integration-service", orderId.toString(), new RefundStatusChangedData(refundId,
                UUID.fromString(data.path("checkoutId").asText()), orderId, customer, "CRV" + refundId.toString().replace("-", ""),
                data.path("refundAmount").decimalValue(), "INR", reason, status, "RAZORPAY",
                "REFUNDED".equals(status) ? "SUCCESS" : "PENDING", "rfnd_test", null, now));
        return refundStatus.accept(event, json.writeValueAsString(event));
    }

    private static List<ChangedLine> line(int before, int after) {
        return List.of(new ChangedLine(UUID.randomUUID(), after == 0 ? "REMOVE" : "REDUCE", "Test meal", before, after, null));
    }

    private static OrderChangeRequest dispute(long paise) {
        return new OrderChangeRequest(UUID.randomUUID(), ChangeKind.DISPUTE_RESOLVED, paise, List.of());
    }

    private static String refused(org.junit.jupiter.api.function.Executable call) {
        return assertThrows(OrderApiException.class, call).code();
    }

    private BigDecimal total(UUID id) {
        return jdbc.queryForObject("SELECT grand_total FROM order_schema.customer_order WHERE id = ?", BigDecimal.class, id);
    }

    private List<JsonNode> refunds(UUID id) {
        return jdbc.queryForList("SELECT payload_json::text FROM order_schema.domain_event_outbox WHERE aggregate_id = ? AND event_type = 'REFUND_REQUESTED' "
            + "ORDER BY created_at", String.class, id).stream().map(row -> {
                try {
                    return json.readTree(row);
                } catch (Exception exception) {
                    throw new IllegalStateException(exception);
                }
            }).toList();
    }

    private UUID paidOrder(int quantity) {
        orders.addCartItem(customerActor, new AddCartItemRequest(menu, quantity));
        var checkout = orders.checkout(customerActor, new CheckoutRequest(address, null));
        context.getBean(PaymentCallbackService.class).markCheckoutPaid(checkout.id(), customer, "test payment");
        return checkout.orders().getFirst().id();
    }
}
