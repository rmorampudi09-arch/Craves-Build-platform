package in.craves.order.advanced;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.content;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.header;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withStatus;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

import com.fasterxml.jackson.databind.ObjectMapper;
import in.craves.order.exception.OrderApiException;
import in.craves.order.web.ApiDtos.CheckoutResponse;
import in.craves.order.web.ApiDtos.OrderItemResponse;
import in.craves.order.web.ApiDtos.OrderResponse;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;

class BatchHoldCheckoutTest {
    private final ObjectMapper json = new ObjectMapper();
    private final UUID biryani = UUID.randomUUID(), raita = UUID.randomUUID(), hold = UUID.randomUUID(), order = UUID.randomUUID();

    @Test
    void parsingRefusesAnythingButOneHoldPerDish() throws Exception {
        assertEquals(Map.of(biryani, hold), BatchHoldCheckout.parse(json.readTree("[{\"holdId\":\"" + hold + "\",\"menuItemId\":\"" + biryani + "\"}]")));
        for (String bad : List.of("{}", "[]", "[{\"holdId\":\"x\",\"menuItemId\":\"" + biryani + "\"}]",
            "[{\"holdId\":\"" + hold + "\",\"menuItemId\":\"" + biryani + "\",\"extra\":1}]",
            "[{\"holdId\":\"" + hold + "\",\"menuItemId\":\"" + biryani + "\"},{\"holdId\":\"" + UUID.randomUUID() + "\",\"menuItemId\":\"" + biryani + "\"}]",
            "[{\"holdId\":\"" + hold + "\",\"menuItemId\":\"" + biryani + "\"},{\"holdId\":\"" + hold + "\",\"menuItemId\":\"" + raita + "\"}]")) {
            assertEquals(HttpStatus.BAD_REQUEST, assertThrows(OrderApiException.class, () -> BatchHoldCheckout.parse(json.readTree(bad))).status(), bad);
        }
    }

    private final org.springframework.jdbc.core.JdbcTemplate db = org.mockito.Mockito.mock(org.springframework.jdbc.core.JdbcTemplate.class);
    private static final String BIND = "https://adv.test/internal/v1/kitchen-capacity/holds/%s/bind", RELEASE = "https://adv.test/internal/v1/kitchen-capacity/holds/%s/release";

    @Test
    void bindsEachHoldToItsChefOrderWithTheInternalSecretAndNeverConfirmsIt() {
        var builder = RestClient.builder().baseUrl("https://adv.test");
        var server = MockRestServiceServer.bindTo(builder).build();
        var checkout = checkout();
        server.expect(requestTo(BIND.formatted(hold))).andExpect(method(HttpMethod.POST)).andExpect(header("X-Craves-Internal-Secret", "s3cret"))
            .andExpect(content().json("{\"personId\":\"" + checkout.customerIdentityId() + "\",\"orderId\":\"" + order + "\",\"menuItemId\":\"" + biryani
                + "\",\"maxPortions\":3,\"holdMinutes\":40}", true))
            .andRespond(withSuccess("{}", MediaType.APPLICATION_JSON));
        new BatchHoldCheckout(builder.build(), "s3cret", db, null).bind(checkout, Map.of(biryani, hold), "Bearer customer");
        server.verify(); // one bind and nothing else: no confirm before payment
        org.mockito.Mockito.verify(db).update(org.mockito.ArgumentMatchers.contains("INSERT INTO order_schema.batch_hold_checkout"),
            org.mockito.ArgumentMatchers.eq(hold), org.mockito.ArgumentMatchers.eq(checkout.id()), org.mockito.ArgumentMatchers.eq(order),
            org.mockito.ArgumentMatchers.eq(checkout.customerIdentityId()), org.mockito.ArgumentMatchers.eq(biryani));
    }

    @Test
    void refusedOrUnreachableHoldsStopTheCheckoutAndGiveBackWhatWasBound() {
        var builder = RestClient.builder().baseUrl("https://adv.test");
        var server = MockRestServiceServer.bindTo(builder).build();
        var service = new BatchHoldCheckout(builder.build(), "s3cret", db, null);
        UUID second = UUID.randomUUID();
        var both = new java.util.LinkedHashMap<UUID, UUID>();
        both.put(biryani, hold);
        both.put(raita, second);
        server.expect(requestTo(BIND.formatted(hold))).andRespond(withSuccess("{}", MediaType.APPLICATION_JSON));
        server.expect(requestTo(BIND.formatted(second)))
            .andRespond(withStatus(HttpStatus.CONFLICT).contentType(MediaType.APPLICATION_JSON).body("{\"code\":\"HOLD_EXPIRED\"}"));
        // The first hold was bound for a checkout that now fails: it is released, not left reserved (and never confirmed).
        server.expect(requestTo(RELEASE.formatted(hold))).andExpect(header("X-Craves-Internal-Secret", "s3cret"))
            .andExpect(content().json("{\"orderId\":\"" + order + "\"}")).andRespond(withSuccess("{}", MediaType.APPLICATION_JSON));
        server.expect(requestTo(RELEASE.formatted(second))).andRespond(withStatus(HttpStatus.CONFLICT));
        var refused = assertThrows(OrderApiException.class, () -> service.bind(checkout(), both, "Bearer customer"));
        assertEquals(HttpStatus.CONFLICT, refused.status());
        assertEquals("BATCH_HOLD_HOLD_EXPIRED", refused.code());
        server.verify();

        server.reset();
        server.expect(requestTo(BIND.formatted(hold))).andRespond(withStatus(HttpStatus.BAD_GATEWAY));
        server.expect(requestTo(RELEASE.formatted(hold))).andRespond(withStatus(HttpStatus.BAD_GATEWAY));
        assertEquals(HttpStatus.SERVICE_UNAVAILABLE,
            assertThrows(OrderApiException.class, () -> service.bind(checkout(), Map.of(biryani, hold), "Bearer customer")).status());

        assertEquals(HttpStatus.CONFLICT,
            assertThrows(OrderApiException.class, () -> service.bind(checkout(), Map.of(UUID.randomUUID(), hold), "Bearer customer")).status());
        assertEquals(HttpStatus.CONFLICT, assertThrows(OrderApiException.class, () -> service.bind(checkout(), Map.of(biryani, hold), null)).status());
        // Without the internal route configured nothing is reserved.
        assertEquals(HttpStatus.SERVICE_UNAVAILABLE, assertThrows(OrderApiException.class,
            () -> new BatchHoldCheckout(null, "s3cret", db, null).bind(checkout(), Map.of(biryani, hold), "Bearer customer")).status());
    }

    private CheckoutResponse checkout() {
        var items = List.of(item(biryani, 2), item(raita, 1), item(biryani, 1));
        var chefOrder = new OrderResponse(order, UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID(), "K", null, "INR", BigDecimal.TEN, BigDecimal.ZERO,
            BigDecimal.ZERO, BigDecimal.ZERO, BigDecimal.TEN, null, null, null, null, items, Instant.EPOCH, Instant.EPOCH);
        return new CheckoutResponse(UUID.randomUUID(), UUID.randomUUID(), null, "INR", BigDecimal.TEN, BigDecimal.ZERO, BigDecimal.ZERO, BigDecimal.ZERO,
            BigDecimal.TEN, null, null, null, List.of(chefOrder), Instant.EPOCH);
    }

    private static OrderItemResponse item(UUID dish, int quantity) {
        return new OrderItemResponse(UUID.randomUUID(), dish, "Dish", "MAIN", "VEG", BigDecimal.ONE, quantity, BigDecimal.valueOf(quantity));
    }
}
