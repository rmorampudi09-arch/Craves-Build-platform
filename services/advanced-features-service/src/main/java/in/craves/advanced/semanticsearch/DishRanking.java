package in.craves.advanced.semanticsearch;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

/** Which dishes fit a search best: by the words they have and, with embeddings, by what they mean. */
final class DishRanking {
    /**
     * When no dish has the words, a dish is found by meaning if it is this much closer to them than the average dish of the whole menu.
     * One fixed similarity does not work: measured on 23 Dec 2026 with 38 searches on 20 dishes, right dishes had 0.22 to 0.61 and wrong
     * ones up to 0.46, depending on the search. With this rule about 4 of 5 dishes shown were right.
     */
    static final double ABOVE_AVERAGE = 0.08;
    static final double MIN_SIMILARITY = 0.2;
    /**
     * With fewer dishes than this there is no average dish to compare with, so only words find dishes. On the live menu of 5 dishes "fish" and
     * "zzzz" both found Chicken alfam; 20 is the menu that the rule was measured on.
     */
    static final int MENU_FOR_MEANING = 20;
    /** Meaning alone finds at most this many dishes. */
    static final int MAX_BY_MEANING = 10;
    static final int NAME = 4, CATEGORY = 2, OTHER = 1;
    /** English words that say nothing about a dish; "s" is what is left of "chef's". */
    private static final Set<String> IGNORED = Set.of("a", "an", "are", "as", "at", "be", "but", "by", "for", "if", "in", "into", "is", "it", "my", "of",
            "on", "s", "such", "that", "the", "their", "then", "there", "these", "they", "this", "to", "was", "will", "with");

    /** words: each word of the dish and the most important place it stands in. embedding has length 1, or is null. */
    record Dish(UUID id, int nameLength, Map<String, Integer> words, float[] embedding) { }

    private record Hit(Dish dish, double score) { }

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
     * also at most 1, is added. A dish needs only one of the words. Meaning alone counts only when no dish here has any of them
     * and there is an average dish.
     */
    static List<UUID> best(List<Dish> dishes, String search, float[] meaning, float[] average) {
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
        double enough = Math.max(MIN_SIMILARITY, similarity(meaning, average) + ABOVE_AVERAGE);
        List<Hit> hits = new ArrayList<>();
        for (int i = 0; i < points.length; i++) {
            double similarity = similarity(meaning, dishes.get(i).embedding());
            if (points[i] > 0) hits.add(new Hit(dishes.get(i), points[i] / most + similarity));
            else if (most == 0 && average != null && similarity >= enough) hits.add(new Hit(dishes.get(i), similarity));
        }
        return hits.stream()
                .sorted(Comparator.comparingDouble(Hit::score).reversed().thenComparingInt(hit -> hit.dish().nameLength()).thenComparing(hit -> hit.dish().id()))
                .limit(most > 0 ? SemanticSearchRules.MAX_RESULTS : MAX_BY_MEANING).map(hit -> hit.dish().id()).toList();
    }

    /** The middle of the menu: how close a search is to it is how close it is to dishes on average. Null when fewer dishes than atLeast have an embedding. */
    static float[] average(List<Dish> dishes, int atLeast) {
        List<float[]> all = dishes.stream().map(Dish::embedding).filter(Objects::nonNull).toList();
        if (all.isEmpty() || all.size() < atLeast) return null;
        float[] out = new float[all.getFirst().length];
        for (float[] one : all) for (int i = 0; i < out.length; i++) out[i] += one[i] / all.size();
        return out;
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

    /** Cosine, because both have length 1; with the average dish, the average of the cosines. */
    private static double similarity(float[] a, float[] b) {
        if (a == null || b == null || a.length != b.length) return 0;
        double sum = 0;
        for (int i = 0; i < a.length; i++) sum += a[i] * b[i];
        return sum;
    }
}
