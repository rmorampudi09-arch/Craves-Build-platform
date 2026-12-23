package in.craves.advanced.semanticsearch;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import in.craves.advanced.aisearch.AiSearchDtos.AiChatMessage;
import in.craves.advanced.aisearch.AiSearchProvider;
import in.craves.advanced.platform.clients.MenuSearchGateway.FoundDish;
import in.craves.advanced.support.FakeAzureSearch;
import in.craves.advanced.support.IntegrationTestBase;
import java.sql.Connection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import javax.sql.DataSource;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.http.MediaType;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/** Smart search and Ask Craves with the index switched on by its environment settings, from filling it to the answer. */
class DishIndexIT extends IntegrationTestBase {
    static final FakeAzureSearch AZURE = new FakeAzureSearch();

    @DynamicPropertySource
    static void index(DynamicPropertyRegistry registry) {
        registry.add("CRAVES_ADV_SEARCH_INDEX_URL", AZURE::url);
        registry.add("CRAVES_ADV_SEARCH_QUERY_KEY", () -> "query-key");
        registry.add("CRAVES_ADV_SEARCH_ADMIN_KEY", () -> "admin-key");
        registry.add("CRAVES_ADV_SEARCH_EMBEDDINGS_URL", () -> AZURE.url() + "/openai/v1/embeddings");
        registry.add("CRAVES_ADV_SEARCH_EMBEDDINGS_KEY", () -> "embed-key");
        registry.add("CRAVES_ADV_SEARCH_INDEX_MINUTES", () -> "soon"); // not a number: 10 minutes, and the service still starts
    }

    @TestConfiguration
    static class Provider {
        @Bean @Primary AiSearchProvider testAiSearchProvider() {
            return new AiSearchProvider() {
                @Override
                public boolean configured() {
                    return true;
                }

                @Override
                public Optional<String> complete(String systemPrompt, List<AiChatMessage> messages) {
                    return Optional.of("{\"reply\":\"Paneer it is\",\"searchText\":\"paneer tikka\",\"foodType\":\"VEG\",\"spiceLevel\":null,\"maxPrice\":200}");
                }
            };
        }
    }

    @Autowired
    DishIndexer indexer;
    @Autowired
    DataSource dataSource;

    @BeforeEach
    void empty() {
        AZURE.reset();
    }

    FoundDish dish(String name, String foodType, long pricePaise) {
        FoundDish dish = new FoundDish(UUID.randomUUID(), UUID.randomUUID(), "Kitchen", name, null, "Mains", foodType, "MILD", pricePaise, 100, null);
        MENU_SEARCH.dishes.add(dish);
        return dish;
    }

    @Test
    void smartSearchAndAskCravesAnswerFromTheIndexWithWhatCatalogSellsNow() throws Exception {
        FoundDish half = dish("Paneer curry", "VEG", 15000);
        FoundDish best = dish("Paneer tikka", "VEG", 15000);
        FoundDish soldOut = dish("Paneer tikka roll", "VEG", 15000);
        dish("Paneer tikka platter", "VEG", 45000);
        dish("Chicken tikka", "NON_VEG", 15000);
        indexer.run();
        assertThat(AZURE.documents).hasSize(5);
        MENU_SEARCH.dishes.remove(soldOut);

        mvc.perform(get(SemanticSearchIT.BASE + "/dishes").param("q", "veg paneer tikka under 200").param("latitude", "17.4").param("longitude", "78.4")
                        .param("radiusMeters", "5000")).andExpect(status().isOk()).andExpect(jsonPath("$.complete").value(true))
                .andExpect(jsonPath("$.plan.maxPricePaise").value(20000)).andExpect(jsonPath("$.dishes.length()").value(2))
                .andExpect(jsonPath("$.dishes[0].menuItemId").value(best.menuItemId().toString()))
                .andExpect(jsonPath("$.dishes[1].menuItemId").value(half.menuItemId().toString()));
        mvc.perform(post("/api/v1/advanced/ai-search/dishes").header("Authorization", bearer(UUID.randomUUID())).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"messages\":[{\"role\":\"USER\",\"text\":\"veg starters below 200\"}],\"latitude\":17.4,\"longitude\":78.4,\"radiusMeters\":5000}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.reply").value("Paneer it is")).andExpect(jsonPath("$.dishes.length()").value(2))
                .andExpect(jsonPath("$.dishes[0].menuItemId").value(best.menuItemId().toString()));
        assertThat(MENU_SEARCH.calls).hasSize(2).allSatisfy(call -> assertThat(call.menuItemIds()).hasSize(5));
        assertThat(AZURE.searches).filteredOn(query -> !"*".equals(query.path("search").asText())).hasSize(2)
                .allSatisfy(query -> assertThat(query.path("filter").asText()).contains("foodType eq 'VEG'", "pricePaise le 20000"));
    }

    @Test
    void oneReplicaFillsAtATimeAndAFailedRunIsNotTheServicesProblem() throws Exception {
        dish("Dal tadka", "VEG", 12000);
        try (Connection otherReplica = dataSource.getConnection()) {
            otherReplica.setAutoCommit(false);
            try (var lock = otherReplica.prepareStatement("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))")) {
                lock.setString(1, DishIndexer.LOCK);
                lock.execute();
            }
            indexer.run();
            assertThat(AZURE.requests).isEmpty();
            otherReplica.rollback();
        }
        MENU_SEARCH.down = true;
        indexer.run();
        assertThat(AZURE.documents).isEmpty();
        MENU_SEARCH.down = false;
        indexer.run();
        assertThat(AZURE.documents).hasSize(1);
    }
}
