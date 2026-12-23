package in.craves.advanced.semanticsearch;

import in.craves.advanced.semanticsearch.DishIndexRepository.IndexedDish;
import in.craves.advanced.semanticsearch.DishIndexRepository.Stored;
import in.craves.advanced.semanticsearch.SemanticSearchDtos.PlannedSearch;
import in.craves.advanced.semanticsearch.SemanticSearchDtos.SearchPlan;
import java.math.BigDecimal;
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
import org.springframework.stereotype.Component;

/**
 * This replica's copy of the dish index, in memory. It says which dishes match best and nothing else: Catalog decides what is shown.
 * {@link DishIndexer} fills the table and refreshes the copy; without that setting the copy stays empty. Searches are never logged.
 * shortcut: every replica holds the whole menu (about 6 KB a dish) and every search looks at every dish; fine up to about 10,000 dishes.
 * Beyond that move to pgvector (the embeddings are real[], which it can cast) or a search service.
 */
@Component
class DishIndex {
    private static final int READ_BATCH = 500;
    private static final double METERS_PER_DEGREE = 111_195;
    private static final Logger log = LoggerFactory.getLogger(DishIndex.class);

    private record Entry(IndexedDish dish, DishRanking.Dish ranked) {
        Stored hashes() {
            return new Stored(dish.contentHash(), dish.textHash());
        }
    }

    private final DishIndexRepository rows;
    private final DishEmbeddings embeddings;
    private final int menuForMeaning;
    private volatile Map<UUID, Entry> copy = Map.of();
    private volatile float[] average;

    @Autowired
    DishIndex(DishIndexRepository rows, DishEmbeddings embeddings) {
        this(rows, embeddings, DishRanking.MENU_FOR_MEANING);
    }

    DishIndex(DishIndexRepository rows, DishEmbeddings embeddings, int menuForMeaning) {
        this.rows = rows;
        this.embeddings = embeddings;
        this.menuForMeaning = menuForMeaning;
    }

    /** Reads only what changed since the last time. When the database does not answer, searches go on with the copy they have. */
    void refresh() {
        try {
            Map<UUID, Stored> stored = rows.stored();
            Map<UUID, Entry> next = new HashMap<>(copy);
            next.keySet().retainAll(stored.keySet());
            List<UUID> changed = stored.keySet().stream().filter(id -> !next.containsKey(id) || !next.get(id).hashes().equals(stored.get(id))).toList();
            for (int from = 0; from < changed.size(); from += READ_BATCH) {
                for (IndexedDish dish : rows.read(changed.subList(from, Math.min(changed.size(), from + READ_BATCH)))) {
                    next.put(dish.id(), new Entry(dish, new DishRanking.Dish(dish.id(), Objects.toString(dish.itemName(), "").length(),
                            DishRanking.words(dish.itemName(), dish.category(), dish.description(), dish.kitchenName()), dish.embedding())));
                }
            }
            boolean same = changed.isEmpty() && next.size() == copy.size();
            copy = next;
            if (!same) average = DishRanking.average(next.values().stream().map(Entry::ranked).toList(), menuForMeaning);
        } catch (RuntimeException failed) {
            log.warn("Dish index could not be read; searches keep the copy they have: {}", failed.getClass().getSimpleName());
        }
    }

    /** The dishes that match best, best first. Empty when there are no words to match, nothing matches, or the index is empty or failing. */
    List<UUID> search(SearchPlan plan, BigDecimal latitude, BigDecimal longitude, int radiusMeters) {
        String words = words(plan);
        if (words.isEmpty()) return List.of();
        try {
            List<DishRanking.Dish> here = copy.values().stream()
                    .filter(entry -> fits(entry.dish(), plan) && metersTo(entry.dish(), latitude.doubleValue(), longitude.doubleValue()) <= radiusMeters)
                    .map(Entry::ranked).toList();
            return here.isEmpty() ? List.of() : DishRanking.best(here, words, embeddings.ofQuery(words), average);
        } catch (RuntimeException failed) {
            log.warn("Dish index search failed: {}", failed.getClass().getSimpleName());
            return List.of();
        }
    }

    /**
     * The person's words and the staff concepts' search terms together. Empty when only filters were meant, and for "no egg" or "without
     * onion": the index would answer with egg and onion dishes, while Catalog's own search only finds dishes that say all the words.
     */
    static String words(SearchPlan plan) {
        String words = plan.searches().stream().map(PlannedSearch::text).filter(Objects::nonNull).collect(Collectors.joining(" "));
        return Stream.of(words.split(" ")).anyMatch(SemanticSearchRules.NEGATIONS::contains) ? "" : words;
    }

    private static boolean fits(IndexedDish dish, SearchPlan plan) {
        return (plan.foodType() == null || plan.foodType().equals(dish.foodType()))
                && (plan.spiceLevel() == null || plan.spiceLevel().equals(dish.spiceLevel()))
                && (plan.category() == null || plan.category().equalsIgnoreCase(dish.category()))
                && (plan.maxPricePaise() == null || dish.pricePaise() != null && dish.pricePaise() <= plan.maxPricePaise());
    }

    /** Flat-map distance: a few metres off within a city, and Catalog checks the real one. */
    private static double metersTo(IndexedDish dish, double latitude, double longitude) {
        double east = (dish.longitude() - longitude) * Math.cos(Math.toRadians((dish.latitude() + latitude) / 2));
        return METERS_PER_DEGREE * Math.hypot(dish.latitude() - latitude, east);
    }
}
