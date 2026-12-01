package in.craves.integration.refund;

import static org.junit.jupiter.api.Assertions.*;

import in.craves.integration.refund.RefundModels.EventEnvelope;
import in.craves.integration.refund.RefundModels.RefundRequestedData;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;

@EnabledIfEnvironmentVariable(named = "LEDGER_TEST_JDBC_URL", matches = ".+")
class RefundPaidOrderLookupDatabaseTest {
    @Test
    void refundUsesThePaidOrderWhenANewerUnpaidOrderExistsForTheCheckout() {
        assertEquals("true", System.getenv("CRAVES_DISPOSABLE_TEST_DATABASE"));
        String url = System.getenv("LEDGER_TEST_JDBC_URL");
        assertTrue(url.matches("jdbc:postgresql://localhost:[0-9]+/chef_ledger_test"));
        var ds = new DriverManagerDataSource(url, System.getenv("LEDGER_TEST_DB_USER"), System.getenv("LEDGER_TEST_DB_PASSWORD"));
        var jdbc = new JdbcTemplate(ds);
        assertEquals("chef_ledger_test", jdbc.queryForObject("SELECT current_database()", String.class));
        jdbc.execute("DROP SCHEMA IF EXISTS payment_schema CASCADE");
        jdbc.execute("DROP SCHEMA IF EXISTS delivery_schema CASCADE");
        Flyway.configure().dataSource(ds).defaultSchema("payment_schema").schemas("payment_schema")
            .locations("classpath:db/migration").load().migrate();
        UUID checkout = UUID.randomUUID(), customer = UUID.randomUUID(), chefOrder = UUID.randomUUID();
        UUID paid = UUID.randomUUID(), unpaid = UUID.randomUUID();
        String seed = """
            INSERT INTO payment_schema.payment_order(id,checkout_id,customer_identity_id,craves_payment_order_ref,
              amount,currency,status,provider,provider_order_id,provider_payment_id,created_at)
            VALUES (?,?,?,?,1000,'INR',?,?,?,?,now() - (? * INTERVAL '1 minute'))
            """;
        jdbc.update(seed, paid, checkout, customer, "REF_PAID", "PAID", "CASHFREE", "CRV_paid", null, 10);
        jdbc.update(seed, unpaid, checkout, customer, "REF_UNPAID", "PAYMENT_PENDING", "RAZORPAY", "order_Unpaid", null, 0);
        var event = new EventEnvelope<>(UUID.randomUUID(), "REFUND_REQUESTED", "1.0", Instant.now(), UUID.randomUUID(),
            UUID.randomUUID(), "order-service", chefOrder.toString(),
            new RefundRequestedData(checkout, chefOrder, customer, new BigDecimal("220.00"), "INR", "CHEF_DECLINED", Instant.now()));
        var service = new RefundRequestService(jdbc, new RefundEventValidator());

        // FOR UPDATE needs the transaction the @Transactional proxy opens in production.
        assertEquals(Boolean.TRUE, new TransactionTemplate(new DataSourceTransactionManager(ds)).execute(s -> service.accept(event, "{}")));
        assertEquals(paid, jdbc.queryForObject("SELECT payment_order_id FROM payment_schema.refund", UUID.class));
    }
}
