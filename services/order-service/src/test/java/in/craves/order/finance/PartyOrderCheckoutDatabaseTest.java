package in.craves.order.finance;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.*;
import static org.springframework.test.web.client.response.MockRestResponseCreators.*;

import in.craves.order.advanced.PartyOrderCheckout;
import in.craves.order.config.ChefAcceptanceWindowProperties;
import in.craves.order.delivery.DeliveryCodeService;
import in.craves.order.event.ChefAcceptedOrderEventFactory;
import in.craves.order.exception.OrderApiException;
import in.craves.order.launchpolicy.LaunchPolicyCheckoutAspect;
import in.craves.order.launchpolicy.LaunchPolicyModels.LaunchPolicyResponse;
import in.craves.order.launchpolicy.LaunchPolicyService;
import in.craves.order.outbox.OrderDomainOutboxRepository;
import in.craves.order.schedule.ScheduledOrderModels.ScheduleStatus;
import in.craves.order.schedule.ScheduledOrderService;
import in.craves.order.security.CravesPrincipal;
import in.craves.order.service.CatalogClient.CatalogMenuItem;
import in.craves.order.service.ChefAcceptanceService;
import in.craves.order.service.NotificationInternalClient;
import in.craves.order.service.PaymentCallbackService;
import in.craves.order.web.ApiDtos.ChefAcceptRequest;
import in.craves.order.web.ApiDtos.CheckoutResponse;
import in.craves.order.web.ApiDtos.CheckoutStatus;
import java.lang.reflect.Constructor;
import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.core.env.MapPropertySource;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.test.web.client.ExpectedCount;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.client.RestClient;
import org.springframework.web.server.ResponseStatusException;

/** M24 party orders on PostgreSQL, with the Finance and launch-policy aspects; re-runs the checkout safety contract beside them. */
@EnabledIfEnvironmentVariable(named = "LEDGER_TEST_JDBC_URL", matches = ".+")
class PartyOrderCheckoutDatabaseTest extends FinancialCheckoutDatabaseTest {
    final UUID party = UUID.randomUUID();
    final UUID raita = UUID.randomUUID();
    final Instant event = Instant.now().plus(Duration.ofDays(3)).truncatedTo(ChronoUnit.SECONDS);
    final LaunchPolicyService launch = mock(LaunchPolicyService.class);
    MockRestServiceServer server;
    RestClient client;

    @Override
    void registerAdditionalOwners() {
        var builder = RestClient.builder().baseUrl("http://adv");
        server = MockRestServiceServer.bindTo(builder).build();
        client = builder.build();
        radius(100_000);
        when(catalog.getActiveMenuItem(raita)).thenReturn(new CatalogMenuItem(raita, kitchen, "Raita", "Raita", "SIDE", "VEG",
            new BigDecimal("40.00"), "INR", 1, 5, "MILD", 100, false, true, "ACTIVE"));
        context.getEnvironment().getPropertySources().addFirst(new MapPropertySource("launch", Map.of("craves.launch-policy.enforcement-enabled", "true")));
        context.registerBean(LaunchPolicyService.class, () -> launch);
        context.registerBean(LaunchPolicyCheckoutAspect.class);
        context.registerBean(ScheduledOrderService.class, () -> new ScheduledOrderService(new NamedParameterJdbcTemplate(jdbc), json, Clock.systemUTC(),
            new in.craves.order.schedule.DefaultSchedulePolicy(false, "", "", "")));
    }

    void radius(int meters) {
        when(launch.requireActive()).thenReturn(new LaunchPolicyResponse(UUID.randomUUID(), "Test", new BigDecimal("100.00"), meters, 0, 60, "INR", true,
            UUID.randomUUID(), Instant.now(), Instant.now()));
    }

    PartyOrderCheckout service() {
        try {
            Constructor<PartyOrderCheckout> c = PartyOrderCheckout.class.getDeclaredConstructor(RestClient.class, String.class, JdbcTemplate.class,
                in.craves.order.service.OrderService.class, ScheduledOrderService.class, TransactionTemplate.class);
            c.setAccessible(true);
            return c.newInstance(client, "s3cret", jdbc, orders, context.getBean(ScheduledOrderService.class), tx);
        } catch (ReflectiveOperationException e) {
            throw new IllegalStateException(e);
        }
    }

    CheckoutResponse place() {
        return service().place(actor, party, address, "Less salt");
    }

    /** 25 × 300.00 + 25 × 30.00 = 8,250.00 agreed, against menu prices of 369.00 and 40.00. */
    String quote(int portions, long total) {
        return "{\"id\":\"" + party + "\",\"kitchenId\":\"" + kitchen + "\",\"eventAt\":\"" + event + "\",\"status\":\"ACCEPTED\",\"notes\":\"No peanuts\",\"totalPaise\":" + total
            + ",\"depositPaise\":" + total + ",\"lines\":[{\"menuItemId\":\"" + menu + "\",\"name\":\"Party meal\",\"quantity\":" + portions
            + ",\"listPricePaise\":36900,\"unitPricePaise\":30000},{\"menuItemId\":\"" + raita + "\",\"name\":\"Raita\",\"quantity\":25,\"listPricePaise\":4000,\"unitPricePaise\":3000}]}";
    }

    void expectQuote(String body) {
        server.expect(requestTo("http://adv/internal/v1/bulk-orders/" + party + "/order-terms?personId=" + customer))
            .andExpect(header("X-Craves-Internal-Secret", "s3cret")).andRespond(withSuccess(body, MediaType.APPLICATION_JSON));
    }

    void expectReport(HttpStatus answer) {
        server.expect(requestTo("http://adv/internal/v1/bulk-orders/" + party + "/ordered")).andExpect(method(HttpMethod.POST))
            .andExpect(header("X-Craves-Internal-Secret", "s3cret")).andExpect(jsonPath("$.personId").value(customer.toString()))
            .andExpect(jsonPath("$.orderId").exists()).andRespond(withStatus(answer).contentType(MediaType.APPLICATION_JSON).body("{}"));
    }

    void assertNothingStored() {
        for (String table : new String[]{"checkout", "customer_order", "order_financial_snapshot", "scheduled_order_request", "party_order_checkout"}) assertEquals(0, count(table), table);
        assertEquals(1, count("cart_item"));
    }

    @Test
    void anAcceptedQuoteBecomesOneScheduledOrderAtTheQuotedPrices() {
        expectQuote(quote(25, 825_000));
        expectReport(HttpStatus.OK);
        CheckoutResponse first = place();
        server.verify();
        // 8,250.00 food + 39.00 delivery + 412.50 food GST + 7.02 delivery GST, worked out by Finance from the quoted prices.
        assertEquals(new BigDecimal("8250.00"), first.foodSubtotal());
        assertEquals(new BigDecimal("8708.52"), first.grandTotal());
        verify(finance).quote(argThat(request -> "300.00".equals(request.path("orders").get(0).path("items").get(0).path("chefBaseUnit").asText())
            && request.path("orders").get(0).path("items").get(0).path("quantity").asInt() == 25));
        var order = first.orders().getFirst();
        assertEquals("Party meal", order.items().getFirst().itemName());
        assertEquals("Less salt", order.chefNote());
        assertEquals("No peanuts", jdbc.queryForObject("SELECT customer_note FROM order_schema.customer_order", String.class));
        assertEquals(1, count("cart_item"), "the customer's cart is left alone");
        // Confirmed for the event, so it can be paid at once.
        ScheduledOrderService schedules = context.getBean(ScheduledOrderService.class);
        assertEquals(ScheduleStatus.CONFIRMED, schedules.getSchedule(actor, first.id()).status());
        assertEquals(event, schedules.getSchedule(actor, first.id()).requestedFulfilmentAt());
        var eligibility = schedules.paymentEligibility(first.id());
        assertTrue(eligibility.paymentEligible());
        assertEquals("ALL_CHEFS_CONFIRMED", eligibility.reasonCode());
        // It cannot be turned into an order for now.
        assertThrows(OrderApiException.class, () -> schedules.withdrawSchedule(actor, first.id()));

        // Again: the same checkout, without asking the quote or reporting it a second time (the mock server expects no more calls).
        assertEquals(first.id(), place().id());
        assertEquals(1, count("checkout"));
        assertEquals(1, count("scheduled_order_request"));
    }

    @Test
    void oncePaidAndAcceptedTheCourierIsBookedForTheEventNotForToday() {
        expectQuote(quote(25, 825_000));
        expectReport(HttpStatus.OK);
        CheckoutResponse checkout = place();
        UUID order = checkout.orders().getFirst().id();
        new PaymentCallbackService(jdbc, mock(NotificationInternalClient.class), new ChefAcceptanceWindowProperties()).markCheckoutPaid(checkout.id(), null, "Paid");
        assertEquals(CheckoutStatus.PAID, service().place(actor, party, address, null).status());

        var acceptance = new ChefAcceptanceService(jdbc, orders, new ChefAcceptedOrderEventFactory(json), new OrderDomainOutboxRepository(jdbc), mock(DeliveryCodeService.class));
        tx.execute(s -> acceptance.accept(new CravesPrincipal(chef, "", Set.of("CHEF")), order, new ChefAcceptRequest(45, null), UUID.randomUUID(), "accept-party-1"));

        assertEquals(event.minus(Duration.ofMinutes(30)), jdbc.queryForObject("SELECT ready_at FROM order_schema.customer_order", Timestamp.class).toInstant());
        assertTrue(jdbc.queryForObject("SELECT payload_json #>> '{data,readyAt}' FROM order_schema.domain_event_outbox WHERE event_type='CHEF_ACCEPTED_ORDER'", String.class)
            .startsWith(event.minus(Duration.ofMinutes(30)).toString().substring(0, 16)));
    }

    @Test
    void twoTapsAtOnceMakeOneOrder() {
        var builder = RestClient.builder().baseUrl("http://adv");
        server = MockRestServiceServer.bindTo(builder).ignoreExpectOrder(true).build();
        client = builder.build();
        server.expect(ExpectedCount.manyTimes(), requestTo("http://adv/internal/v1/bulk-orders/" + party + "/order-terms?personId=" + customer))
            .andRespond(withSuccess(quote(25, 825_000), MediaType.APPLICATION_JSON));
        server.expect(ExpectedCount.manyTimes(), requestTo("http://adv/internal/v1/bulk-orders/" + party + "/ordered"))
            .andRespond(withSuccess("{}", MediaType.APPLICATION_JSON));
        Set<UUID> checkouts = IntStream.range(0, 4).parallel().mapToObj(i -> place().id()).collect(Collectors.toSet());
        assertEquals(1, checkouts.size());
        assertEquals(1, count("checkout"));
        assertEquals(1, count("scheduled_order_request"));
    }

    @Test
    void someoneElseNeitherPlacesNorSeesIt() {
        var other = new CravesPrincipal(UUID.randomUUID(), "", Set.of("CUSTOMER"));
        server.expect(requestTo("http://adv/internal/v1/bulk-orders/" + party + "/order-terms?personId=" + other.identityId()))
            .andRespond(withStatus(HttpStatus.NOT_FOUND).contentType(MediaType.APPLICATION_JSON).body("{\"code\":\"BULK_ORDER_NOT_FOUND\"}"));
        assertEquals("PARTY_QUOTE_NOT_FOUND", assertThrows(OrderApiException.class, () -> service().place(other, party, address, null)).code());
        assertNothingStored();
        server.reset();
        expectQuote(quote(25, 825_000));
        expectReport(HttpStatus.OK);
        place();
        assertEquals(404, assertThrows(ResponseStatusException.class, () -> service().place(other, party, address, null)).getStatusCode().value());
        assertEquals(403, assertThrows(ResponseStatusException.class,
            () -> service().place(new CravesPrincipal(chef, "", Set.of("CHEF")), party, address, null)).getStatusCode().value());
    }

    @Test
    void aQuoteThatCannotBeOrderedStoresNothing() {
        server.expect(requestTo("http://adv/internal/v1/bulk-orders/" + party + "/order-terms?personId=" + customer))
            .andRespond(withStatus(HttpStatus.CONFLICT).contentType(MediaType.APPLICATION_JSON).body("{\"code\":\"BULK_ORDER_NOT_ACCEPTED\"}"));
        assertEquals("BULK_ORDER_NOT_ACCEPTED", assertThrows(OrderApiException.class, this::place).code());
        server.reset();
        expectQuote(quote(25, 825_001)); // the lines do not add up to the total the customer accepted
        assertEquals("PARTY_ORDERS_UNAVAILABLE", assertThrows(OrderApiException.class, this::place).code());
        server.reset();
        expectQuote(quote(1001, 30_105_000));
        assertEquals("PARTY_ORDER_TOO_LARGE", assertThrows(OrderApiException.class, this::place).code());
        server.reset();
        server.expect(requestTo("http://adv/internal/v1/bulk-orders/" + party + "/order-terms?personId=" + customer)).andRespond(withServerError());
        assertEquals("PARTY_ORDERS_UNAVAILABLE", assertThrows(OrderApiException.class, this::place).code());
        assertNothingStored();
    }

    @Test
    void aRefusedCheckoutLeavesTheQuoteFreeToTryAgain() {
        expectQuote(quote(25, 825_000));
        doThrow(new IllegalStateException("Finance not reachable")).when(finance).quote(any());
        assertThrows(RuntimeException.class, this::place);
        assertNothingStored();
        server.reset();
        radius(100); // the drop-off is about 1.5 km from the kitchen
        expectQuote(quote(25, 825_000));
        assertEquals("DELIVERY_ADDRESS_OUTSIDE_SERVICE_AREA", assertThrows(OrderApiException.class, this::place).code());
        assertNothingStored();
        server.reset();
        radius(100_000);
        org.mockito.Mockito.doAnswer(call -> quote((com.fasterxml.jackson.databind.JsonNode) call.getArgument(0))).when(finance).quote(any());
        expectQuote(quote(25, 825_000));
        expectReport(HttpStatus.OK);
        assertEquals(new BigDecimal("8708.52"), place().grandTotal());
    }

    @Test
    void anUnreportedOrderIsReportedOnTheNextCall() {
        expectQuote(quote(25, 825_000));
        expectReport(HttpStatus.SERVICE_UNAVAILABLE);
        UUID checkout = place().id();
        server.verify();
        server.reset();
        expectReport(HttpStatus.OK);
        assertEquals(checkout, place().id());
        server.verify();
        server.reset();
        assertEquals(checkout, place().id());
        assertEquals(1, jdbc.queryForObject("SELECT count(*) FROM order_schema.party_order_checkout WHERE reported_at IS NOT NULL", Integer.class));
    }
}
