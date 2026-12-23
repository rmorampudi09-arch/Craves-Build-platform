package in.craves.order.advanced;

import com.fasterxml.jackson.databind.JsonNode;
import in.craves.order.exception.OrderApiException;
import in.craves.order.schedule.ScheduledOrderModels.CreateScheduleRequest;
import in.craves.order.schedule.ScheduledOrderService;
import in.craves.order.security.CravesPrincipal;
import in.craves.order.service.OrderService;
import in.craves.order.web.ApiDtos.CartItemResponse;
import in.craves.order.web.ApiDtos.CheckoutRequest;
import in.craves.order.web.ApiDtos.CheckoutResponse;
import java.math.BigDecimal;
import java.net.http.HttpClient;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.server.ResponseStatusException;

/**
 * M24 party orders: turns a party quote the customer accepted in M09 into one normal checkout. Kitchen, dishes, quantities, prices, event
 * time and the note for the chef are read from M09 with the internal secret for this customer, never from the app. The checkout is made
 * by {@link OrderService#checkout} from those lines, so launch policy, delivery fee, platform fee, GST and chef earnings are worked out
 * by the existing code from the quoted prices, and it is paid in full like any order. It is scheduled for the event, already confirmed:
 * the chef agreed to the time by quoting. One checkout per quote, for ever: a second call returns the same one, whatever became of it.
 */
@Service
@ConditionalOnProperty(name = "CRAVES_ADVANCED_CHECKOUT_PARTY_ORDERS_ENABLED", havingValue = "true")
public class PartyOrderCheckout {
    /** Finance prices at most this many of one dish in an order. */
    static final int MAX_PORTIONS_PER_DISH = 1000;
    /** 5 crore rupees: the order's money columns hold 8 digits of rupees, and fees and GST come on top of the food. */
    static final long MAX_TOTAL_PAISE = 5_000_000_000L;
    private static final Logger LOGGER = LoggerFactory.getLogger(PartyOrderCheckout.class);
    private final RestClient internalApi;
    private final String secret;
    private final JdbcTemplate db;
    private final OrderService orders;
    private final ScheduledOrderService schedules;
    private final TransactionTemplate tx;

    @Autowired
    public PartyOrderCheckout(RestClient.Builder builder, JdbcTemplate db, OrderService orders, ScheduledOrderService schedules,
                              PlatformTransactionManager manager, @Value("${CRAVES_ADVANCED_INTERNAL_BASE_URL:}") String internalBaseUrl,
                              @Value("${CRAVES_ADVANCED_INTERNAL_SECRET:}") String secret) {
        this(internalBaseUrl.isBlank() ? null : builder.clone().baseUrl(internalBaseUrl).requestFactory(timeouts()).build(), secret, db, orders,
            schedules, new TransactionTemplate(manager));
    }

    PartyOrderCheckout(RestClient internalApi, String secret, JdbcTemplate db, OrderService orders, ScheduledOrderService schedules, TransactionTemplate tx) {
        this.internalApi = internalApi;
        this.secret = secret == null ? "" : secret;
        this.db = db;
        this.orders = orders;
        this.schedules = schedules;
        this.tx = tx;
    }

    private static JdkClientHttpRequestFactory timeouts() {
        var factory = new JdkClientHttpRequestFactory(HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build());
        factory.setReadTimeout(Duration.ofSeconds(2));
        return factory;
    }

    public CheckoutResponse place(CravesPrincipal customer, UUID bulkOrderId, UUID deliveryAddressId, String chefNote) {
        if (customer == null || !customer.hasRole("CUSTOMER")) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Customer access is required");
        UUID checkoutId = db.queryForList("SELECT checkout_id FROM order_schema.party_order_checkout WHERE bulk_order_id = ?", UUID.class, bulkOrderId)
            .stream().findFirst().orElse(null);
        if (checkoutId == null) {
            JsonNode quote = quote(bulkOrderId, customer.identityId());
            List<CartItemResponse> lines = lines(quote);
            // The chef's own copy of what the customer wrote when asking for the quote (spice level, allergies) goes with the order.
            var request = new CheckoutRequest(deliveryAddressId, quote.path("notes").asText(null), null, null, null, null, null, chefNote);
            checkoutId = tx.execute(status -> placeOnce(customer, bulkOrderId, request, quote, lines));
        }
        CheckoutResponse checkout = orders.getCheckout(customer, checkoutId); // another person's answers 404
        report(bulkOrderId, customer.identityId(), checkout.orders().getFirst().id());
        return checkout;
    }

    private UUID placeOnce(CravesPrincipal customer, UUID bulkOrderId, CheckoutRequest request, JsonNode quote, List<CartItemResponse> lines) {
        // A second tap waits here until the first one has committed, and then finds its checkout.
        db.update("INSERT INTO order_schema.party_order_checkout(bulk_order_id) VALUES (?) ON CONFLICT (bulk_order_id) DO NOTHING", bulkOrderId);
        UUID already = db.queryForObject("SELECT checkout_id FROM order_schema.party_order_checkout WHERE bulk_order_id = ? FOR UPDATE", UUID.class, bulkOrderId);
        if (already != null) return already;
        CheckoutResponse checkout = orders.checkout(customer, request, lines);
        if (checkout.orders().size() != 1 || !checkout.orders().getFirst().kitchenId().equals(lines.getFirst().kitchenId())
            || checkout.foodSubtotal().movePointRight(2).longValueExact() != quote.path("totalPaise").asLong(-1)) {
            throw OrderApiException.conflict("PARTY_QUOTE_CHANGED", "This quote no longer matches the kitchen's menu. Ask the chef for a new one.");
        }
        schedules.attachAgreedTime(customer, checkout.id(), "party-order-" + bulkOrderId,
            new CreateScheduleRequest(Instant.parse(quote.path("eventAt").asText()), "Asia/Kolkata"));
        db.update("UPDATE order_schema.party_order_checkout SET checkout_id = ? WHERE bulk_order_id = ?", checkout.id(), bulkOrderId);
        return checkout.id();
    }

    private JsonNode quote(UUID bulkOrderId, UUID customer) {
        if (internalApi == null || secret.isBlank()) throw unavailable();
        try {
            JsonNode quote = internalApi.get().uri("/internal/v1/bulk-orders/{id}/order-terms?personId={person}", bulkOrderId, customer)
                .header("X-Craves-Internal-Secret", secret).retrieve().body(JsonNode.class);
            if (quote == null || !bulkOrderId.toString().equals(quote.path("id").asText()) || !"ACCEPTED".equals(quote.path("status").asText())
                || !quote.path("eventAt").isTextual()) throw unavailable();
            return quote;
        } catch (HttpClientErrorException.NotFound e) {
            throw OrderApiException.notFound("PARTY_QUOTE_NOT_FOUND", "This party quote was not found");
        } catch (HttpClientErrorException.Conflict e) {
            String code = code(e);
            throw OrderApiException.conflict(code.isEmpty() ? "PARTY_QUOTE_NOT_ORDERABLE" : code, "This party quote cannot be ordered");
        } catch (RestClientException e) {
            throw unavailable();
        }
    }

    /** The agreed lines at the chef's quoted prices; anything that does not add up to the quoted total is refused, never guessed. */
    private static List<CartItemResponse> lines(JsonNode quote) {
        List<CartItemResponse> lines = new ArrayList<>();
        Set<UUID> dishes = new HashSet<>();
        long total = 0;
        try {
            UUID kitchen = UUID.fromString(quote.path("kitchenId").asText());
            for (JsonNode line : quote.path("lines")) {
                UUID dish = UUID.fromString(line.path("menuItemId").asText());
                JsonNode unit = line.path("unitPricePaise");
                int quantity = line.path("quantity").asInt();
                if (!unit.isIntegralNumber() || unit.asLong() < 0 || quantity < 1 || !dishes.add(dish)) throw unavailable();
                long lineTotal = Math.multiplyExact(unit.asLong(), quantity);
                total = Math.addExact(total, lineTotal);
                if (quantity > MAX_PORTIONS_PER_DISH || total > MAX_TOTAL_PAISE) {
                    throw OrderApiException.conflict("PARTY_ORDER_TOO_LARGE", "At most " + MAX_PORTIONS_PER_DISH + " portions of one dish can be ordered in the app");
                }
                lines.add(new CartItemResponse(dish, dish, kitchen, line.path("name").asText(), null, BigDecimal.valueOf(unit.asLong(), 2), "INR", quantity,
                    BigDecimal.valueOf(lineTotal, 2), null, null));
            }
        } catch (IllegalArgumentException | ArithmeticException unreadable) {
            throw unavailable();
        }
        if (lines.isEmpty() || total < 1 || total != quote.path("totalPaise").asLong(-1)) throw unavailable();
        return lines;
    }

    /**
     * Lets M09 show the order on the request. shortcut: tried when the checkout is made and on every repeat until it works; add a
     * worker if requests are seen without their order.
     */
    private void report(UUID bulkOrderId, UUID customer, UUID orderId) {
        if (internalApi == null || db.queryForList("SELECT 1 FROM order_schema.party_order_checkout WHERE bulk_order_id = ? AND reported_at IS NULL",
            Integer.class, bulkOrderId).isEmpty()) return;
        try {
            internalApi.post().uri("/internal/v1/bulk-orders/{id}/ordered", bulkOrderId).header("X-Craves-Internal-Secret", secret)
                .contentType(MediaType.APPLICATION_JSON).body(Map.of("personId", customer, "orderId", orderId)).retrieve().toBodilessEntity();
            db.update("UPDATE order_schema.party_order_checkout SET reported_at = now() WHERE bulk_order_id = ?", bulkOrderId);
        } catch (RuntimeException e) {
            LOGGER.warn("A party order was placed but the advanced service was not told yet: {}", e.getClass().getSimpleName());
        }
    }

    private static String code(HttpClientErrorException e) {
        try {
            String code = e.getResponseBodyAs(JsonNode.class) instanceof JsonNode problem ? problem.path("code").asText("") : "";
            return code.matches("[A-Z_]{1,60}") ? code : "";
        } catch (RuntimeException notJson) {
            return "";
        }
    }

    private static OrderApiException unavailable() {
        return OrderApiException.serviceUnavailable("PARTY_ORDERS_UNAVAILABLE", "Party orders cannot be placed right now. Please try again.");
    }
}
