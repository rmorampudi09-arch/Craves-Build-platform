package in.craves.advanced.semanticsearch;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/** Which dishes fit a search best: by the words they have and, with embeddings, by what they mean. */
final class DishRanking {
    /**
     * A dish with none of the words is shown only from this cosine similarity on, so nonsense finds nothing. People who use
     * text-embedding-3-small report about 0.2 for unrelated and about 0.4 for fitting texts; not yet measured on our own menu.
     */
    static final double MIN_SIMILARITY = 0.35;
    /** Meaning alone adds at most this many dishes. */
    static final int MAX_BY_MEANING = 10;
    static final int NAME = 4, CATEGORY = 2, OTHER = 1;
    /** English words that say nothing about a dish; "s" is what is left of "chef's". */
    private static final Set<String> IGNORED = Set.of("a", "an", "are", "as", "at", "be", "but", "by", "for", "if", "in", "into", "is", "it", "my", "of",
            "on", "s", "such", "that", "the", "their", "then", "there", "these", "they", "this", "to", "was", "will", "with");

    /** words: each word of the dish and the most important place it stands in. embedding has length 1, or is null. */
    record Dish(UUID id, int nameLength, Map<String, Integer> words, float[] embedding) { }

    private record Hit(Dish dish, boolean byWords, double score) { }

    private DishRanking() { }

    static Map<String, Integer> words(String itemName, String category, String description, String kitchenName) {
        Map<String, Integer> out = new HashMap<>();
        put(out, itemName, NAME);
        put(out, category, CATEGORY);
        put(out, description, OTHER);
        put(out, kitchenName, OTHER);
        return out;
    }

    private static void put(Map<String, Integer> words, String text, int place) {
        for (String word : SemanticSearchRules.normalize(text).split(" ")) words.merge(stem(word), place, Math::max);
    }

    /**
     * Best first. Words give 0 to 1 (1 = every word is in the dish's name; a rare word counts more than a common one) and the similarity,
     * also at most 1, is added. A dish needs only one of the words.
     */
    static List<UUID> best(List<Dish> dishes, String search, float[] meaning) {
        double[] points = new double[dishes.size()];
        double most = 0;
        for (String word : Arrays.stream(search.split(" ")).filter(w -> !IGNORED.contains(w) && !SemanticSearchRules.FILLERS.contains(w))
                .map(DishRanking::stem).distinct().toList()) {
            double[] found = dishes.stream().mapToDouble(dish -> dish.words().getOrDefault(word, 0)).toArray();
            // Only a word that no dish has can be a spelling mistake, so "milk" never finds "mild".
            if (Arrays.stream(found).noneMatch(place -> place > 0)) found = dishes.stream().mapToDouble(dish -> misspelt(word, dish)).toArray();
            long having = Arrays.stream(found).filter(place -> place > 0).count();
            if (having == 0) continue;
            double rarity = Math.log(1 + (double) dishes.size() / having);
            most += rarity;
            for (int i = 0; i < points.length; i++) points[i] += rarity * found[i] / NAME;
        }
        List<Hit> hits = new ArrayList<>();
        for (int i = 0; i < points.length; i++) {
            double similarity = similarity(meaning, dishes.get(i).embedding());
            if (points[i] > 0) hits.add(new Hit(dishes.get(i), true, points[i] / most + similarity));
            else if (similarity >= MIN_SIMILARITY) hits.add(new Hit(dishes.get(i), false, similarity));
        }
        hits.sort(Comparator.comparingDouble(Hit::score).reversed().thenComparingInt(hit -> hit.dish().nameLength()).thenComparing(hit -> hit.dish().id()));
        List<UUID> out = new ArrayList<>();
        int byMeaning = 0;
        for (Hit hit : hits) {
            if (out.size() < SemanticSearchRules.MAX_RESULTS && (hit.byWords() || ++byMeaning <= MAX_BY_MEANING)) out.add(hit.dish().id());
        }
        return List.copyOf(out);
    }

    /** Names and categories only: long descriptions have a near word for almost anything. Counts half. */
    private static double misspelt(String word, Dish dish) {
        double best = 0;
        for (Map.Entry<String, Integer> one : dish.words().entrySet()) {
            if (one.getValue() >= CATEGORY && one.getValue() / 2.0 > best && near(word, one.getKey())) best = one.getValue() / 2.0;
        }
        return best;
    }

    /** One letter added, missing or changed, or two neighbours swapped, but never the first letter: "panner", "biriyani", "daal". */
    static boolean near(String typed, String word) {
        if (Math.max(typed.length(), word.length()) < 4) return false;
        int start = 0, a = typed.length(), b = word.length();
        while (start < Math.min(a, b) && typed.charAt(start) == word.charAt(start)) start++;
        while (a > start && b > start && typed.charAt(a - 1) == word.charAt(b - 1)) {
            a--;
            b--;
        }
        if (start == 0) return false;
        return a - start <= 1 && b - start <= 1 || a - start == 2 && b - start == 2
                && typed.charAt(start) == word.charAt(start + 1) && typed.charAt(start + 1) == word.charAt(start);
    }

    /** "dosas" is "dosa", "curries" is "curry". Both sides of every comparison go through it, so an odd result does no harm. */
    static String stem(String word) {
        String one = word.length() > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.substring(0, word.length() - 1) : word;
        if (one.length() > 3 && one.endsWith("ie")) return one.substring(0, one.length() - 2) + "y";
        return one.length() > 3 && one.matches(".*(ch|sh|x|o)e") ? one.substring(0, one.length() - 1) : one;
    }

    /** Cosine, because both have length 1. */
    private static double similarity(float[] a, float[] b) {
        if (a == null || b == null || a.length != b.length) return 0;
        double sum = 0;
        for (int i = 0; i < a.length; i++) sum += a[i] * b[i];
        return sum;
    }
}
