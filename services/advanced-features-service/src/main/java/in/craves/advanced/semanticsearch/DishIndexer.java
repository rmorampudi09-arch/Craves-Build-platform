package in.craves.advanced.semanticsearch;

import com.fasterxml.jackson.databind.ObjectMapper;
import in.craves.advanced.platform.clients.MenuSearchGateway;
import in.craves.advanced.platform.clients.MenuSearchGateway.FoundDish;
import in.craves.advanced.platform.clients.MenuSearchGateway.SellableDish;
import in.craves.advanced.platform.data.Idempotency;
import in.craves.advanced.platform.module.ModuleRuntime;
import in.craves.advanced.platform.web.ApiProblem;
import in.craves.advanced.semanticsearch.DishIndexRepository.IndexedDish;
import in.craves.advanced.semanticsearch.DishIndexRepository.Stored;
import java.time.Duration;
import java.util.Arrays;
import java.util.HashMap;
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
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.DefaultTransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Makes the dish index equal to what Catalog has on sale, every 10 minutes, once CRAVES_ADV_CATALOG_INTERNAL_ORIGIN is set. Only changed
 * dishes are written and only changed text is embedded. An unfinished read of the menu changes nothing; the next run carries on.
 */
@Component
class DishIndexer {
    static final int BATCH = 100;
    static final String LOCK = "adv_semantic_search:dish-index";
    static final Duration INTERVAL = Duration.ofMinutes(10);
    private static final Logger log = LoggerFactory.getLogger(DishIndexer.class);

    private final MenuSearchGateway catalog;
    private final DishIndexRepository rows;
    private final DishIndex index;
    private final DishEmbeddings embeddings;
    private final ModuleRuntime runtime;
    private final ObjectMapper json;
    private final JdbcTemplate jdbc;
    private final TransactionTemplate whileLocked;
    private final TransactionTemplate eachBatch;
    private final boolean on;
    private long dueAt = System.nanoTime();

    DishIndexer(MenuSearchGateway catalog, DishIndexRepository rows, DishIndex index, DishEmbeddings embeddings, ModuleRuntime runtime, ObjectMapper json,
                JdbcTemplate jdbc, PlatformTransactionManager transactions, @Value("${CRAVES_ADV_CATALOG_INTERNAL_ORIGIN:}") String catalogOrigin) {
        this.catalog = catalog;
        this.rows = rows;
        this.index = index;
        this.embeddings = embeddings;
        this.runtime = runtime;
        this.json = json;
        this.jdbc = jdbc;
        this.whileLocked = new TransactionTemplate(transactions);
        // Each batch is saved at once: a run that is stopped half way does not pay for the same embeddings again.
        this.eachBatch = new TransactionTemplate(transactions, new DefaultTransactionDefinition(TransactionDefinition.PROPAGATION_REQUIRES_NEW));
        this.on = !catalogOrigin.isBlank();
    }

    /** Often, because this is also how a replica sees what another one wrote. */
    @Scheduled(fixedDelayString = "PT30S", initialDelayString = "PT10S")
    void tick() {
        if (!on || runtime.statuses().get(SemanticSearchModule.ID).state() != ModuleRuntime.State.READY) return;
        index.refresh();
        if (System.nanoTime() - dueAt < 0) return;
        dueAt = System.nanoTime() + INTERVAL.toNanos();
        run();
        index.refresh();
    }

    /**
     * One replica at a time.
     * shortcut: the lock keeps one database connection for the whole run, and every replica compares on its own timer; keep the last run's
     * time in a table if the pool or Catalog feels it.
     */
    void run() {
        try {
            whileLocked.executeWithoutResult(status -> {
                if (Boolean.TRUE.equals(jdbc.queryForObject("SELECT pg_try_advisory_xact_lock(hashtextextended(?, 0))", Boolean.class, LOCK))) fill();
            });
        } catch (ApiProblem | IllegalStateException failed) {
            log.warn("Dish index fill stopped; next try in {} minutes: {}", INTERVAL.toMinutes(), failed.getMessage());
        } catch (RuntimeException failed) {
            // The name only: a database message can hold a whole dish, with its kitchen's place.
            log.warn("Dish index fill stopped; next try in {} minutes: {}", INTERVAL.toMinutes(), failed.getClass().getSimpleName());
        }
    }

    private void fill() {
        Map<UUID, IndexedDish> onSale = new LinkedHashMap<>();
        for (List<SellableDish> page = catalog.sellableDishes(null); !page.isEmpty(); page = catalog.sellableDishes(page.getLast().dish().menuItemId())) {
            int before = onSale.size();
            page.forEach(one -> onSale.put(one.dish().menuItemId(), indexed(one)));
            if (onSale.size() == before) throw new IllegalStateException("Catalog's dish feed repeats itself");
        }
        Map<UUID, Stored> stored = rows.stored();
        List<UUID> gone = stored.keySet().stream().filter(id -> !onSale.containsKey(id)).toList();
        if (!gone.isEmpty()) eachBatch.executeWithoutResult(status -> rows.remove(gone));

        boolean embed = embeddings.configured();
        int written = 0;
        List<IndexedDish> changed = onSale.values().stream()
                .filter(dish -> newContent(dish, stored) || embeddings.configured() && newText(dish, stored)).toList();
        for (int from = 0; from < changed.size(); from += BATCH) {
            List<IndexedDish> batch = changed.subList(from, Math.min(changed.size(), from + BATCH));
            List<IndexedDish> reworded = batch.stream().filter(dish -> newText(dish, stored)).toList();
            Map<UUID, float[]> made = new HashMap<>();
            if (embed && !reworded.isEmpty()) {
                List<float[]> vectors = embeddings.ofDishes(reworded.stream().map(d -> text(d.itemName(), d.category(), d.description())).toList());
                for (int i = 0; i < vectors.size(); i++) made.put(reworded.get(i).id(), vectors.get(i));
                embed = !vectors.isEmpty(); // not answering: save the rest without, the next run adds them
            }
            List<IndexedDish> writes = batch.stream().filter(dish -> newContent(dish, stored) || made.containsKey(dish.id())).toList();
            if (!writes.isEmpty()) eachBatch.executeWithoutResult(status -> rows.write(writes, made));
            written += writes.size();
        }
        log.info("Dish index: {} dishes on sale, {} written, {} removed", onSale.size(), written, gone.size());
    }

    private static boolean newContent(IndexedDish dish, Map<UUID, Stored> stored) {
        return !stored.containsKey(dish.id()) || !dish.contentHash().equals(stored.get(dish.id()).contentHash());
    }

    private static boolean newText(IndexedDish dish, Map<UUID, Stored> stored) {
        return !stored.containsKey(dish.id()) || !dish.textHash().equals(stored.get(dish.id()).textHash());
    }

    private IndexedDish indexed(SellableDish one) {
        FoundDish d = one.dish();
        double latitude = one.latitude().doubleValue(), longitude = one.longitude().doubleValue();
        String content = json.valueToTree(Arrays.asList(d.kitchenName(), d.itemName(), d.description(), d.category(), d.foodType(), d.spiceLevel(),
                d.pricePaise(), latitude, longitude)).toString();
        return new IndexedDish(d.menuItemId(), d.kitchenName(), d.itemName(), d.description(), d.category(), d.foodType(), d.spiceLevel(), d.pricePaise(),
                latitude, longitude, Idempotency.sha256(content),
                Idempotency.sha256(embeddings.model() + "\n" + text(d.itemName(), d.category(), d.description())), null);
    }

    /** What the embedding is made from. The first 2,000 characters: far below the model's limit, and a dish is named in its first words. */
    private static String text(String itemName, String category, String description) {
        String text = Stream.of(itemName, category, description).filter(Objects::nonNull).collect(Collectors.joining(". "));
        return text.length() > 2000 ? text.substring(0, 2000) : text;
    }
}
