package in.craves.advanced.semanticsearch;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import in.craves.advanced.platform.clients.MenuSearchGateway;
import in.craves.advanced.platform.clients.MenuSearchGateway.FoundDish;
import in.craves.advanced.platform.clients.MenuSearchGateway.SellableDish;
import in.craves.advanced.platform.data.Idempotency;
import in.craves.advanced.platform.module.ModuleRuntime;
import in.craves.advanced.platform.web.ApiProblem;
import in.craves.advanced.semanticsearch.DishIndex.Stored;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Makes the dish index equal to what Catalog has on sale, every CRAVES_ADV_SEARCH_INDEX_MINUTES (10 by default). Only differences are
 * sent and only changed text is embedded. Any failure stops the run with nothing half-known removed; the next run carries on.
 */
@Component
class DishIndexer {
    static final int BATCH = 100;
    static final String LOCK = "adv_semantic_search:dish-index";
    private static final Logger log = LoggerFactory.getLogger(DishIndexer.class);

    private final MenuSearchGateway catalog;
    private final DishIndex index;
    private final DishEmbeddings embeddings;
    private final ModuleRuntime runtime;
    private final ObjectMapper json;
    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;
    private final Duration interval;
    private long dueAt = System.nanoTime();

    DishIndexer(MenuSearchGateway catalog, DishIndex index, DishEmbeddings embeddings, ModuleRuntime runtime, ObjectMapper json, JdbcTemplate jdbc,
                PlatformTransactionManager transactions, @Value("${CRAVES_ADV_SEARCH_INDEX_MINUTES:10}") String minutes) {
        this.catalog = catalog;
        this.index = index;
        this.embeddings = embeddings;
        this.runtime = runtime;
        this.json = json;
        this.jdbc = jdbc;
        this.tx = new TransactionTemplate(transactions);
        // Read here, not by @Scheduled, so a wrong value cannot stop the whole service from starting.
        this.interval = Duration.ofMinutes(minutes.strip().matches("[1-9]\\d{0,3}") ? Long.parseLong(minutes.strip()) : 10);
    }

    @Scheduled(fixedDelayString = "PT1M", initialDelayString = "PT1M")
    void tick() {
        if (!index.fillable() || System.nanoTime() - dueAt < 0
                || runtime.statuses().get(SemanticSearchModule.ID).state() != ModuleRuntime.State.READY) return;
        dueAt = System.nanoTime() + interval.toNanos();
        run();
    }

    /**
     * One replica at a time.
     * shortcut: the lock keeps one database connection for the whole run, and every replica compares on its own timer; keep the last run's
     * time in a table if the pool or Catalog feels it.
     */
    void run() {
        try {
            tx.executeWithoutResult(status -> {
                if (Boolean.TRUE.equals(jdbc.queryForObject("SELECT pg_try_advisory_xact_lock(hashtextextended(?, 0))", Boolean.class, LOCK))) fill();
            });
        } catch (RuntimeException failed) {
            log.warn("Dish index fill stopped; next try in {} minutes: {} {}", interval.toMinutes(), failed instanceof ApiProblem problem ? problem.code() : "",
                    failed.getMessage());
        }
    }

    /** shortcut: the whole menu is in memory for a moment; fine for tens of thousands of dishes, compare page by page beyond that. */
    void fill() {
        index.createOrUpdate();
        Map<UUID, FoundDish> onSale = new LinkedHashMap<>();
        Map<UUID, ObjectNode> documents = new LinkedHashMap<>();
        for (List<SellableDish> page = catalog.sellableDishes(null); !page.isEmpty(); page = catalog.sellableDishes(page.getLast().dish().menuItemId())) {
            int before = documents.size();
            for (SellableDish one : page) {
                onSale.put(one.dish().menuItemId(), one.dish());
                documents.put(one.dish().menuItemId(), document(one));
            }
            if (documents.size() == before) throw new IllegalStateException("Catalog's dish feed repeats itself");
        }
        Map<UUID, Stored> stored = index.stored();

        // Gone dishes first: the Free tier refuses new ones when it is full.
        List<UUID> gone = stored.keySet().stream().filter(id -> !documents.containsKey(id)).toList();
        int refused = index.remove(gone);

        List<UUID> changed = documents.keySet().stream().filter(id -> !contentHash(documents.get(id)).equals(hashes(stored, id).contentHash())
                || embeddings.configured() && !textHash(onSale.get(id)).equals(hashes(stored, id).textHash())).toList();
        int sent = 0;
        boolean embed = embeddings.configured();
        for (int from = 0; from < changed.size(); from += BATCH) {
            List<UUID> batch = changed.subList(from, Math.min(changed.size(), from + BATCH));
            Map<UUID, JsonNode> vectors = new LinkedHashMap<>();
            List<UUID> reworded = batch.stream().filter(id -> !textHash(onSale.get(id)).equals(hashes(stored, id).textHash())).toList();
            if (embed && !reworded.isEmpty()) {
                List<JsonNode> made = embeddings.ofDishes(reworded.stream().map(id -> text(onSale.get(id))).toList());
                for (int i = 0; i < made.size(); i++) vectors.put(reworded.get(i), made.get(i));
                embed = !made.isEmpty(); // not answering: send the rest without vectors, the next run adds them
            }
            List<ObjectNode> writes = new ArrayList<>();
            for (UUID id : batch) {
                String contentHash = contentHash(documents.get(id));
                if (!vectors.containsKey(id) && contentHash.equals(hashes(stored, id).contentHash())) continue;
                ObjectNode write = documents.get(id).deepCopy().put("contentHash", contentHash);
                if (vectors.containsKey(id)) write.put("textHash", textHash(onSale.get(id))).set("vector", vectors.get(id));
                writes.add(write);
            }
            refused += index.write(writes);
            sent += writes.size();
        }
        log.info("Dish index: {} dishes on sale, {} sent, {} removed", documents.size(), sent, gone.size());
        if (refused > 0) log.warn("Dish index refused {} changes; it may be full. They are sent again on the next run", refused);
    }

    private static Stored hashes(Map<UUID, Stored> stored, UUID id) {
        return stored.getOrDefault(id, new Stored(null, null));
    }

    private ObjectNode document(SellableDish one) {
        FoundDish dish = one.dish();
        ObjectNode document = json.createObjectNode().put("id", dish.menuItemId().toString()).put("kitchenId", Objects.toString(dish.kitchenId(), null))
                .put("kitchenName", dish.kitchenName()).put("itemName", dish.itemName()).put("description", dish.description())
                .put("category", dish.category()).put("foodType", dish.foodType()).put("spiceLevel", dish.spiceLevel())
                .put("pricePaise", dish.pricePaise());
        document.putObject("location").put("type", "Point").putArray("coordinates").add(one.longitude()).add(one.latitude());
        return document;
    }

    private static String contentHash(ObjectNode document) {
        return Idempotency.sha256(document.toString());
    }

    /** What the vector is made from. The first 2,000 characters: far below the model's limit, and a dish is named in its first words. */
    private static String text(FoundDish dish) {
        String text = Stream.of(dish.itemName(), dish.category(), dish.description()).filter(Objects::nonNull).collect(Collectors.joining(". "));
        return text.length() > 2000 ? text.substring(0, 2000) : text;
    }

    private String textHash(FoundDish dish) {
        return Idempotency.sha256(embeddings.model() + "\n" + text(dish));
    }
}
