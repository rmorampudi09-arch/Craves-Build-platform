package in.craves.integration.payment;

import static org.assertj.core.api.Assertions.assertThat;

import in.craves.integration.config.PaymentProviderProperties;
import in.craves.integration.fleet.FleetDatabase;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.UUID;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;

/** The Cashfree inbox keys a delivery by what its signature covers, not by the unsigned x-idempotency-key header. */
@EnabledIfEnvironmentVariable(named = "LEDGER_TEST_JDBC_URL", matches = ".+")
class CashfreeWebhookInboxServiceDatabaseTest {
    static final String SECRET = "test-client-key";
    static final String VERSION = "2025-01-01";
    static final String BODY = "{\"data\":{\"payment\":{\"cf_payment_id\":\"1\",\"payment_status\":\"SUCCESS\"}}}";
    static final String OTHER = "{\"data\":{\"payment\":{\"cf_payment_id\":\"2\",\"payment_status\":\"SUCCESS\"}}}";
    final FleetDatabase database = new FleetDatabase();
    final CashfreeWebhookInboxService inbox = new CashfreeWebhookInboxService(database.db, new PaymentProviderProperties("sandbox", false,
        false, "2025-01-01", "client", SECRET, "https://sandbox.cashfree.com", "https://api.cashfree.com", "https://craves.in/payment/return",
        "https://api.craves.in/api/v1/payments/webhooks/cashfree", "", 300, "2025-01-01,2023-08-01"), new CashfreeWebhookProperties());
    final String timestamp = Long.toString(System.currentTimeMillis());

    @Test
    void aCapturedDeliveryReplayedUnderAnotherHeaderKeyIsTheSameDelivery() {
        assertThat(inbox.accept(timestamp, sign(BODY), VERSION, "cf-key-1", BODY)).isTrue();
        assertThat(inbox.accept(timestamp, sign(BODY), VERSION, "attacker-key", BODY)).isFalse();
        assertThat(inbox.accept(timestamp, sign(BODY), VERSION, null, BODY)).isFalse();
        assertThat(inbox.accept(timestamp, sign(BODY), VERSION, "cf-key-1", BODY)).as("Cashfree's own retry").isFalse();
        assertThat(rows()).isEqualTo(1);
        assertThat(database.db.queryForObject("SELECT idempotency_key FROM payment_schema.cashfree_webhook_delivery", String.class))
            .isEqualTo(CashfreeWebhookInboxService.derivedIdempotencyKey(VERSION, BODY));
    }

    @Test
    void aRetryOfADeliveryStoredUnderItsHeaderKeyBeforeDerivedKeysIsStillADuplicate() {
        database.db.update("INSERT INTO payment_schema.cashfree_webhook_delivery (id, idempotency_key, webhook_version, webhook_timestamp, "
            + "webhook_signature, raw_payload, processing_status, last_seen_at) VALUES (?, 'cf-key-1', ?, ?, ?, ?, 'COMPLETED', "
            + "now() - INTERVAL '1 minute')", UUID.randomUUID(), VERSION, Long.parseLong(timestamp), sign(BODY), BODY);

        assertThat(inbox.accept(timestamp, sign(BODY), VERSION, "cf-key-1", BODY)).isFalse();

        assertThat(rows()).isEqualTo(1);
        assertThat(database.db.queryForObject("SELECT last_seen_at > now() - INTERVAL '30 seconds' FROM payment_schema.cashfree_webhook_delivery",
            Boolean.class)).isTrue();
    }

    @Test
    void differentDeliveriesAreEachStoredWhateverTheirHeaderKeys() {
        assertThat(inbox.accept(timestamp, sign(BODY), VERSION, "cf-key-1", BODY)).isTrue();
        assertThat(inbox.accept(timestamp, sign(OTHER), VERSION, "cf-key-2", OTHER)).isTrue();
        assertThat(rows()).isEqualTo(2);
    }

    /** An unsigned header naming a stored row's key can't keep a different, signed delivery out. */
    @Test
    void aDifferentDeliveryUnderAStoredRowsHeaderKeyIsStored() {
        database.db.update("INSERT INTO payment_schema.cashfree_webhook_delivery (id, idempotency_key, webhook_version, webhook_timestamp, "
            + "webhook_signature, raw_payload, processing_status) VALUES (?, 'cf-key-1', ?, ?, ?, ?, 'COMPLETED')", UUID.randomUUID(), VERSION,
            Long.parseLong(timestamp), sign(BODY), BODY);

        assertThat(inbox.accept(timestamp, sign(OTHER), VERSION, "cf-key-1", OTHER)).isTrue();
        assertThat(rows()).isEqualTo(2);
    }

    private int rows() {
        return database.db.queryForObject("SELECT COUNT(*) FROM payment_schema.cashfree_webhook_delivery", Integer.class);
    }

    private String sign(String body) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(SECRET.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            return Base64.getEncoder().encodeToString(mac.doFinal((timestamp + body).getBytes(StandardCharsets.UTF_8)));
        } catch (Exception exception) {
            throw new IllegalStateException(exception);
        }
    }
}
