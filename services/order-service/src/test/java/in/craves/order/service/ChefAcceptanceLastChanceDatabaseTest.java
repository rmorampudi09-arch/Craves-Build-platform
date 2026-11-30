package in.craves.order.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import in.craves.order.config.ChefAcceptanceWindowProperties;
import in.craves.order.delivery.DeliveryCodeService;
import in.craves.order.domain.OrderNumber;
import in.craves.order.event.ChefAcceptedOrderEventFactory;
import in.craves.order.event.RefundRequestedEventFactory;
import in.craves.order.outbox.OrderCancelledEventWriter;
import in.craves.order.exception.OrderApiException;
import in.craves.order.outbox.OrderDomainOutboxRepository;
import in.craves.order.security.CravesPrincipal;
import in.craves.order.service.CatalogClient.CatalogKitchen;
import in.craves.order.service.CatalogClient.CatalogMenuItem;
import in.craves.order.service.CustomerAddressClient.CustomerAddress;
import in.craves.order.subscription.SubscriptionOrderModels;
import in.craves.order.subscription.SubscriptionOrderModels.EventEnvelope;
import in.craves.order.subscription.SubscriptionOrderModels.RequestedData;
import in.craves.order.subscription.SubscriptionOrderModels.RequestedItem;
import in.craves.order.subscription.SubscriptionOrderRepository;
import in.craves.order.subscription.SubscriptionOrderRepository.ValidatedItem;
import in.craves.order.web.ApiDtos.AddCartItemRequest;
import in.craves.order.web.ApiDtos.ChefAcceptRequest;
import in.craves.order.web.ApiDtos.CheckoutRequest;
import in.craves.order.web.ApiDtos.CustomerAddressSnapshotResponse;
import in.craves.order.web.ApiDtos.KitchenPickupSnapshotResponse;
import java.io.IOException;
import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.annotation.EnableTransactionManagement;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.server.ResponseStatusException;

/** The one last-chance notice to the chef, and the minute reminders that stay on the old timing only. */
@EnabledIfEnvironmentVariable(named = "LEDGER_TEST_JDBC_URL", matches = ".+")
class ChefAcceptanceLastChanceDatabaseTest {
    @Configuration
    @EnableTransactionManagement(proxyTargetClass = true)
    static class Config {
    }

    private static final String AUTO_TITLE = "New order accepted automatically";
    private static final String MANUAL_TITLE = "New order received";

    private final ObjectMapper json = new ObjectMapper().findAndRegisterModules()
        .disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS);
    private final UUID customer = UUID.randomUUID();
    private final UUID chef = UUID.randomUUID();
    private final UUID kitchen = UUID.randomUUID();
    private final UUID menu = UUID.randomUUID();
    private final UUID slowMenu = UUID.randomUUID();
    private final UUID address = UUID.randomUUID();
    private final CravesPrincipal customerActor = new CravesPrincipal(customer, "", Set.of("CUSTOMER"));
    private final CravesPrincipal chefActor = new CravesPrincipal(chef, "", Set.of("CHEF"));
    private AnnotationConfigApplicationContext context;
    private JdbcTemplate jdbc;
    private CatalogClient catalog;
    private ChefOrderNotificationClient directClient;
    private OrderService orders;
    private ChefAcceptanceService acceptance;
    private ChefAcceptanceWindowProperties properties;
    private ChefAcceptanceResolutionService resolution;
    private ChefAcceptanceWorkRepository work;

    @BeforeEach
    void setup() {
        String url = System.getenv("LEDGER_TEST_JDBC_URL");
        assertTrue(url.matches("jdbc:postgresql://localhost:[0-9]+/chef_ledger_test"));
        var ds = new DriverManagerDataSource(url, System.getenv("LEDGER_TEST_DB_USER"), System.getenv("LEDGER_TEST_DB_PASSWORD"));
        jdbc = new JdbcTemplate(ds);
        jdbc.execute("DROP SCHEMA IF EXISTS order_schema CASCADE");
        // V16 depends on the shared business database's Catalog ownership contract. This is its test fixture.
        jdbc.execute("CREATE SCHEMA IF NOT EXISTS catalog_schema");
        jdbc.execute("CREATE TABLE IF NOT EXISTS catalog_schema.kitchen_profile(id UUID PRIMARY KEY,identity_id UUID NOT NULL UNIQUE)");
        jdbc.update("DELETE FROM catalog_schema.kitchen_profile");
        jdbc.update("INSERT INTO catalog_schema.kitchen_profile(id,identity_id) VALUES (?,?)", kitchen, chef);
        Flyway.configure().dataSource(ds).defaultSchema("order_schema").schemas("order_schema")
            .locations("classpath:db/migration").load().migrate();

        catalog = mock(CatalogClient.class);
        CustomerAddressClient addresses = mock(CustomerAddressClient.class);
        directClient = mock(ChefOrderNotificationClient.class);
        when(catalog.getActiveMenuItem(menu)).thenReturn(dish(menu, 20));
        when(catalog.getActiveMenuItem(slowMenu)).thenReturn(dish(slowMenu, 35));
        when(addresses.getActiveOwnedAddress(customer, address)).thenReturn(new CustomerAddress(address, customer,
            "Home", "Test customer", "9000000001", "Test dropoff", null, null, "Test area", "Hyderabad", "Telangana",
            "500001", new BigDecimal("17.41"), new BigDecimal("78.41"), true, true, Instant.now(), Instant.now()));
        kitchenSettings(false, null);

        var manager = new DataSourceTransactionManager(ds);
        properties = new ChefAcceptanceWindowProperties();
        properties.setWorkerEnabled(true);
        context = new AnnotationConfigApplicationContext();
        context.register(Config.class);
        context.registerBean(JdbcTemplate.class, () -> jdbc);
        context.registerBean(ObjectMapper.class, () -> json);
        context.registerBean(DataSourceTransactionManager.class, () -> manager);
        context.registerBean(CatalogClient.class, () -> catalog);
        context.registerBean(CustomerAddressClient.class, () -> addresses);
        context.registerBean(CheckoutSnapshotFactory.class, CheckoutSnapshotFactory::new);
        context.registerBean(NotificationInternalClient.class, () -> mock(NotificationInternalClient.class));
        context.registerBean(ChefOrderNotificationClient.class, () -> directClient);
        context.registerBean(ChefAcceptanceResolutionService.class);
        context.registerBean(ChefAcceptanceWindowProperties.class, () -> properties);
        context.registerBean(OrderService.class);
        context.registerBean(ChefAcceptedOrderEventFactory.class);
        context.registerBean(OrderDomainOutboxRepository.class);
        context.registerBean(NotificationOutboxRepository.class);
        context.registerBean(NotificationOutboxService.class);
        context.registerBean(ChefAcceptanceWorkRepository.class);
        context.registerBean(DeliveryCodeService.class);
        context.registerBean(ChefAcceptanceService.class);
        context.registerBean(ChefAcceptanceInitialNotificationService.class);
        context.registerBean(PaymentCallbackService.class);
        context.registerBean(RefundRequestedEventFactory.class);
        context.registerBean(OrderCancelledEventWriter.class, () -> mock(OrderCancelledEventWriter.class));
        context.registerBean(SubscriptionOrderRepository.class, () -> mock(SubscriptionOrderRepository.class));
        context.refresh();
        orders = context.getBean(OrderService.class);
        acceptance = context.getBean(ChefAcceptanceService.class);
        resolution = context.getBean(ChefAcceptanceResolutionService.class);
        work = context.getBean(ChefAcceptanceWorkRepository.class);
    }

    @AfterEach
    void close() {
        if (context != null) {
            context.close();
        }
    }

    @Test
    void lastChanceNoticeIsRecordedOnce() {
        UUID id = paidOrder(menu);
        times(id, "now() - interval '1 second'", "now() + interval '29 seconds'");

        assertTrue(resolution.recordLastChance(id, chef));
        assertFalse(resolution.recordLastChance(id, chef));

        assertEquals(1, rows(id));
        assertEquals("Last 30 seconds", outbox(id, "title"));
        assertEquals("Accept order #" + OrderNumber.of(id) + " now or it is cancelled.", outbox(id, "body"));
    }

    @Test
    void notRecordedBeforeTheLastChanceBegins() {
        UUID id = paidOrder(menu);
        times(id, "now() + interval '2 minutes'", "now() + interval '150 seconds'");

        assertFalse(resolution.recordLastChance(id, chef));
        assertEquals(0, rows(id));
    }

    @Test
    void notRecordedAfterTheDeadline() {
        UUID id = paidOrder(menu);
        times(id, "now() - interval '40 seconds'", "now() - interval '10 seconds'");

        assertFalse(resolution.recordLastChance(id, chef));
        assertEquals(0, rows(id));
    }

    @Test
    void notRecordedOnceTheChefAnswered() {
        UUID id = paidOrder(menu);
        acceptance.accept(chefActor, id, new ChefAcceptRequest(20, null), null, "answer-" + id);
        times(id, "now() - interval '1 second'", "now() + interval '29 seconds'");

        assertFalse(resolution.recordLastChance(id, chef));
        assertEquals(0, rows(id));
    }

    @Test
    void candidatesAreOnlyOrdersInTheirLastChance() {
        UUID inLastChance = paidOrder(menu);
        times(inLastChance, "now() - interval '1 second'", "now() + interval '29 seconds'");
        UUID before = paidOrder(menu);
        times(before, "now() + interval '2 minutes'", "now() + interval '150 seconds'");
        paidOrder(menu); // old timing: no last chance at all
        UUID recorded = paidOrder(menu);
        times(recorded, "now() - interval '1 second'", "now() + interval '29 seconds'");
        jdbc.update("UPDATE order_schema.customer_order SET chef_acceptance_last_chance_recorded_at = now() WHERE id = ?", recorded);

        var candidates = work.findLastChanceCandidates(10);

        assertEquals(List.of(new ChefAcceptanceWorkRepository.LastChanceCandidate(inLastChance, chef)), candidates);
    }

    @Test
    void ordersWithoutLastChanceKeepTheirReminders() {
        UUID oldTiming = paidOrder(menu);
        properties.setWindowSeconds(300);
        properties.setLastChanceSeconds(30);
        UUID newTiming = paidOrder(menu);
        for (UUID id : List.of(oldTiming, newTiming)) {
            jdbc.update("UPDATE order_schema.customer_order SET chef_acceptance_requested_at = now() - interval '11 minutes', "
                + "chef_acceptance_initial_recorded_at = now() - interval '11 minutes', "
                + "chef_acceptance_expires_at = now() + interval '5 minutes' WHERE id = ?", id);
        }

        var ids = work.findFirstReminderCandidates(10, 10).stream().map(c -> c.orderId()).toList();

        assertTrue(ids.contains(oldTiming));
        assertFalse(ids.contains(newTiming));
    }

    @Test
    void orderViewCarriesTheTimesFromTheRow() {
        UUID id = paidOrder(menu);
        Instant expires = Instant.parse("2031-05-06T07:08:09Z");
        Instant lastChance = Instant.parse("2031-05-06T07:07:39Z");
        jdbc.update("UPDATE order_schema.customer_order SET chef_acceptance_expires_at = ?, chef_acceptance_last_chance_at = ? WHERE id = ?",
            Timestamp.from(expires), Timestamp.from(lastChance), id);

        Instant requested = jdbc.queryForObject("SELECT chef_acceptance_requested_at FROM order_schema.customer_order WHERE id = ?",
            Timestamp.class, id).toInstant();

        var view = orders.getOrderForCustomer(customerActor, id).chefAcceptance();

        assertEquals(requested, view.requestedAt());
        assertEquals(expires, view.expiresAt());
        assertEquals(lastChance, view.lastChanceAt());
        assertNotNull(view.serverTime());
    }

    @Test
    void timedOutOrderKeepsItsReasonThroughTheRefund() {
        UUID id = timedOutOnTheNewTiming();
        Row row = row(id);

        var closed = orders.getOrderForCustomer(customerActor, id).chefAcceptance();
        assertEquals(ChefAcceptanceResolutionService.CHEF_ACCEPTANCE_TIMEOUT, closed.rejectionCode());
        assertEquals(row.requestedAt(), closed.requestedAt());
        assertEquals(row.lastChanceAt(), closed.lastChanceAt());
        assertEquals(row.expiresAt(), closed.expiresAt());
        assertNotNull(closed.requestedAt());
        assertNotNull(closed.lastChanceAt());
        assertNull(closed.serverTime());

        jdbc.update("UPDATE order_schema.customer_order SET status = 'REFUND_PENDING' WHERE id = ?", id);

        assertEquals(closed, orders.getOrderForCustomer(customerActor, id).chefAcceptance());
    }

    @Test
    void historyListCarriesTheSameView() {
        UUID id = timedOutOnTheNewTiming();
        var history = new OrderHistoryService(new org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate(jdbc));

        var listed = history.listCustomerOrders(customerActor, 10, null, null).orders().stream()
            .filter(order -> order.id().equals(id)).findFirst().orElseThrow().chefAcceptance();

        assertNotNull(listed);
        assertEquals(orders.getOrderForCustomer(customerActor, id).chefAcceptance(), listed);
    }

    @Test
    void timeOutNoteOnTheNewTimingDoesNotSayThirtyMinutes() {
        UUID id = timedOutOnTheNewTiming();

        assertEquals("Kitchen did not accept the order in time", orders.getOrderForCustomer(customerActor, id).chefResponseNote());
    }

    @Test
    void timeOutNoteOnTheOldTimingIsUnchanged() {
        UUID id = paidOrder(menu);
        jdbc.update("UPDATE order_schema.customer_order SET chef_acceptance_requested_at = now() - interval '31 minutes', "
            + "chef_acceptance_expires_at = now() - interval '1 minute' WHERE id = ?", id);

        assertTrue(resolution.timeoutExpiredOrder(id));

        assertEquals("Kitchen did not accept the order within 30 minutes",
            orders.getOrderForCustomer(customerActor, id).chefResponseNote());
    }

    @Test
    void lateAcceptOnTheNewTimingGetsANeutralMessage() {
        properties.setWindowSeconds(300);
        properties.setLastChanceSeconds(30);
        UUID id = paidOrder(menu);
        times(id, "now() - interval '40 seconds'", "now() - interval '10 seconds'");

        OrderApiException late = assertThrows(OrderApiException.class,
            () -> acceptance.accept(chefActor, id, new ChefAcceptRequest(20, null), null, "late-" + id));

        assertEquals(HttpStatus.CONFLICT, late.status());
        assertEquals("CHEF_ACCEPTANCE_EXPIRED", late.code());
        assertEquals("The time to accept this order has passed.", late.getMessage());
    }

    private UUID timedOutOnTheNewTiming() {
        properties.setWindowSeconds(300);
        properties.setLastChanceSeconds(30);
        UUID id = paidOrder(menu);
        assertNotNull(row(id).lastChanceAt());
        times(id, "now() - interval '40 seconds'", "now() - interval '10 seconds'");
        assertTrue(resolution.timeoutExpiredOrder(id));
        return id;
    }

    private record Row(Instant requestedAt, Instant lastChanceAt, Instant expiresAt) {
    }

    private Row row(UUID id) {
        return jdbc.queryForObject("SELECT chef_acceptance_requested_at, chef_acceptance_last_chance_at, chef_acceptance_expires_at "
                + "FROM order_schema.customer_order WHERE id = ?",
            (rs, n) -> new Row(at(rs.getTimestamp(1)), at(rs.getTimestamp(2)), at(rs.getTimestamp(3))), id);
    }

    private static Instant at(Timestamp timestamp) {
        return timestamp == null ? null : timestamp.toInstant();
    }

    private void times(UUID id, String lastChanceAt, String expiresAt) {
        jdbc.update("UPDATE order_schema.customer_order SET chef_acceptance_requested_at = now() - interval '5 minutes', "
            + "chef_acceptance_last_chance_at = " + lastChanceAt
            + ", chef_acceptance_expires_at = " + expiresAt + " WHERE id = ?", id);
    }

    private int rows(UUID id) {
        return jdbc.queryForObject("SELECT count(*) FROM order_schema.notification_outbox WHERE event_key = ?",
            Integer.class, "chef-acceptance-last-chance-" + id);
    }

    private String outbox(UUID id, String column) {
        return jdbc.queryForObject("SELECT " + column + " FROM order_schema.notification_outbox WHERE event_key = ?",
            String.class, "chef-acceptance-last-chance-" + id);
    }

    private void kitchenSettings(Boolean autoAcceptOrders, Integer defaultPrepMinutes) {
        doReturn(new CatalogKitchen(kitchen, chef, "Test kitchen", "Test chef",
            "Test", "9000000000", "test@example.invalid", "Test pickup", null, null, "Test area", "Hyderabad",
            "Telangana", "500001", new BigDecimal("17.40"), new BigDecimal("78.40"), "ACTIVE",
            autoAcceptOrders, defaultPrepMinutes)).when(catalog).getKitchen(kitchen);
    }

    private CatalogMenuItem dish(UUID id, Integer prepMinutes) {
        return new CatalogMenuItem(id, kitchen, "Test meal", "Test meal", "MEAL", "VEG", new BigDecimal("369.00"),
            "INR", 1, prepMinutes, "MILD", 500, false, true, "ACTIVE");
    }

    /** An order as the payment callback leaves it: CHEF_ACCEPTANCE_PENDING with its deadline, chef not yet told. */
    private UUID paidOrder(UUID... dishes) {
        for (UUID dish : dishes) {
            orders.addCartItem(customerActor, new AddCartItemRequest(dish, 1));
        }
        var checkout = orders.checkout(customerActor, new CheckoutRequest(address, null));
        context.getBean(PaymentCallbackService.class).markCheckoutPaid(checkout.id(), customer, "test payment");
        return checkout.orders().getFirst().id();
    }
}
