package in.craves.advanced.semanticsearch;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import in.craves.advanced.platform.clients.MenuSearchGateway.FoundDish;
import in.craves.advanced.platform.web.ApiProblem;
import in.craves.advanced.semanticsearch.SemanticSearchDtos.PlannedSearch;
import in.craves.advanced.semanticsearch.SemanticSearchDtos.SearchPlan;
import in.craves.advanced.semanticsearch.SemanticSearchDtos.SemanticDish;
import in.craves.advanced.support.FakeAzureSearch;
import in.craves.advanced.support.FakeMenuSearch;
import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

/** Searching the index over real HTTP against a local stand-in, and what happens when it does not answer. */
class DishIndexTest {
    static final ObjectMapper JSON = new ObjectMapper();
    static final BigDecimal LAT = new BigDecimal("17.448300"), LNG = new BigDecimal("78.391500");
    final FakeAzureSearch azure = new FakeAzureSearch();
    final FakeMenuSearch catalog = new FakeMenuSearch();

    @AfterEach
    void stop() {
        azure.close();
    }

    DishEmbeddings embeddings(boolean on) {
        return new DishEmbeddings(JSON, on ? azure.url() + "/openai/v1/embeddings" : "", on ? "embed-key" : "", "small");
    }

    DishIndex index(boolean vectors) {
        return new DishIndex(JSON, embeddings(vectors), azure.url(), "craves-dishes", "query-key", "admin-key");
    }

    static SearchPlan plan(String query) {
        return SemanticSearchRules.plan(query, SemanticSearchRules.normalize(query), List.of());
    }

    FoundDish dish(String name, String foodType, long pricePaise) {
        FoundDish dish = new FoundDish(UUID.randomUUID(), UUID.randomUUID(), "Kitchen", name, null, "Mains", foodType, "MILD", pricePaise, 100, null);
        catalog.dishes.add(dish);
        return dish;
    }

    void fill(DishIndex index, boolean vectors) {
        new DishIndexer(catalog, index, embeddings(vectors), null, JSON, null, null, "10").fill();
        azure.requests.clear();
        azure.searches.clear();
        azure.embeddings.clear();
    }

    List<SemanticDish> search(DishIndex index, SearchPlan plan) {
        return new SemanticSearchService(null, catalog, index, null, null).search(plan, LAT, LNG, 5000).dishes();
    }

    @Test
    void asksForWordsMeaningFiltersAndDistance() {
        DishIndex index = index(true);
        FoundDish paneer = dish("Paneer tikka", "VEG", 15000);
        fill(index, true);

        assertThat(index.search(plan("spicy veg paneer tikka under 200"), LAT, LNG, 5000)).containsExactly(paneer.menuItemId());

        assertThat(azure.requests).containsExactly("POST /openai/v1/embeddings embed-key",
                "POST /indexes('craves-dishes')/docs/search.post.search?api-version=2026-04-01 query-key");
        assertThat(azure.embeddings.getFirst().toString()).contains("\"input\":[\"paneer tikka\"]", "\"dimensions\":512", "\"model\":\"small\"");
        JsonNode query = azure.searches.getFirst();
        assertThat(query.path("search").asText()).isEqualTo("paneer tikka");
        assertThat(query.path("searchMode").asText()).isEqualTo("any");
        assertThat(query.path("select").asText()).isEqualTo("id");
        assertThat(query.path("top").asInt()).isEqualTo(50);
        assertThat(query.path("filter").asText()).isEqualTo("geo.distance(location, geography'POINT(78.391500 17.448300)') le 5.000"
                + " and foodType eq 'VEG' and spiceLevel eq 'SPICY' and pricePaise le 20000");
        JsonNode vector = query.path("vectorQueries").path(0);
        assertThat(vector.path("kind").asText()).isEqualTo("vector");
        assertThat(vector.path("fields").asText()).isEqualTo("vector");
        assertThat(vector.path("k").asInt()).isEqualTo(10);
        assertThat(vector.path("vector").size()).isEqualTo(512);
    }

    @Test
    void staffTermsWidenTheWordsAndACategoryCannotBreakOutOfItsFilter() {
        SearchPlan plan = new SearchPlan("q", "q", List.of(), List.of(new PlannedSearch("tonight", true), new PlannedSearch("khichdi", false)),
                null, null, "Chef's x' or true", null);
        JsonNode query = index(false).query(plan, LAT, LNG, 1, null);
        assertThat(query.path("search").asText()).isEqualTo("tonight khichdi");
        assertThat(query.path("filter").asText()).endsWith("le 0.001 and category eq 'Chef''s x'' or true'");
        assertThat(query.has("vectorQueries")).isFalse();
    }

    @Test
    void filtersAloneAndUnwantedThingsAreLeftToCatalog() {
        DishIndex index = index(false);
        dish("Egg biryani", "EGG", 15000);
        fill(index, false);
        assertThat(index.search(plan("veg food under 200"), LAT, LNG, 5000)).isEmpty();
        assertThat(index.search(plan("biryani without egg"), LAT, LNG, 5000)).isEmpty();
        assertThat(azure.searches).isEmpty();
    }

    @Test
    void keepsTheIndexOrderAndShowsOnlyWhatCatalogSellsNow() {
        DishIndex index = index(false);
        FoundDish one = dish("Paneer", "VEG", 15000);
        FoundDish both = dish("Paneer tikka", "VEG", 15000);
        FoundDish soldOut = dish("Paneer tikka roll", "VEG", 15000);
        FoundDish dearer = dish("Tikka paneer deluxe", "VEG", 15000);
        FoundDish nowChicken = dish("Tikka paneer special", "VEG", 15000);
        fill(index, false);
        catalog.dishes.remove(soldOut);
        catalog.dishes.remove(dearer);
        catalog.dishes.remove(nowChicken);
        FoundDish changed = new FoundDish(nowChicken.menuItemId(), nowChicken.kitchenId(), "Kitchen", nowChicken.itemName(), null, "Mains", "NON_VEG",
                "MILD", 15000L, 100, null);
        catalog.dishes.addFirst(changed);
        catalog.dishes.add(new FoundDish(dearer.menuItemId(), dearer.kitchenId(), "Kitchen", dearer.itemName(), null, "Mains", "VEG", "MILD", 25000L, 100, null));

        List<SemanticDish> found = search(index, plan("veg paneer tikka under 200"));

        assertThat(found).extracting(SemanticDish::menuItemId).containsExactly(both.menuItemId(), one.menuItemId());
        assertThat(found).allSatisfy(d -> assertThat(d.foodType()).isEqualTo("VEG"));
        assertThat(found.getFirst().score()).isGreaterThan(found.getLast().score());
        assertThat(found.getFirst().matchedBy()).containsExactly("paneer tikka");
        assertThat(catalog.calls).singleElement().satisfies(call -> {
            assertThat(call.text()).isNull();
            assertThat(call.menuItemIds()).hasSize(5);
            assertThat(call.foodType()).isEqualTo("VEG");
            assertThat(call.maxPricePaise()).isEqualTo(20000L);
        });
    }

    @Test
    void anIndexThatFailsIsSlowOrFindsNothingLeavesCatalogsOwnSearch() {
        DishIndex failing = index(false);
        FoundDish dal = dish("Dal tadka", "VEG", 15000);
        fill(failing, false);
        azure.searchStatus = 503;
        for (int i = 0; i < 2; i++) assertThat(search(failing, plan("dal"))).extracting(SemanticDish::menuItemId).containsExactly(dal.menuItemId());
        assertThat(azure.searches).hasSize(1); // left alone after a failure, so an outage does not slow every search down
        assertThat(catalog.calls).allSatisfy(call -> assertThat(call.text()).isEqualTo("dal"));

        azure.searchStatus = 200;
        azure.searchDelayMillis = 4000;
        long started = System.nanoTime();
        assertThat(search(index(false), plan("dal"))).hasSize(1);
        assertThat(System.nanoTime() - started).isLessThan(3_500_000_000L);

        azure.searchDelayMillis = 0;
        azure.documents.clear(); // not filled yet
        assertThat(search(index(false), plan("dal"))).hasSize(1);
    }

    @Test
    void withoutVectorsTheWordsStillSearch() {
        DishIndex index = index(true);
        dish("Dal tadka", "VEG", 15000);
        fill(index, true);
        azure.embeddingStatus = 429;
        for (int i = 0; i < 2; i++) assertThat(index.search(plan("dal"), LAT, LNG, 5000)).hasSize(1);
        assertThat(azure.embeddings).hasSize(1);
        assertThat(azure.searches).allSatisfy(query -> assertThat(query.has("vectorQueries")).isFalse());
    }

    @Test
    void aWrongSettingOnlyLeavesTheIndexUnused() {
        for (String url : List.of("", "http://name.search.windows.net", "https://user@name.search.windows.net", "https://name.search.windows.net/x", "not a url")) {
            DishIndex index = new DishIndex(JSON, embeddings(false), url, "craves-dishes", "query-key", "admin-key");
            assertThat(index.fillable()).isFalse();
            assertThat(index.search(plan("dal"), LAT, LNG, 5000)).isEmpty();
        }
        assertThat(new DishIndex(JSON, embeddings(false), azure.url(), "Bad'Name", "query-key", "admin-key").fillable()).isFalse();
        assertThat(new DishIndex(JSON, embeddings(false), azure.url(), "craves-dishes", "query-key", "").fillable()).isFalse();
        assertThat(new DishIndex(JSON, embeddings(false), azure.url(), "craves-dishes", "", "admin-key").search(plan("dal"), LAT, LNG, 5000)).isEmpty();
        assertThat(new DishEmbeddings(JSON, "http://ai.example.com/openai/v1/embeddings", "key", "small").configured()).isFalse();
        assertThat(azure.requests).isEmpty();
        dish("Dal tadka", "VEG", 15000);
        assertThat(search(new DishIndex(JSON, embeddings(false), "", "craves-dishes", "", ""), plan("dal"))).hasSize(1);
        catalog.down = true;
        assertThatThrownBy(() -> search(index(false), plan("dal"))).isInstanceOf(ApiProblem.class);
    }
}
