package in.craves.order.service;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.fasterxml.jackson.databind.json.JsonMapper;
import in.craves.order.web.ApiDtos.ChefAcceptanceView;
import in.craves.order.web.ApiDtos.OrderStatus;
import java.time.Instant;
import org.junit.jupiter.api.Test;

class ChefAcceptanceViewTest {
    private static final Instant NOW = Instant.parse("2026-12-01T10:00:28Z");
    private static final Instant LAST_CHANCE = Instant.parse("2026-12-01T10:05:00Z");
    private static final Instant EXPIRES = Instant.parse("2026-12-01T10:05:30Z");

    private final ObjectMapper json = JsonMapper.builder().findAndAddModules()
        .disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS).build();

    private JsonNode node(ChefAcceptanceView view) throws Exception {
        return json.readTree(json.writeValueAsString(view));
    }

    @Test
    void pendingOrderCarriesDeadlineLastChanceAndServerTime() throws Exception {
        ChefAcceptanceView view = ChefAcceptanceView.of(OrderStatus.CHEF_ACCEPTANCE_PENDING, EXPIRES, LAST_CHANCE, null, NOW);

        assertThat(view).isEqualTo(new ChefAcceptanceView(EXPIRES, LAST_CHANCE, NOW, null));
        JsonNode node = node(view);
        assertThat(node.get("expiresAt").asText()).isEqualTo("2026-12-01T10:05:30Z");
        assertThat(node.get("lastChanceAt").asText()).isEqualTo("2026-12-01T10:05:00Z");
        assertThat(node.get("serverTime").asText()).isEqualTo("2026-12-01T10:00:28Z");
        assertThat(node.has("rejectionCode")).isFalse();
    }

    @Test
    void pendingOrderOnTheOldTimingHasNoLastChance() throws Exception {
        JsonNode node = node(ChefAcceptanceView.of(OrderStatus.CHEF_ACCEPTANCE_PENDING, EXPIRES, null, null, NOW));

        assertThat(node.has("lastChanceAt")).isFalse();
        assertThat(node.has("expiresAt")).isTrue();
        assertThat(node.has("serverTime")).isTrue();
    }

    @Test
    void timedOutOrderCarriesOnlyTheCode() throws Exception {
        ChefAcceptanceView view = ChefAcceptanceView.of(OrderStatus.CHEF_REJECTED, EXPIRES, LAST_CHANCE, "CHEF_ACCEPTANCE_TIMEOUT", NOW);

        assertThat(view).isEqualTo(new ChefAcceptanceView(null, null, null, "CHEF_ACCEPTANCE_TIMEOUT"));
        assertThat(node(view).toString()).isEqualTo("{\"rejectionCode\":\"CHEF_ACCEPTANCE_TIMEOUT\"}");
    }

    @Test
    void declinedOrderCarriesTheDeclineCode() throws Exception {
        ChefAcceptanceView view = ChefAcceptanceView.of(OrderStatus.CHEF_REJECTED, EXPIRES, null, "CHEF_DECLINED", NOW);

        assertThat(node(view).toString()).isEqualTo("{\"rejectionCode\":\"CHEF_DECLINED\"}");
    }

    @Test
    void otherStatusesCarryNothing() {
        for (OrderStatus status : new OrderStatus[] {OrderStatus.PREPARING, OrderStatus.DELIVERED, OrderStatus.CANCELLED}) {
            assertThat(ChefAcceptanceView.of(status, EXPIRES, LAST_CHANCE, "CHEF_DECLINED", NOW)).as(status.name()).isNull();
        }
        assertThat(ChefAcceptanceView.of(OrderStatus.CHEF_REJECTED, null, null, null, NOW)).isNull();
        assertThat(ChefAcceptanceView.of(OrderStatus.CHEF_ACCEPTANCE_PENDING, null, null, null, NOW)).isNull();
    }
}
