package in.craves.integration.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import in.craves.integration.config.OrderClientProperties;
import in.craves.integration.config.PaymentProviderProperties;
import in.craves.integration.config.PaymentRoutingProperties;
import in.craves.integration.payment.RazorpayPaymentClient;
import in.craves.integration.subscription.SubscriptionPaymentService;
import in.craves.integration.web.PaymentDtos.PaymentOrderStatus;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.aop.framework.ProxyFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.interceptor.TransactionInterceptor;
import org.springframework.web.client.RestClient;

/** Signed Cashfree calls through the real Spring transaction interceptor, PostgreSQL 16 and loopback HTTP. */
@EnabledIfEnvironmentVariable(named = "LEDGER_TEST_JDBC_URL", matches = ".+")
class CashfreeWebhookStatusDatabaseTest {
    private static final String PROVIDER_ORDER = "CRV_cashfree_fixture";
    private static final String CLIENT_KEY = "LOCAL_FIXTURE_CLIENT_KEY";
    private final ObjectMapper json = new ObjectMapper().findAndRegisterModules();
    private final UUID paymentOrder = UUID.randomUUID(), checkout = UUID.randomUUID(), customer = UUID.randomUUID();
    private final AtomicInteger paidNotifications = new AtomicInteger();
    private JdbcTemplate jdbc;
    private PaymentService service;
    private HttpServer server;

    @BeforeEach
    void setUp() throws Exception {
        assertEquals("true", System.getenv("CRAVES_DISPOSABLE_TEST_DATABASE"));
        String url = System.getenv("LEDGER_TEST_JDBC_URL");
        assertTrue(url.matches("jdbc:postgresql://localhost:[0-9]+/chef_ledger_test"));
        var ds = new DriverManagerDataSource(url, System.getenv("LEDGER_TEST_DB_USER"), System.getenv("LEDGER_TEST_DB_PASSWORD"));
        jdbc = new JdbcTemplate(ds);
        assertEquals("chef_ledger_test", jdbc.queryForObject("SELECT current_database()", String.class));
        jdbc.execute("DROP SCHEMA IF EXISTS payment_schema CASCADE");
        jdbc.execute("DROP SCHEMA IF EXISTS delivery_schema CASCADE");
        Flyway.configure().dataSource(ds).defaultSchema("payment_schema").schemas("payment_schema")
            .locations("classpath:db/migration").load().migrate();
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/payments/checkout/" + checkout + "/paid", exchange -> {
            paidNotifications.incrementAndGet();
            respond(exchange, "{}");
        });
        server.createContext("/checkout/" + checkout, exchange -> respond(exchange, json.writeValueAsString(Map.of(
            "id", checkout, "customerIdentityId", customer, "status", "PENDING", "currency", "INR", "grandTotal", "100.00"))));
        server.createContext("/pg/orders/" + PROVIDER_ORDER, exchange -> {
            // The webhook worker commits PAID while Cashfree's order read still answers ACTIVE.
            jdbc.update("UPDATE payment_schema.payment_order SET status = 'PAID', provider_status = 'SUCCESS' WHERE id = ?", paymentOrder);
            respond(exchange, json.writeValueAsString(Map.of("order_id", PROVIDER_ORDER, "order_amount", "100.00",
                "order_currency", "INR", "order_status", "ACTIVE")));
        });
        server.start();
        String base = "http://127.0.0.1:" + server.getAddress().getPort();
        var cashfree = mock(PaymentProviderProperties.class);
        when(cashfree.baseUrl()).thenReturn(base);
        when(cashfree.clientId()).thenReturn("LOCAL_FIXTURE_CLIENT_ID");
        when(cashfree.clientKey()).thenReturn(CLIENT_KEY);
        when(cashfree.apiVersion()).thenReturn("2023-08-01");
        var target = new PaymentService(jdbc, json, cashfree, new PaymentRoutingProperties("CASHFREE", true, false),
            mock(RazorpayPaymentClient.class), mock(SubscriptionPaymentService.class),
            new OrderClientProperties(base, base, "LOCAL_ORDER_FIXTURE"), RestClient.builder());
        var interceptor = new TransactionInterceptor();
        interceptor.setTransactionManager(new DataSourceTransactionManager(ds));
        interceptor.setTransactionAttributeSource(new AnnotationTransactionAttributeSource());
        interceptor.afterPropertiesSet();
        var proxy = new ProxyFactory(target);
        proxy.setProxyTargetClass(true);
        proxy.addAdvice(interceptor);
        service = (PaymentService) proxy.getProxy();
        jdbc.update("""
            INSERT INTO payment_schema.payment_order
              (id, checkout_id, customer_identity_id, craves_payment_order_ref, amount, currency,
               status, provider, provider_order_id, provider_status)
            VALUES (?, ?, ?, ?, 100.00, 'INR', 'PAYMENT_PENDING', 'CASHFREE', ?, 'ACTIVE')
            """, paymentOrder, checkout, customer, PROVIDER_ORDER, PROVIDER_ORDER);
    }

    @AfterEach
    void tearDown() { if (server != null) server.stop(0); }

    @Test
    void laterSuccessForTheSamePaymentIdMarksTheOrderPaidOnce() {
        deliver("FAILED");
        deliver("SUCCESS");
        assertEquals("PAID", row().get("status"));
        assertEquals(1, paidNotifications.get());

        deliver("SUCCESS");
        assertEquals(1, paidNotifications.get());
        assertEquals(List.of("PROCESSED", "PROCESSED", "DUPLICATE"), jdbc.queryForList(
            "SELECT processing_status FROM payment_schema.webhook_inbox ORDER BY received_at", String.class));
        assertEquals(2, jdbc.queryForObject("SELECT count(*) FROM payment_schema.payment_attempt", Integer.class));
    }

    @Test
    void lateFailureDoesNotReplaceThePaidProviderStatus() {
        deliver("SUCCESS");
        deliver("FAILED");
        assertEquals(Map.of("status", "PAID", "provider_status", "SUCCESS"), row());
        assertEquals(1, paidNotifications.get());
    }

    @Test
    void verifyWithAStaleProviderAnswerKeepsTheConcurrentlyPaidOrder() {
        var response = service.verifyPayment("Bearer fixture", paymentOrder, null);
        assertEquals(Map.of("status", "PAID", "provider_status", "SUCCESS"), row());
        assertEquals(PaymentOrderStatus.PAID, response.status());
        assertEquals("SUCCESS", response.providerStatus());
        assertEquals(0, paidNotifications.get());
    }

    private void deliver(String status) {
        String raw = json.createObjectNode().put("type", "PAYMENT_" + status + "_WEBHOOK").set("data", json.createObjectNode()
            .<com.fasterxml.jackson.databind.node.ObjectNode>set("order", json.createObjectNode().put("order_id", PROVIDER_ORDER))
            .set("payment", json.createObjectNode().put("cf_payment_id", "885544").put("payment_status", status)
                .put("payment_amount", "100.00").put("payment_currency", "INR"))).toString();
        String timestamp = "1764547200000";
        service.handleWebhook(timestamp, hmac(timestamp + raw), raw);
    }

    private static String hmac(String text) {
        try {
            var mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(CLIENT_KEY.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            return Base64.getEncoder().encodeToString(mac.doFinal(text.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception error) { throw new IllegalStateException(error); }
    }

    private static void respond(HttpExchange exchange, String body) throws IOException {
        byte[] response = body.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "application/json");
        exchange.sendResponseHeaders(200, response.length);
        exchange.getResponseBody().write(response);
        exchange.close();
    }

    private Map<String, Object> row() {
        return jdbc.queryForMap("SELECT status, provider_status FROM payment_schema.payment_order WHERE id = ?", paymentOrder);
    }
}
