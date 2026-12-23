package in.craves.advanced.platform.clients;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import in.craves.advanced.platform.AdvancedSettings;
import in.craves.advanced.platform.clients.MenuSearchGateway.MenuSearch;
import in.craves.advanced.platform.web.ApiProblem;
import java.math.BigDecimal;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;

class HttpMenuSearchGatewayTest {
    @Test
    void readsCatalogDiscoveryAndSkipsEntriesWithoutAnId() throws Exception {
        UUID id = UUID.randomUUID();
        var dishes = HttpMenuSearchGateway.dishes(new ObjectMapper().readTree("""
                {"menuItems":[{"id":"%s","kitchenId":"%s","kitchenName":"asha-k","kitchenDisplayName":"Asha's Kitchen","itemName":"Dal",
                  "category":"Mains","foodType":"VEG","spiceLevel":"MILD","price":150.50,"distanceMeters":800},{"itemName":"no id"}]}
                """.formatted(id, UUID.randomUUID())));
        assertThat(dishes).singleElement().satisfies(d -> {
            assertThat(d.menuItemId()).isEqualTo(id);
            assertThat(d.kitchenName()).isEqualTo("Asha's Kitchen");
            assertThat(d.pricePaise()).isEqualTo(15050L);
            assertThat(d.distanceMeters()).isEqualTo(800);
        });
    }

    @Test
    void asksCatalogForGivenDishesAPriceLimitAndThePrivateFeed() throws Exception {
        UUID id = UUID.randomUUID(), after = UUID.randomUUID();
        AtomicReference<String> asked = new AtomicReference<>();
        AtomicReference<String> answer = new AtomicReference<>("{\"menuItems\":[]}");
        AtomicReference<Integer> status = new AtomicReference<>(200);
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> {
            asked.set(exchange.getRequestURI() + " " + exchange.getRequestHeaders().getFirst("X-Craves-Internal-Key"));
            byte[] body = answer.get().getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(status.get(), body.length);
            exchange.getResponseBody().write(body);
            exchange.close();
        });
        server.start();
        try {
            String url = "http://127.0.0.1:" + server.getAddress().getPort();
            AdvancedSettings settings = new AdvancedSettings(null, null, null, false, null, url, null, 0);
            HttpMenuSearchGateway catalog = new HttpMenuSearchGateway(new ObjectMapper(), settings, url, "internal-key");

            catalog.nearbyDishes(new MenuSearch(new BigDecimal("17.4"), new BigDecimal("78.4"), 5000, null, "VEG", null, null, 19950L, List.of(id, after), 2));
            assertThat(asked.get()).startsWith("/api/v1/discovery/menu-items?").contains("maxPrice=199.50", "menuItemIds=" + id, after.toString())
                    .endsWith(" null"); // the internal key never goes on a public route

            String dish = "{\"id\":\"%s\",\"itemName\":\"Dal\",\"price\":150,\"kitchenLatitude\":17.44,\"kitchenLongitude\":78.39}".formatted(id);
            answer.set("[" + dish + "]");
            assertThat(catalog.sellableDishes(after)).singleElement().satisfies(one -> {
                assertThat(one.dish().menuItemId()).isEqualTo(id);
                assertThat(one.latitude()).isEqualByComparingTo("17.44");
                assertThat(one.longitude()).isEqualByComparingTo("78.39");
            });
            assertThat(asked.get()).isEqualTo("/api/v1/catalog/internal/menu-items?after=" + after + " internal-key");
            catalog.sellableDishes(null);
            assertThat(asked.get()).isEqualTo("/api/v1/catalog/internal/menu-items internal-key");

            // Half a menu is never taken for the whole one.
            answer.set("[" + dish + ",{\"itemName\":\"no id\"}]");
            assertThatThrownBy(() -> catalog.sellableDishes(null)).isInstanceOf(ApiProblem.class);
            answer.set("[" + dish.replace("17.44", "null") + "]");
            assertThatThrownBy(() -> catalog.sellableDishes(null)).isInstanceOf(ApiProblem.class);
            answer.set("[]");
            status.set(403);
            assertThatThrownBy(() -> catalog.sellableDishes(null)).hasMessageContaining("HTTP 403");
            asked.set(null);
            for (String[] wrong : new String[][] {{"http://catalog", ""}, {"", "internal-key"}, {"http://catalog.example.com", "internal-key"}}) {
                assertThatThrownBy(() -> new HttpMenuSearchGateway(new ObjectMapper(), settings, wrong[0], wrong[1]).sellableDishes(null))
                        .hasMessageContaining("not usable");
            }
            assertThat(asked.get()).isNull();
        } finally {
            server.stop(0);
        }
    }
}
