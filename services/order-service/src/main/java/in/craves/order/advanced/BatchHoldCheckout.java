package in.craves.order.advanced;

import com.fasterxml.jackson.databind.JsonNode;
import in.craves.order.exception.OrderApiException;
import in.craves.order.web.ApiDtos.CheckoutResponse;
import java.net.http.HttpClient;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;

/**
 * M24b: a checkout may carry the customer's M07 small-batch holds. Inside the checkout transaction each hold is BOUND in M07 (internal
 * secret) to the chef order its dish landed in and kept for as long as the checkout may still be paid; nothing is confirmed before
 * payment. After the paid callback a worker confirms each hold in M07; a checkout that is cancelled, rolled back or left unpaid past
 * the window gives its holds back. Every unexpected answer goes to REVIEW (same pattern as {@link PromotionCheckout}).
 */
@Service
@ConditionalOnProperty(name = "CRAVES_ADVANCED_CHECKOUT_BATCH_HOLDS_ENABLED", havingValue = "true")
public class BatchHoldCheckout {
    static final int MAX_HOLDS = 3; // each bind is an HTTP call inside the checkout transaction
    static final int MAX_ATTEMPTS = 20;
    /** M07 keeps a bound hold this much longer than the unpaid window, so this service's release, not the hold's expiry, ends it. */
    static final int HOLD_MARGIN_MINUTES = 10;
    private final RestClient internalApi;
    private final String secret;
    private final JdbcTemplate db;
    private final TransactionTemplate tx;
    private int unpaidMinutes = 30;
    private long nextLatePaymentSweep = System.nanoTime();

    @Autowired
    public BatchHoldCheckout(RestClient.Builder builder, JdbcTemplate db, PlatformTransactionManager manager,
                             @Value("${CRAVES_ADVANCED_INTERNAL_BASE_URL:}") String internalBaseUrl,
                             @Value("${CRAVES_ADVANCED_INTERNAL_SECRET:}") String secret) {
        this(internalBaseUrl.isBlank() ? null : builder.clone().baseUrl(internalBaseUrl).requestFactory(timeouts()).build(), secret, db, new TransactionTemplate(manager));
    }

    private in.craves.order.outbox.OrderCancelledEventWriter orderCancelled;

    @Autowired(required = false)
    void orderCancelled(in.craves.order.outbox.OrderCancelledEventWriter writer) {
        this.orderCancelled = writer;
    }

    /** Minutes an unpaid checkout keeps its holds: the same technical window the promotion path uses (5-1440). */
    @Autowired
    void unpaidMinutes(@Value("${CRAVES_ADVANCED_CHECKOUT_PROMOTION_UNPAID_MINUTES:30}") int minutes) {
        this.unpaidMinutes = Math.max(5, Math.min(1440, minutes));
    }

    BatchHoldCheckout(RestClient internalApi, String secret, JdbcTemplate db, TransactionTemplate tx) {
        this.internalApi = internalApi;
        this.secret = secret == null ? "" : secret;
        this.db = db;
        this.tx = tx;
    }

    private static JdkClientHttpRequestFactory timeouts() {
        var factory = new JdkClientHttpRequestFactory(HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build());
        factory.setReadTimeout(Duration.ofSeconds(2));
        return factory;
    }

    /** Request shape: [{"holdId": uuid, "menuItemId": uuid}], one hold per dish. Each hold must be for that dish and no bigger than its ordered quantity. */
    public static Map<UUID, UUID> parse(JsonNode request) {
        if (!request.isArray() || request.isEmpty() || request.size() > MAX_HOLDS) {
            throw OrderApiException.badRequest("INVALID_BATCH_HOLDS", "batchHolds must list 1 to " + MAX_HOLDS + " holds");
        }
        Map<UUID, UUID> holdByDish = new LinkedHashMap<>();
        var holds = new HashSet<UUID>();
        for (JsonNode entry : request) {
            UUID hold = uuid(entry, "holdId"), dish = uuid(entry, "menuItemId");
            if (entry.size() != 2 || !holds.add(hold) || holdByDish.put(dish, hold) != null) {
                throw OrderApiException.badRequest("INVALID_BATCH_HOLDS", "Each batch hold names one holdId and one menuItemId, once each");
            }
        }
        return holdByDish;
    }

    /** Runs inside the checkout transaction: any refusal rolls the checkout back, keeps the cart and gives back the holds already bound. */
    public void bind(CheckoutResponse checkout, Map<UUID, UUID> holdByDish, String authorization) {
        if (authorization == null || authorization.isBlank()) {
            throw OrderApiException.conflict("BATCH_HOLD_UNCONFIRMED", "Batch holds need the customer's own sign-in");
        }
        if (internalApi == null || secret.isBlank()) throw unavailable();
        Map<UUID, UUID> orderByDish = new HashMap<>();
        Map<UUID, Integer> quantityByDish = new HashMap<>();
        for (var order : checkout.orders()) {
            for (var item : order.items()) {
                orderByDish.put(item.menuItemId(), order.id()); // a dish belongs to one kitchen, so to one chef order
                quantityByDish.merge(item.menuItemId(), item.quantity(), Integer::sum);
            }
        }
        for (var held : holdByDish.entrySet()) {
            if (!orderByDish.containsKey(held.getKey())) {
                throw OrderApiException.conflict("BATCH_HOLD_DISH_NOT_IN_CART", "A batch hold names a dish this checkout does not contain");
            }
        }
        UUID customer = checkout.customerIdentityId();
        // Filled before each call: a bind that timed out here may still have happened in M07.
        List<UUID[]> attempted = new ArrayList<>();
        boolean inTransaction = TransactionSynchronizationManager.isSynchronizationActive();
        if (inTransaction) {
            // This step, a later one or the commit may still roll the checkout back: then give the holds back too.
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override public void afterCompletion(int status) {
                    if (status == STATUS_ROLLED_BACK) attempted.forEach(hold -> releaseQuietly(hold[0], hold[1], customer));
                }
            });
        }
        try {
            for (var held : holdByDish.entrySet()) {
                UUID dish = held.getKey(), hold = held.getValue(), order = orderByDish.get(dish);
                var body = Map.of("personId", customer, "orderId", order, "menuItemId", dish, "maxPortions", quantityByDish.get(dish),
                    "holdMinutes", unpaidMinutes + HOLD_MARGIN_MINUTES);
                attempted.add(new UUID[] {hold, order});
                try {
                    internalApi.post().uri("/internal/v1/kitchen-capacity/holds/{holdId}/bind", hold).header("X-Craves-Internal-Secret", secret)
                        .contentType(MediaType.APPLICATION_JSON).body(body).retrieve().toBodilessEntity();
                } catch (HttpClientErrorException e) {
                    int status = e.getStatusCode().value();
                    if (status == 401 || status == 403 || status == 429) throw unavailable();
                    String code = code(e);
                    throw OrderApiException.conflict("BATCH_HOLD_" + (code.isEmpty() ? "REFUSED" : code), "A batch hold could not be reserved; hold the portions again");
                } catch (RestClientException e) {
                    throw unavailable();
                }
                db.update("INSERT INTO order_schema.batch_hold_checkout(hold_id, checkout_id, chef_order_id, customer_id, menu_item_id) VALUES (?,?,?,?,?)",
                    hold, checkout.id(), order, customer, dish);
            }
        } catch (RuntimeException e) {
            if (!inTransaction) attempted.forEach(hold -> releaseQuietly(hold[0], hold[1], customer));
            throw e;
        }
    }

    /** Called by the paid callback in its own work: the worker then confirms in M07. Works while the runtime is off too. */
    static void markPaid(JdbcTemplate db, UUID checkout) {
        db.update("UPDATE order_schema.batch_hold_checkout SET state = 'CONFIRMING', attempts = 0, next_attempt_at = now(), updated_at = now() "
            + "WHERE checkout_id = ? AND state = 'RESERVED' AND EXISTS (SELECT 1 FROM order_schema.checkout c WHERE c.id = ? AND c.status = 'PAID')", checkout, checkout);
    }

    // Shares the promotion worker's thread: both only make short internal calls with 2-second timeouts.
    @Scheduled(scheduler = in.craves.order.config.WorkerSchedulingConfiguration.PROMOTION_SCHEDULER, fixedDelayString = "${CRAVES_ADVANCED_CHECKOUT_BATCH_HOLDS_POLL_MS:5000}")
    public void tick() {
        for (int i = 0; i < 20; i++) if (!runOne()) return;
    }

    record Work(UUID hold, UUID lease, String stage, UUID order, UUID customer, int attempts) { }

    public boolean runOne() {
        Work work = claim();
        if (work == null) return false;
        boolean confirm = work.stage().equals("CONFIRMING");
        try {
            if (internalApi == null || secret.isBlank()) throw new IllegalStateException("not configured");
            JsonNode answer = internalApi.post().uri("/internal/v1/kitchen-capacity/holds/{id}/" + (confirm ? "confirm" : "release"), work.hold())
                .header("X-Craves-Internal-Secret", secret).contentType(MediaType.APPLICATION_JSON)
                .body(Map.of("personId", work.customer(), "orderId", work.order())).retrieve().body(JsonNode.class);
            String expected = confirm ? "CONFIRMED" : "RELEASED";
            if (answer == null || !work.hold().toString().equals(answer.path("id").asText()) || !expected.equals(answer.path("status").asText())) {
                finish(work, "REVIEW", "CONTEXT_MISMATCH");
            } else {
                finish(work, expected, null);
            }
        } catch (RestClientResponseException e) {
            int status = e.getStatusCode().value();
            // 401/403 mean our own secret or route is wrong: retry rather than flood REVIEW.
            if (status >= 400 && status < 500 && status != 401 && status != 403 && status != 408 && status != 429) {
                String problem = code(e);
                finish(work, "REVIEW", problem.isEmpty() ? "HTTP_" + status : problem); // lapsed, voided by the chef, erased: staff decide
            } else {
                retryLater(work);
            }
        } catch (RuntimeException e) {
            retryLater(work);
        }
        return true;
    }

    private Work claim() {
        return tx.execute(status -> {
            String start = "UPDATE order_schema.batch_hold_checkout b SET state = ?, attempts = 0, next_attempt_at = now(), updated_at = now() "
                + "FROM order_schema.checkout c WHERE c.id = b.checkout_id AND ";
            // A paid checkout whose paid hook was lost (crash between the two commits) is confirmed anyway.
            db.update(start + "b.state = 'RESERVED' AND c.status = 'PAID'", "CONFIRMING");
            // Paid while its release was still waiting (not in flight): the payment wins.
            db.update(start + "b.state = 'RELEASING' AND c.status = 'PAID' AND (b.lease_until IS NULL OR b.lease_until <= now())", "CONFIRMING");
            // Left unpaid past the window: the checkout is cancelled first, so it can never be paid for portions it no longer holds.
            // A payment that lands at the same moment wins instead (cancel answers false), and its holds stay for the paid hook.
            for (UUID unpaid : db.queryForList("SELECT DISTINCT b.checkout_id FROM order_schema.batch_hold_checkout b JOIN order_schema.checkout c ON c.id = b.checkout_id "
                + "WHERE b.state = 'RESERVED' AND c.status IN ('CREATED','PAYMENT_PENDING') AND b.created_at < now() - (? * interval '1 minute') LIMIT 20",
                UUID.class, unpaidMinutes)) {
                UnpaidCheckout.cancel(db, orderCancelled, unpaid, "Not paid in time; the reserved batch portions were released");
            }
            // A checkout that can no longer be paid (cancelled here, by the customer, or failed) gives its holds back.
            db.update(start + "b.state = 'RESERVED' AND c.status NOT IN ('PAID','CREATED','PAYMENT_PENDING')", "RELEASING");
            if (System.nanoTime() - nextLatePaymentSweep >= 0) {
                nextLatePaymentSweep = System.nanoTime() + Duration.ofMinutes(1).toNanos();
                // Paid after its holds were given back: the order exists without its batch portions, so staff must look.
                db.update("UPDATE order_schema.batch_hold_checkout b SET state = 'REVIEW', last_code = 'PAID_AFTER_RELEASE', updated_at = now() "
                    + "FROM order_schema.checkout c WHERE c.id = b.checkout_id AND b.state = 'RELEASED' AND c.status = 'PAID' AND b.updated_at > now() - interval '30 days'");
            }
            var rows = db.queryForList("SELECT * FROM order_schema.batch_hold_checkout WHERE state IN ('CONFIRMING','RELEASING') AND next_attempt_at <= now() "
                + "AND (lease_until IS NULL OR lease_until <= now()) ORDER BY next_attempt_at, hold_id LIMIT 1 FOR UPDATE SKIP LOCKED");
            if (rows.isEmpty()) return null;
            var row = rows.getFirst();
            UUID lease = UUID.randomUUID(), hold = (UUID) row.get("hold_id");
            db.update("UPDATE order_schema.batch_hold_checkout SET lease_id = ?, lease_until = now() + interval '60 seconds', attempts = attempts + 1, updated_at = now() WHERE hold_id = ?",
                lease, hold);
            return new Work(hold, lease, row.get("state").toString(), (UUID) row.get("chef_order_id"), (UUID) row.get("customer_id"),
                ((Number) row.get("attempts")).intValue() + 1);
        });
    }

    private void finish(Work work, String state, String code) {
        db.update("UPDATE order_schema.batch_hold_checkout SET state = ?, last_code = ?, lease_id = NULL, lease_until = NULL, updated_at = now() "
            + "WHERE hold_id = ? AND lease_id = ?", state, code, work.hold(), work.lease());
    }

    private void retryLater(Work work) {
        db.update("UPDATE order_schema.batch_hold_checkout SET state = ?, last_code = 'OPERATION_UNCONFIRMED', next_attempt_at = now() + (? * interval '1 second'), "
            + "lease_id = NULL, lease_until = NULL, updated_at = now() WHERE hold_id = ? AND lease_id = ?",
            work.attempts() >= MAX_ATTEMPTS ? "REVIEW" : work.stage(), Math.min(3600, 1L << Math.min(work.attempts(), 11)), work.hold(), work.lease());
    }

    private void releaseQuietly(UUID hold, UUID order, UUID customer) {
        try {
            internalApi.post().uri("/internal/v1/kitchen-capacity/holds/{id}/release", hold).header("X-Craves-Internal-Secret", secret)
                .contentType(MediaType.APPLICATION_JSON).body(Map.of("personId", customer, "orderId", order)).retrieve().toBodilessEntity();
        } catch (RuntimeException ignored) {
            // shortcut: a bound hold whose release was lost lapses by itself after the unpaid window plus the margin; retry here if chefs report stuck portions.
        }
    }

    private static String code(RestClientResponseException e) {
        try {
            String code = e.getResponseBodyAs(JsonNode.class) instanceof JsonNode problem ? problem.path("code").asText("") : "";
            return code.matches("[A-Z_]{1,40}") ? code : "";
        } catch (RuntimeException notJson) {
            return ""; // e.g. a gateway HTML page
        }
    }

    private static OrderApiException unavailable() {
        return OrderApiException.serviceUnavailable("BATCH_HOLDS_UNAVAILABLE", "Batch holds cannot be reserved right now. Please try again.");
    }

    private static UUID uuid(JsonNode entry, String field) {
        try {
            if (entry.path(field).isTextual()) return UUID.fromString(entry.path(field).asText());
        } catch (IllegalArgumentException ignored) {
            // fall through
        }
        throw OrderApiException.badRequest("INVALID_BATCH_HOLDS", field + " must be a UUID");
    }
}
