package in.craves.advanced.semanticsearch;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import in.craves.advanced.aisearch.AiSearchDtos.AiChatMessage;
import in.craves.advanced.aisearch.AiSearchProvider;
import in.craves.advanced.platform.clients.MenuSearchGateway.FoundDish;
import in.craves.advanced.platform.module.ModuleRuntime;
import in.craves.advanced.semanticsearch.DishIndexRepository.IndexedDish;
import in.craves.advanced.semanticsearch.DishIndexRepository.Stored;
import in.craves.advanced.semanticsearch.SemanticSearchDtos.SearchPlan;
import in.craves.advanced.semanticsearch.SemanticSearchDtos.SemanticDish;
import in.craves.advanced.support.FakeEmbeddings;
import in.craves.advanced.support.IntegrationTestBase;
import java.math.BigDecimal;
import java.sql.Connection;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import javax.sql.DataSource;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.PlatformTransactionManager;

/**
 * Smart search and Ask Craves on the dish index, from filling it to the answer. The service's own job stays off here (no
 * CRAVES_ADV_CATALOG_INTERNAL_ORIGIN), so nothing runs behind a test's back; each new {@link Replica} is a service that just started.
 */
class DishIndexIT extends IntegrationTestBase {
    static final FakeEmbeddings EMBEDDINGS = new FakeEmbeddings();
    static final BigDecimal LAT = new BigDecimal("17.400000"), LNG = new BigDecimal("78.400000");

    @DynamicPropertySource
    static void settings(DynamicPropertyRegistry registry) {
        registry.add("CRAVES_ADV_SEARCH_EMBEDDINGS_URL", EMBEDDINGS::url);
        registry.add("CRAVES_ADV_SEARCH_EMBEDDINGS_KEY", () -> "embed-key");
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
    DishIndex index;
    @Autowired
    DishIndexRepository rows;
    @Autowired
    ModuleRuntime runtime;
    @Autowired
    ObjectMapper json;
    @Autowired
    JdbcTemplate jdbc;
    @Autowired
    PlatformTransactionManager transactions;
    @Autowired
    DataSource dataSource;

    @BeforeEach
    void empty() {
        EMBEDDINGS.reset();
        jdbc.update("DELETE FROM adv_semantic_search.dish");
        index.refresh();
    }

    /** One running copy of the service: its own memory, the shared table. */
    class Replica {
        final DishIndex index;
        final DishIndexer indexer;

        Replica(DishIndexRepository rows, DishEmbeddings embeddings, String catalogOrigin) {
            index = new DishIndex(rows, embeddings, 1);
            indexer = new DishIndexer(MENU_SEARCH, rows, index, embeddings, runtime, json, jdbc, transactions, catalogOrigin);
        }

        Replica() {
            this(rows, embeddings("small"), "http://catalog");
        }

        Replica filled() {
            indexer.run();
            index.refresh();
            return this;
        }

        List<UUID> search(String query) {
            return index.search(plan(query), LAT, LNG, 5000);
        }

        /** As a person sees it: what Catalog confirms, or its own text search. */
        List<UUID> shown(String query) {
            return new SemanticSearchService(null, MENU_SEARCH, index, null, null).search(plan(query), LAT, LNG, 5000).dishes().stream()
                    .map(SemanticDish::menuItemId).toList();
        }
    }

    DishEmbeddings embeddings(String model) {
        return new DishEmbeddings(json, model == null ? "" : EMBEDDINGS.url(), "embed-key", model == null ? "" : model);
    }

    static SearchPlan plan(String query) {
        return SemanticSearchRules.plan(query, SemanticSearchRules.normalize(query), List.of());
    }

    static UUID put(UUID id, String name, String foodType, long pricePaise) {
        MENU_SEARCH.dishes.removeIf(d -> d.menuItemId().equals(id));
        MENU_SEARCH.dishes.add(new FoundDish(id, id, "Asha's Kitchen", name, null, "Mains", foodType, "MILD", pricePaise, 100, null));
        return id;
    }

    static UUID dish(String name, String foodType, long pricePaise) {
        return put(UUID.randomUUID(), name, foodType, pricePaise);
    }

    static void soldOut(UUID id) {
        MENU_SEARCH.dishes.removeIf(d -> d.menuItemId().equals(id));
    }

    static List<String> embedded() {
        List<String> texts = EMBEDDINGS.requests.stream().flatMap(body -> body.path("input").valueStream()).map(text -> text.asText()).toList();
        EMBEDDINGS.requests.clear();
        return texts;
    }

    @Test
    void smartSearchAndAskCravesAnswerFromTheIndexWithWhatCatalogSellsNow() throws Exception {
        UUID half = dish("Paneer curry", "VEG", 15000);
        UUID best = dish("Paneer tikka", "VEG", 15000);
        UUID gone = dish("Paneer tikka roll", "VEG", 15000);
        dish("Paneer tikka platter", "VEG", 45000);
        dish("Chicken tikka", "NON_VEG", 15000);
        new Replica().filled();
        index.refresh();
        soldOut(gone);

        mvc.perform(get(SemanticSearchIT.BASE + "/dishes").param("q", "veg paneer tikka under 200").param("latitude", "17.4").param("longitude", "78.4")
                        .param("radiusMeters", "5000")).andExpect(status().isOk()).andExpect(jsonPath("$.complete").value(true))
                .andExpect(jsonPath("$.plan.maxPricePaise").value(20000)).andExpect(jsonPath("$.dishes.length()").value(2))
                .andExpect(jsonPath("$.dishes[0].menuItemId").value(best.toString())).andExpect(jsonPath("$.dishes[0].score").value(3))
                .andExpect(jsonPath("$.dishes[0].matchedBy[0]").value("paneer tikka"))
                .andExpect(jsonPath("$.dishes[1].menuItemId").value(half.toString())).andExpect(jsonPath("$.dishes[1].score").value(1));
        mvc.perform(post("/api/v1/advanced/ai-search/dishes").header("Authorization", bearer(UUID.randomUUID())).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"messages\":[{\"role\":\"USER\",\"text\":\"veg starters below 200\"}],\"latitude\":17.4,\"longitude\":78.4,\"radiusMeters\":5000}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.reply").value("Paneer it is")).andExpect(jsonPath("$.dishes.length()").value(2))
                .andExpect(jsonPath("$.dishes[0].menuItemId").value(best.toString()));
        assertThat(MENU_SEARCH.calls).hasSize(2).allSatisfy(call -> {
            assertThat(call.text()).isNull();
            assertThat(call.menuItemIds()).hasSize(3);
            assertThat(call.foodType()).isEqualTo("VEG");
            assertThat(call.maxPricePaise()).isEqualTo(20000L);
        });
        assertThat(EMBEDDINGS.keys).containsOnly("embed-key");
        assertThat(EMBEDDINGS.requests.getLast().toString()).contains("\"input\":[\"I want to eat paneer tikka\"]", "\"dimensions\":512");
    }

    @Test
    void whatCatalogChangedSinceTheLastFillIsShownAsCatalogHasItNow() {
        UUID best = dish("Paneer tikka", "VEG", 15000);
        UUID dearer = dish("Paneer tikka deluxe", "VEG", 15000);
        UUID nowChicken = dish("Paneer tikka special", "VEG", 15000);
        Replica service = new Replica().filled();
        put(dearer, "Paneer tikka deluxe", "VEG", 25000);
        put(nowChicken, "Chicken tikka special", "NON_VEG", 15000);
        assertThat(service.search("veg paneer tikka under 200")).hasSize(3);
        assertThat(service.shown("veg paneer tikka under 200")).containsExactly(best);
    }

    @Test
    void everyFilterAndTheDistanceCount() {
        UUID paneer = dish("Paneer tikka", "VEG", 15000);
        Replica service = new Replica().filled();
        assertThat(service.search("veg mild paneer under 150")).containsExactly(paneer);
        assertThat(service.search("non veg paneer")).isEmpty();
        assertThat(service.search("spicy paneer")).isEmpty();
        assertThat(service.search("paneer under 149")).isEmpty();
        assertThat(service.index.search(new SearchPlan("q", "q", List.of(), plan("paneer").searches(), null, null, "MAINS", null), LAT, LNG, 1)).hasSize(1);
        assertThat(service.index.search(new SearchPlan("q", "q", List.of(), plan("paneer").searches(), null, null, "Soups", null), LAT, LNG, 1)).isEmpty();
        embedded();
        BigDecimal north = new BigDecimal("17.445"); // 5.0 km away
        assertThat(service.index.search(plan("paneer"), north, LNG, 4900)).isEmpty();
        assertThat(embedded()).isEmpty(); // nobody cooks here: nothing to pay for
        assertThat(service.index.search(plan("paneer"), north, LNG, 5100)).containsExactly(paneer);
        assertThat(service.index.search(plan("paneer"), LAT, new BigDecimal("78.447"), 5100)).containsExactly(paneer); // 5.0 km east
        assertThat(service.index.search(plan("paneer"), LAT, new BigDecimal("78.447"), 4900)).isEmpty();
    }

    @Test
    void filtersAloneAndUnwantedThingsAreLeftToCatalog() {
        dish("Egg biryani", "EGG", 15000);
        Replica service = new Replica().filled();
        embedded();
        assertThat(service.search("veg food under 200")).isEmpty();
        assertThat(service.search("biryani without egg")).isEmpty();
        assertThat(embedded()).isEmpty();
    }

    @Test
    void meaningFindsADishThatHasNoneOfTheWordsAndNonsenseFindsNothing() {
        EMBEDDINGS.topics.putAll(Map.of("fever", 1, "khichdi", 1));
        UUID khichdi = dish("Moong khichdi", "VEG", 12000);
        for (int i = 0; i < 5; i++) dish("Chicken biryani " + i, "NON_VEG", 20000);
        Replica service = new Replica().filled();
        assertThat(service.shown("light for a fever")).containsExactly(khichdi);
        assertThat(service.shown("qwzx vbnm")).isEmpty();
        assertThat(new Replica(rows, embeddings(null), "http://catalog").filled().shown("light for a fever")).isEmpty();
    }

    @Test
    void anEmptyOrFailingIndexLeavesCatalogsOwnSearch() {
        UUID dal = dish("Dal tadka", "VEG", 15000);
        assertThat(new Replica().shown("dal")).containsExactly(dal); // not filled yet
        new Replica().filled();
        DishEmbeddings broken = new DishEmbeddings(json, "", "", "") {
            @Override
            float[] ofQuery(String words) {
                throw new IllegalStateException("broken");
            }
        };
        assertThat(new Replica(rows, broken, "http://catalog").filled().shown("dal")).containsExactly(dal);
        assertThat(MENU_SEARCH.calls).hasSize(2).allSatisfy(call -> assertThat(call.text()).isEqualTo("dal"));
    }

    @Test
    void withoutADatabaseSearchesGoOnWithTheCopyInMemory() {
        UUID dal = dish("Dal tadka", "VEG", 15000);
        AtomicInteger reads = new AtomicInteger();
        Replica service = new Replica(new DishIndexRepository(jdbc) {
            @Override
            Map<UUID, Stored> stored() {
                if (reads.incrementAndGet() > 2) throw new IllegalStateException("down");
                return super.stored();
            }
        }, embeddings(null), "http://catalog").filled();
        service.index.refresh();
        assertThat(reads).hasValue(3);
        assertThat(service.search("dal")).containsExactly(dal);
    }

    @Test
    void withoutEmbeddingsForTheSearchTheWordsStillAnswer() {
        UUID dal = dish("Dal tadka", "VEG", 15000);
        Replica service = new Replica().filled();
        embedded();
        EMBEDDINGS.status = 429;
        for (int i = 0; i < 2; i++) assertThat(service.search("dal")).containsExactly(dal);
        assertThat(embedded()).hasSize(1); // left alone after a failure, so an outage does not slow every search down
    }

    @Test
    void writesOnlyDifferencesAndEmbedsOnlyChangedText() {
        EMBEDDINGS.topics.putAll(Map.of("lentils", 1, "dal", 1));
        UUID dal = dish("Dal", "VEG", 12000);
        UUID rice = dish("Jeera rice", "VEG", 9000);
        Replica service = new Replica().filled();
        assertThat(embedded()).containsExactlyInAnyOrder("Dal. Mains", "Jeera rice. Mains");
        service.filled();
        assertThat(embedded()).isEmpty();

        put(dal, "Dal", "VEG", 13000); // the price alone needs no new embedding
        put(rice, "Ghee rice", "VEG", 9000);
        service.filled();
        assertThat(embedded()).containsExactly("Ghee rice. Mains");
        assertThat(service.search("lentils under 125")).isEmpty();
        assertThat(service.search("lentils under 130")).containsExactly(dal);
        assertThat(service.search("ghee")).containsExactly(rice);
    }

    @Test
    void aRestartReadsTheTableAndPaysForNoEmbeddingAgain() {
        EMBEDDINGS.topics.putAll(Map.of("fever", 1, "khichdi", 1));
        UUID khichdi = dish("Moong khichdi", "VEG", 12000);
        dish("Chicken biryani", "NON_VEG", 20000);
        new Replica().filled();
        embedded();

        Replica restarted = new Replica();
        restarted.index.refresh(); // before the first run, and also when Catalog does not answer it
        MENU_SEARCH.down = true;
        restarted.indexer.run();
        assertThat(restarted.search("fever")).containsExactly(khichdi);
        MENU_SEARCH.down = false;
        restarted.filled();
        assertThat(embedded()).containsExactly("I want to eat fever"); // the search itself

        assertThat(rows.stored()).hasSize(2);
        new Replica(rows, embeddings("other-model"), "http://catalog").filled();
        assertThat(embedded()).hasSize(2); // numbers of two models cannot be compared
    }

    @Test
    void goneDishesLeaveEveryReplicaButNeverAfterAnUnfinishedMenu() {
        UUID dal = dish("Dal", "VEG", 12000);
        UUID rice = dish("Rice", "VEG", 9000);
        Replica first = new Replica().filled(), second = new Replica().filled();
        soldOut(rice);
        MENU_SEARCH.down = true;
        first.filled();
        assertThat(first.search("rice")).containsExactly(rice);

        MENU_SEARCH.down = false;
        first.filled();
        assertThat(rows.stored()).containsOnlyKeys(dal);
        assertThat(first.search("rice")).isEmpty();
        assertThat(second.search("rice")).containsExactly(rice);
        second.index.refresh();
        assertThat(second.search("rice")).isEmpty();
        assertThat(second.search("dal")).containsExactly(dal);
    }

    @Test
    void whenEmbeddingsFailDishesStillGoInAndGetThemLater() {
        UUID dal = dish("Dal", "VEG", 12000);
        EMBEDDINGS.status = 500;
        Replica service = new Replica().filled();
        assertThat(service.search("dal")).containsExactly(dal);
        assertThat(rows.stored().get(dal).textHash()).isNull();
        EMBEDDINGS.status = 200;
        service.filled();
        assertThat(rows.stored().get(dal).textHash()).isNotNull();
        assertThat(rows.read(List.of(dal))).singleElement().satisfies(d -> assertThat(d.embedding()).hasSize(512).contains(1f));

        put(dal, "Dal fry", "VEG", 12000);
        EMBEDDINGS.status = 500;
        service.filled();
        assertThat(rows.read(List.of(dal))).singleElement().satisfies(d -> {
            assertThat(d.itemName()).isEqualTo("Dal fry");
            assertThat(d.embedding()).isNotNull(); // the old one, until the new text is embedded
        });
        EMBEDDINGS.status = 200;
        embedded();
        service.filled();
        assertThat(embedded()).containsExactly("Dal fry. Mains");
    }

    @Test
    void aRunThatStopsHalfWayKeepsWhatItPaidFor() {
        for (int i = 0; i < 150; i++) dish("Dish " + i, "VEG", 12000);
        AtomicInteger writes = new AtomicInteger();
        new Replica(new DishIndexRepository(jdbc) {
            @Override
            void write(List<IndexedDish> dishes, Map<UUID, float[]> embeddings) {
                if (writes.incrementAndGet() == 2) throw new IllegalStateException("stopped");
                super.write(dishes, embeddings);
            }
        }, embeddings("small"), "http://catalog").indexer.run();
        assertThat(rows.stored()).hasSize(100);
        embedded();
        new Replica().filled();
        assertThat(embedded()).hasSize(50);
        assertThat(rows.stored()).hasSize(150);
    }

    @Test
    void oneReplicaFillsAtATime() throws Exception {
        dish("Dal tadka", "VEG", 12000);
        Replica service = new Replica();
        try (Connection otherReplica = dataSource.getConnection()) {
            otherReplica.setAutoCommit(false);
            try (var lock = otherReplica.prepareStatement("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))")) {
                lock.setString(1, DishIndexer.LOCK);
                lock.execute();
            }
            service.indexer.run();
            assertThat(EMBEDDINGS.requests).isEmpty();
            assertThat(rows.stored()).isEmpty();
            otherReplica.rollback();
        }
        service.indexer.run();
        assertThat(rows.stored()).hasSize(1);
    }

    @Test
    void theCatalogAddressSwitchesItOnAndOff() {
        UUID dal = dish("Dal tadka", "VEG", 12000);
        Replica on = new Replica();
        on.indexer.tick();
        assertThat(on.search("dal")).containsExactly(dal);
        UUID later = dish("Dal fry", "VEG", 12000);
        on.indexer.tick(); // not due yet
        assertThat(on.search("dal")).containsExactly(dal);

        Replica off = new Replica(rows, embeddings("small"), "");
        off.indexer.tick();
        assertThat(off.search("dal")).isEmpty();
        assertThat(off.shown("dal")).containsExactlyInAnyOrder(dal, later);
    }

    @Test
    void aWrongEmbeddingsSettingOnlyLeavesMeaningOut() {
        assertThat(new DishEmbeddings(json, "http://ai.example.com/openai/v1/embeddings", "key", "small").configured()).isFalse();
        assertThat(new DishEmbeddings(json, EMBEDDINGS.url(), "", "small").configured()).isFalse();
    }
}
