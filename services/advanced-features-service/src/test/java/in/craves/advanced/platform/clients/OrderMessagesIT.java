package in.craves.advanced.platform.clients;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import in.craves.advanced.platform.clients.OrderMessages.Change;
import in.craves.advanced.platform.clients.OrderMessages.ChangedLine;
import in.craves.advanced.platform.clients.OrderMessages.Notice;
import in.craves.advanced.platform.clients.OrderMessages.PartyNotice;
import in.craves.advanced.support.IntegrationTestBase;
import java.net.InetSocketAddress;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

/** What is decided here reaches Order service once it answers, is not lost when it does not, and a refusal waits for a person. */
class OrderMessagesIT extends IntegrationTestBase {
    @Autowired
    JdbcTemplate jdbc;
    @Autowired
    ObjectMapper json;
    HttpServer orderService;
    final List<String> received = new CopyOnWriteArrayList<>();
    volatile int answer = 200;
    volatile String answerBody = "{\"result\":\"APPLIED\"}";
    OrderMessages messages;

    @BeforeEach
    void setUp() throws Exception {
        jdbc.update("DELETE FROM adv_platform.order_message");
        orderService = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        orderService.createContext("/", exchange -> {
            String body = new String(exchange.getRequestBody().readAllBytes());
            if ("test-only".equals(exchange.getRequestHeaders().getFirst("X-Craves-Internal-Secret"))) received.add(exchange.getRequestURI().getPath() + " " + body);
            byte[] bytes = answerBody.getBytes();
            exchange.sendResponseHeaders(answer, bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.close();
        });
        orderService.start();
        messages = new OrderMessages(jdbc, json, "http://127.0.0.1:" + orderService.getAddress().getPort() + "/", "test-only");
    }

    @AfterEach
    void stop() {
        orderService.stop(0);
    }

    Map<String, Object> row(UUID id) {
        return jdbc.queryForMap("SELECT state, attempts, last_code FROM adv_platform.order_message WHERE id = ?", id);
    }

    @Test
    void anAgreedChangeIsSentOnceAndRetriedUntilOrderServiceAnswers() throws Exception {
        UUID id = UUID.randomUUID();
        UUID order = UUID.randomUUID();
        UUID line = UUID.randomUUID();
        for (int i = 0; i < 2; i++) messages.change(Change.ORDER_CHANGED, id, order, 8_000, List.of(new ChangedLine(line, "REDUCE", "Raita", 3, 1, null)));
        answer = 503;
        messages.sendDue();
        assertThat(row(id)).containsEntry("state", "PENDING").containsEntry("attempts", 1).containsEntry("last_code", "HTTP_503");
        messages.sendDue(); // not due again yet
        assertThat(received).hasSize(1);
        jdbc.update("UPDATE adv_platform.order_message SET next_attempt_at = now()");
        answer = 200;
        messages.sendDue();
        assertThat(row(id)).containsEntry("state", "DONE");
        assertThat(received).hasSize(2).allMatch(call -> call.startsWith("/internal/v1/orders/" + order + "/changes "));
        JsonNode sent = json.readTree(received.getLast().substring(received.getLast().indexOf(' ') + 1));
        assertThat(sent.path("kind").asText()).isEqualTo("ORDER_CHANGED");
        assertThat(sent.path("amountPaise").asLong()).isEqualTo(8_000);
        assertThat(sent.path("lines").path(0).path("orderItemId").asText()).isEqualTo(line.toString());
    }

    @Test
    void aRefusedRefundWaitsForAPersonAndAnOldNoticeIsDropped() {
        UUID dispute = UUID.randomUUID();
        messages.change(Change.DISPUTE_RESOLVED, dispute, UUID.randomUUID(), 100, List.of());
        answer = 409;
        answerBody = "{\"code\":\"REFUND_NEEDS_STAFF\",\"message\":\"x\"}";
        messages.sendDue();
        assertThat(row(dispute)).containsEntry("state", "REVIEW").containsEntry("last_code", "REFUND_NEEDS_STAFF");
        UUID asked = UUID.randomUUID();
        messages.notice(Notice.ORDER_CHANGE_ASKED, asked, UUID.randomUUID());
        jdbc.update("UPDATE adv_platform.order_message SET created_at = now() - interval '2 hours' WHERE id = ?", asked);
        messages.sendDue();
        assertThat(row(asked)).containsEntry("state", "DROPPED");
        assertThat(received).hasSize(1);
    }

    @Test
    void everyNewPartyPriceIsItsOwnNotice() {
        UUID request = UUID.randomUUID();
        for (int i = 0; i < 2; i++) messages.partyNotice(PartyNotice.PARTY_PRICE_READY, request, UUID.randomUUID(), UUID.randomUUID());
        messages.sendDue();
        assertThat(received).hasSize(2).allMatch(call -> call.startsWith("/internal/v1/orders/" + request + "/party-notices "));
    }

    @Test
    void withoutAnAddressMessagesWait() {
        UUID id = UUID.randomUUID();
        OrderMessages silent = new OrderMessages(jdbc, json, "", "test-only");
        silent.notice(Notice.ORDER_DISPUTE_OPENED, id, UUID.randomUUID());
        silent.sendDue();
        assertThat(row(id)).containsEntry("state", "PENDING").containsEntry("attempts", 0);
    }
}
