package in.craves.advanced.semanticsearch;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import in.craves.advanced.platform.clients.MenuSearchGateway.FoundDish;
import in.craves.advanced.support.FakeAzureSearch;
import in.craves.advanced.support.FakeMenuSearch;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

class DishIndexerTest {
    static final ObjectMapper JSON = new ObjectMapper();
    final FakeAzureSearch azure = new FakeAzureSearch();
    final FakeMenuSearch catalog = new FakeMenuSearch();

    @AfterEach
    void stop() {
        azure.close();
    }

    DishIndexer indexer(boolean vectors) {
        DishEmbeddings embeddings = new DishEmbeddings(JSON, vectors ? azure.url() + "/openai/v1/embeddings" : "", "embed-key", "small");
        return new DishIndexer(catalog, new DishIndex(JSON, embeddings, azure.url(), "craves-dishes", "query-key", "admin-key"), embeddings, null, JSON,
                null, null, "10");
    }

    void put(UUID id, String name, long pricePaise) {
        catalog.dishes.removeIf(d -> d.menuItemId().equals(id));
        catalog.dishes.add(new FoundDish(id, id, "Asha's Kitchen", name, null, "Mains", "VEG", "MILD", pricePaise, 0, null));
    }

    JsonNode sent(UUID id) {
        return azure.documents.get(id.toString());
    }

    @Test
    void createsTheIndexAndSendsEveryDishOnSale() {
        for (int i = 0; i < 5; i++) put(UUID.randomUUID(), "Dish " + i, 12000);
        UUID dal = catalog.dishes.getFirst().menuItemId();
        indexer(false).fill();

        assertThat(azure.requests.getFirst()).isEqualTo("PUT /indexes('craves-dishes')?api-version=2026-04-01 admin-key");
        assertThat(azure.documents).hasSize(5);
        JsonNode dish = sent(dal);
        assertThat(dish.path("itemName").asText()).isEqualTo("Dish 0");
        assertThat(dish.path("pricePaise").asLong()).isEqualTo(12000);
        assertThat(dish.path("location").toString()).isEqualTo("{\"type\":\"Point\",\"coordinates\":[78.4,17.4]}");
        assertThat(dish.path("description").isNull()).isTrue();
        assertThat(dish.has("vector")).isFalse();
        for (JsonNode field : azure.index.path("fields")) {
            String name = field.path("name").asText();
            // Azure turns these on by itself when they are left out.
            assertThat(field.has("sortable") && field.has("facetable") && field.has("filterable") && field.has("searchable")).as(name).isTrue();
            assertThat(field.path("retrievable").asBoolean()).as(name).isEqualTo(!"location".equals(name) && !"vector".equals(name));
        }
        assertThat(azure.index.path("fields")).filteredOn(f -> "vector".equals(f.path("name").asText())).singleElement()
                .satisfies(f -> assertThat(f.path("dimensions").asInt()).isEqualTo(512));
    }

    @Test
    void sendsOnlyDifferencesAndEmbedsOnlyChangedText() {
        UUID dal = UUID.randomUUID(), rice = UUID.randomUUID();
        put(dal, "Dal", 12000);
        put(rice, "Jeera rice", 9000);
        indexer(true).fill();
        assertThat(azure.embeddings).singleElement().satisfies(body -> assertThat(body.path("input").size()).isEqualTo(2));
        assertThat(sent(dal).path("vector").path(0).asDouble()).isEqualTo("Dal. Mains".length() / 1000.0);
        assertThat(sent(rice).path("vector").path(0).asDouble()).isEqualTo("Jeera rice. Mains".length() / 1000.0);

        azure.writes.clear();
        azure.embeddings.clear();
        indexer(true).fill();
        assertThat(azure.writes).isEmpty();
        assertThat(azure.embeddings).isEmpty();

        put(dal, "Dal", 13000); // the price alone needs no new vector
        put(rice, "Ghee rice", 9000);
        indexer(true).fill();
        assertThat(azure.writes).hasSize(2);
        assertThat(azure.embeddings).singleElement().satisfies(body -> assertThat(body.path("input").toString()).isEqualTo("[\"Ghee rice. Mains\"]"));
        assertThat(sent(dal).path("pricePaise").asLong()).isEqualTo(13000);
        assertThat(sent(dal).path("vector").size()).isEqualTo(512);
    }

    @Test
    void removesGoneDishesButNeverAfterAnUnfinishedMenu() {
        UUID dal = UUID.randomUUID(), rice = UUID.randomUUID();
        put(dal, "Dal", 12000);
        put(rice, "Rice", 9000);
        indexer(false).fill();
        catalog.dishes.removeIf(d -> d.menuItemId().equals(rice));

        catalog.down = true;
        assertThatThrownBy(() -> indexer(false).fill()).hasMessage("down");
        assertThat(azure.documents).hasSize(2);

        catalog.down = false;
        indexer(false).fill();
        assertThat(azure.documents).containsOnlyKeys(dal.toString());
    }

    @Test
    void withoutVectorsDishesStillGoInAndGetTheirVectorsLater() {
        UUID dal = UUID.randomUUID();
        put(dal, "Dal", 12000);
        azure.embeddingStatus = 500;
        indexer(true).fill();
        assertThat(sent(dal).path("itemName").asText()).isEqualTo("Dal");
        assertThat(sent(dal).has("vector")).isFalse();

        azure.writes.clear();
        indexer(true).fill();
        assertThat(azure.writes).isEmpty(); // nothing new to say yet
        azure.embeddingStatus = 200;
        indexer(true).fill();
        assertThat(sent(dal).path("vector").size()).isEqualTo(512);
    }

    @Test
    void aRefusedDishIsSentAgain() {
        UUID dal = UUID.randomUUID(), rice = UUID.randomUUID();
        put(dal, "Dal", 12000);
        put(rice, "Rice", 9000);
        azure.refusedId = rice.toString();
        indexer(false).fill();
        assertThat(azure.documents).containsOnlyKeys(dal.toString());
        azure.refusedId = null;
        indexer(false).fill();
        assertThat(azure.documents).hasSize(2);
    }

    @Test
    void listsAnIndexLongerThanOnePage() {
        for (int i = 0; i < 1500; i++) {
            String id = new UUID(7, i).toString();
            azure.documents.put(id, JSON.createObjectNode().put("id", id));
        }
        put(UUID.randomUUID(), "Dal", 12000);
        indexer(false).fill();
        assertThat(azure.documents).hasSize(1);
    }
}
