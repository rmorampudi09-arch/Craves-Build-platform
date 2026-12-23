package in.craves.advanced.semanticsearch;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import in.craves.advanced.platform.clients.GatewayHttp;
import in.craves.advanced.semanticsearch.SemanticSearchDtos.PlannedSearch;
import in.craves.advanced.semanticsearch.SemanticSearchDtos.SearchPlan;
import java.math.BigDecimal;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * The dish index on Azure AI Search (REST). CRAVES_ADV_SEARCH_INDEX_URL (https://name.search.windows.net) and
 * CRAVES_ADV_SEARCH_QUERY_KEY switch searching on; the URL and CRAVES_ADV_SEARCH_ADMIN_KEY switch filling on ({@link DishIndexer});
 * CRAVES_ADV_SEARCH_INDEX_NAME is craves-dishes by default. A wrong setting only leaves the index unused. It says which dishes match
 * best and nothing else: Catalog decides what is shown. Searches, answers and keys are never logged.
 */
@Component
class DishIndex {
    /** Newest stable version in Microsoft's list on 23 Dec 2026. */
    static final String API_VERSION = "2026-04-01";
    /** Meaning brings in at most this many dishes: the nearest vectors always exist, however far they are from the words. */
    static final int NEAREST_VECTORS = 10;
    /** After a failed search the index is left alone this long, so an outage does not slow every search down. */
    static final long PAUSE_NANOS = 30_000_000_000L;
    private static final int LIST_PAGE = 1000;
    private static final Logger log = LoggerFactory.getLogger(DishIndex.class);

    /** What the index holds of a dish: hashes of its fields and of the text its vector was made from (null = no vector). */
    record Stored(String contentHash, String textHash) { }

    private final ObjectMapper json;
    private final DishEmbeddings embeddings;
    private final String name;
    private final String queryKey;
    private final String adminKey;
    private final GatewayHttp forSearch;
    private final GatewayHttp forFill;
    private volatile long pausedUntil = System.nanoTime();

    @Autowired
    DishIndex(ObjectMapper json, DishEmbeddings embeddings, @Value("${CRAVES_ADV_SEARCH_INDEX_URL:}") String url,
              @Value("${CRAVES_ADV_SEARCH_INDEX_NAME:craves-dishes}") String name, @Value("${CRAVES_ADV_SEARCH_QUERY_KEY:}") String queryKey,
              @Value("${CRAVES_ADV_SEARCH_ADMIN_KEY:}") String adminKey) {
        this.json = json;
        this.embeddings = embeddings;
        this.name = name.strip();
        this.queryKey = queryKey.strip();
        this.adminKey = adminKey.strip();
        String origin = this.name.matches("[a-z0-9][a-z0-9-]{0,126}[a-z0-9]") ? GatewayHttp.origin(url) : null;
        boolean search = origin != null && GatewayHttp.usableKey(this.queryKey);
        boolean fill = origin != null && GatewayHttp.usableKey(this.adminKey);
        if (!url.isBlank() && !(search && fill)) log.warn("Dish index settings are incomplete or invalid: searching {}, filling {}", search, fill);
        this.forSearch = search ? new GatewayHttp(json, origin, "DISH_INDEX_UNAVAILABLE", Duration.ofMillis(1500), 256 * 1024) : null;
        this.forFill = fill ? new GatewayHttp(json, origin, "DISH_INDEX_UNAVAILABLE", Duration.ofSeconds(20), 4 * 1024 * 1024) : null;
    }

    /** The dishes that match best, best first. Empty when there are no words to match, nothing matches, or the index is not set up, slow or failing. */
    List<UUID> search(SearchPlan plan, BigDecimal latitude, BigDecimal longitude, int radiusMeters) {
        String words = words(plan);
        if (forSearch == null || words.isEmpty() || System.nanoTime() - pausedUntil < 0) return List.of();
        try {
            ObjectNode query = query(plan, latitude, longitude, radiusMeters, embeddings.ofQuery(words));
            GatewayHttp.Reply reply = forSearch.call("POST", path("/docs/search.post.search"), Map.of("api-key", queryKey), query);
            if (reply.status() == 200 && reply.body() != null) {
                List<UUID> ids = new ArrayList<>();
                for (JsonNode hit : reply.body().path("value")) ids.add(UUID.fromString(hit.path("id").asText()));
                return List.copyOf(ids);
            }
            log.warn("Dish index search answered HTTP {}", reply.status());
        } catch (RuntimeException failed) {
            log.warn("Dish index search failed: {}", failed.getClass().getSimpleName());
        }
        pausedUntil = System.nanoTime() + PAUSE_NANOS;
        return List.of();
    }

    /**
     * The person's words and the staff concepts' search terms together. Empty when only filters were meant, and for "no egg" or "without
     * onion": the index would answer with egg and onion dishes, while Catalog's own search only finds dishes that say all the words.
     */
    static String words(SearchPlan plan) {
        String words = plan.searches().stream().map(PlannedSearch::text).filter(Objects::nonNull).collect(Collectors.joining(" "));
        return Stream.of(words.split(" ")).anyMatch(SemanticSearchRules.NEGATIONS::contains) ? "" : words;
    }

    /** The words are normalized (letters and digits only), so none of them can be query syntax. */
    ObjectNode query(SearchPlan plan, BigDecimal latitude, BigDecimal longitude, int radiusMeters, JsonNode vector) {
        List<String> filters = new ArrayList<>();
        filters.add("geo.distance(location, geography'POINT(" + longitude.toPlainString() + " " + latitude.toPlainString() + ")') le "
                + BigDecimal.valueOf(radiusMeters, 3).toPlainString()); // kilometres
        if (plan.foodType() != null) filters.add("foodType eq " + quoted(plan.foodType()));
        if (plan.spiceLevel() != null) filters.add("spiceLevel eq " + quoted(plan.spiceLevel()));
        if (plan.category() != null) filters.add("category eq " + quoted(plan.category()));
        if (plan.maxPricePaise() != null) filters.add("pricePaise le " + plan.maxPricePaise());
        ObjectNode query = json.createObjectNode().put("search", words(plan)).put("searchMode", "any").put("filter", String.join(" and ", filters))
                .put("select", "id").put("top", SemanticSearchRules.MAX_RESULTS);
        if (vector != null) {
            query.putArray("vectorQueries").addObject().put("kind", "vector").put("fields", "vector").put("k", NEAREST_VECTORS).set("vector", vector);
        }
        return query;
    }

    private static String quoted(String text) {
        return "'" + text.replace("'", "''") + "'";
    }

    boolean fillable() {
        return forFill != null;
    }

    /** Creates the index, or adds what a newer version of this code defines. Azure refuses a changed field: use a new index name then. */
    void createOrUpdate() {
        ObjectNode index = json.createObjectNode().put("name", name).put("defaultScoringProfile", "dish-name-first");
        ArrayNode fields = index.putArray("fields");
        field(fields, "id", "Edm.String", false, true).put("key", true).put("sortable", true);
        field(fields, "kitchenId", "Edm.String", false, false);
        field(fields, "kitchenName", "Edm.String", true, false);
        field(fields, "itemName", "Edm.String", true, false).put("analyzer", "en.lucene");
        field(fields, "description", "Edm.String", true, false).put("analyzer", "en.lucene");
        field(fields, "category", "Edm.String", true, true).put("analyzer", "en.lucene").put("normalizer", "lowercase");
        field(fields, "foodType", "Edm.String", false, true);
        field(fields, "spiceLevel", "Edm.String", false, true);
        field(fields, "pricePaise", "Edm.Int64", false, true);
        // Filter only: a kitchen is somebody's home, so the index never gives its place back.
        field(fields, "location", "Edm.GeographyPoint", false, true).put("retrievable", false);
        field(fields, "contentHash", "Edm.String", false, false);
        field(fields, "textHash", "Edm.String", false, false);
        // Always there, empty without embeddings: a field can be added to an index later but never taken out.
        field(fields, "vector", "Collection(Edm.Single)", true, false).put("retrievable", false).put("dimensions", DishEmbeddings.DIMENSIONS)
                .put("vectorSearchProfile", "meaning");
        ObjectNode vectors = index.putObject("vectorSearch");
        vectors.putArray("algorithms").addObject().put("name", "hnsw-cosine").put("kind", "hnsw").putObject("hnswParameters").put("metric", "cosine");
        vectors.putArray("profiles").addObject().put("name", "meaning").put("algorithm", "hnsw-cosine");
        index.putArray("scoringProfiles").addObject().put("name", "dish-name-first").putObject("text").putObject("weights")
                .put("itemName", 4).put("category", 2);
        GatewayHttp.Reply reply = forFill.call("PUT", path(""), Map.of("api-key", adminKey, "Prefer", "return=representation"), index);
        if (reply.status() / 100 != 2) throw failed("create or update", reply);
    }

    /** Every attribute is set: Azure's defaults make each field filterable, sortable and facetable, which fills the small Free tier. */
    private static ObjectNode field(ArrayNode fields, String name, String type, boolean searchable, boolean filterable) {
        return fields.addObject().put("name", name).put("type", type).put("key", false).put("searchable", searchable)
                .put("filterable", filterable).put("sortable", false).put("facetable", false).put("retrievable", true);
    }

    /** Every dish in the index. The index itself is the record of what was sent, so it can be deleted or replaced at any time. */
    Map<UUID, Stored> stored() {
        Map<UUID, Stored> out = new HashMap<>();
        String last = null;
        while (true) {
            ObjectNode query = json.createObjectNode().put("search", "*").put("orderby", "id asc").put("select", "id,contentHash,textHash")
                    .put("top", LIST_PAGE);
            if (last != null) query.put("filter", "id gt " + quoted(last));
            GatewayHttp.Reply reply = forFill.call("POST", path("/docs/search.post.search"), Map.of("api-key", adminKey), query);
            if (reply.status() != 200 || reply.body() == null) throw failed("list", reply);
            JsonNode page = reply.body().path("value");
            for (JsonNode dish : page) {
                last = dish.path("id").asText();
                out.put(UUID.fromString(last), new Stored(dish.path("contentHash").asText(null), dish.path("textHash").asText(null)));
            }
            if (page.size() < LIST_PAGE) return out;
        }
    }

    /** Adds or changes dishes; a field left out keeps its value. Returns how many Azure refused (they are sent again on the next run). */
    int write(List<ObjectNode> dishes) {
        dishes.forEach(dish -> dish.put("@search.action", "mergeOrUpload"));
        return send(dishes);
    }

    int remove(List<UUID> dishes) {
        return send(dishes.stream().map(id -> json.createObjectNode().put("@search.action", "delete").put("id", id.toString())).toList());
    }

    private int send(List<ObjectNode> actions) {
        int refused = 0;
        for (int from = 0; from < actions.size(); from += LIST_PAGE) {
            ObjectNode batch = json.createObjectNode();
            batch.putArray("value").addAll(actions.subList(from, Math.min(actions.size(), from + LIST_PAGE)));
            GatewayHttp.Reply reply = forFill.call("POST", path("/docs/search.index"), Map.of("api-key", adminKey), batch);
            // 207: some were refused; each has its own status.
            if (reply.status() != 200 && reply.status() != 207 || reply.body() == null) throw failed("write", reply);
            for (JsonNode one : reply.body().path("value")) {
                if (!one.path("status").asBoolean(false)) refused++;
            }
        }
        return refused;
    }

    private String path(String operation) {
        return "/indexes('" + name + "')" + operation + "?api-version=" + API_VERSION;
    }

    private static IllegalStateException failed(String what, GatewayHttp.Reply reply) {
        return new IllegalStateException("dish index " + what + " answered HTTP " + reply.status());
    }
}
