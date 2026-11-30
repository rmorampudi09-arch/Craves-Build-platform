package in.craves.order.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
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
import in.craves.order.event.ChefAcceptedOrderEventFactory;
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

/** What payment stores for the chef's accept deadline and the start of the last chance. */
@EnabledIfEnvironmentVariable(named = "LEDGER_TEST_JDBC_URL", matches = ".+")
class ChefAcceptanceTimingDatabaseTest {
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
        context.registerBean(ChefAcceptanceResolutionService.class, () -> mock(ChefAcceptanceResolutionService.class));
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
        context.refresh();
        orders = context.getBean(OrderService.class);
        acceptance = context.getBean(ChefAcceptanceService.class);
    }

    @AfterEach
    void close() {
        if (context != null) {
            context.close();
        }
    }

    @Test
    void defaultTimingSetsNoLastChance() {
        UUID id = paidOrder(menu);

        assertEquals(1800, seconds(id, "chef_acceptance_expires_at"));
        assertNull(jdbc.queryForObject("SELECT chef_acceptance_last_chance_at FROM order_schema.customer_order WHERE id = ?",
            Timestamp.class, id));
    }

    @Test
    void newTimingSetsBothTimes() {
        properties.setWindowSeconds(300);
        properties.setLastChanceSeconds(30);

        UUID id = paidOrder(menu);

        assertEquals(330, seconds(id, "chef_acceptance_expires_at"));
        assertEquals(300, seconds(id, "chef_acceptance_last_chance_at"));
    }

    @Test
    void payingAgainResetsTheLastChanceNotice() {
        properties.setWindowSeconds(300);
        properties.setLastChanceSeconds(30);
        UUID id = paidOrder(menu);
        jdbc.update("UPDATE order_schema.customer_order SET chef_acceptance_last_chance_recorded_at = now() WHERE id = ?", id);
        UUID checkout = jdbc.queryForObject("SELECT checkout_id FROM order_schema.customer_order WHERE id = ?", UUID.class, id);
        jdbc.update("UPDATE order_schema.customer_order SET status = 'PAYMENT_PENDING' WHERE id = ?", id);

        context.getBean(PaymentCallbackService.class).markCheckoutPaid(checkout, customer, "retried payment");

        assertNull(jdbc.queryForObject(
            "SELECT chef_acceptance_last_chance_recorded_at FROM order_schema.customer_order WHERE id = ?", Timestamp.class, id));
    }

    @Test
    void acceptDuringTheLastChanceIsHonoured() {
        UUID id = paidOrder(menu);
        jdbc.update("UPDATE order_schema.customer_order SET chef_acceptance_last_chance_at = now() - interval '10 seconds', "
            + "chef_acceptance_expires_at = now() + interval '20 seconds' WHERE id = ?", id);

        acceptance.accept(chefActor, id, new ChefAcceptRequest(20, null), null, "hand-" + id);

        assertEquals("CHEF_ACCEPTED", jdbc.queryForObject(
            "SELECT status FROM order_schema.customer_order WHERE id = ?", String.class, id));
    }

    /** Seconds from the payment time to the given column, both read from the database. */
    private long seconds(UUID id, String column) {
        return jdbc.queryForObject("SELECT round(extract(epoch FROM " + column + " - chef_acceptance_requested_at)) "
            + "FROM order_schema.customer_order WHERE id = ?", Long.class, id);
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
