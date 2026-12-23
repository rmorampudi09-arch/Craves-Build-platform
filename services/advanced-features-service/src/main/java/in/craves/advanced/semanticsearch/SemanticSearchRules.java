package in.craves.advanced.semanticsearch;

import in.craves.advanced.platform.clients.MenuSearchGateway.FoundDish;
import in.craves.advanced.platform.web.ApiProblem;
import in.craves.advanced.semanticsearch.SemanticSearchDtos.PlannedSearch;
import in.craves.advanced.semanticsearch.SemanticSearchDtos.SearchConceptView;
import in.craves.advanced.semanticsearch.SemanticSearchDtos.SearchPlan;
import in.craves.advanced.semanticsearch.SemanticSearchDtos.SemanticDish;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class SemanticSearchRules {
    static final int MAX_QUERY = 120;
    static final int MAX_PHRASE_WORDS = 4;
    /** Each public request fans out into at most this many Catalog calls. */
    static final int MAX_SEARCHES = 3;
    static final int MAX_RESULTS = 50;

    /** Words that mean a filter without any staff concept. A staff concept with the same phrase replaces the rule. */
    private static final Map<String, SearchConceptView> EVERYDAY = new LinkedHashMap<>();
    /** "no egg", "without egg", "not veg": the word after one of these is not that filter, so it stays as typed. */
    static final Set<String> NEGATIONS = Set.of("no", "not", "non", "without");
    /** Say nothing about the dish once a filter was understood: "veg food under 200" means any veg dish up to 200. */
    private static final Set<String> FILLERS = Set.of("food", "foods", "dish", "dishes", "item", "items", "something", "anything", "some", "show",
            "me", "i", "want", "please", "and", "or");
    /** "under 200", "below rs 1 000" (normalized "1,000"), "less than 150 rupees"; not "under 30 minutes" or "under 500 calories". */
    private static final Pattern MAX_PRICE = Pattern.compile("(?<![^ ])(?:under|below|within|upto|up to|less than|max|maximum)(?: (?:rs|inr|rupees))? "
            + "((?>[1-9]\\d? \\d{3}|[1-9]\\d{0,4}))(?: ?(?:rs|inr|rupees?))?(?![^ ])"
            + "(?! (?:k?cals?|calories?|min(?:ute)?s?|h(?:ou)?rs?|k?ms?|k?gs?|gms?|grams?|people|persons?)(?![^ ]))");

    static {
        everyday("VEG", null, "veg", "vegetarian", "veggie", "pure veg", "pure vegetarian");
        everyday("NON_VEG", null, "non veg", "nonveg", "non vegetarian");
        everyday("EGG", null, "egg", "eggs");
        everyday(null, "MILD", "mild", "less spicy", "less spice", "not spicy", "not too spicy", "non spicy");
        everyday(null, "MEDIUM", "medium spicy", "medium spice");
        everyday(null, "SPICY", "spicy", "very spicy", "extra spicy");
    }

    private SemanticSearchRules() { }

    private static void everyday(String foodType, String spiceLevel, String... phrases) {
        for (String phrase : phrases) EVERYDAY.put(phrase, new SearchConceptView(null, phrase, List.of(), foodType, spiceLevel, null, true, 0, null));
    }

    /** NFKC, lower case, letters/digits (any script) kept, everything else a single space. */
    static String normalize(String text) {
        if (text == null) return "";
        String folded = Normalizer.normalize(text, Normalizer.Form.NFKC).toLowerCase(Locale.ROOT);
        StringBuilder out = new StringBuilder();
        folded.codePoints().forEach(c -> out.appendCodePoint(Character.isLetterOrDigit(c) || Character.getType(c) == Character.NON_SPACING_MARK
                || Character.getType(c) == Character.COMBINING_SPACING_MARK ? c : ' '));
        return out.toString().trim().replaceAll(" +", " ");
    }

    static String checkedQuery(String query) {
        if (query == null || query.codePointCount(0, query.length()) > MAX_QUERY) {
            throw ApiProblem.badRequest("INVALID_QUERY", "q must be 1 to " + MAX_QUERY + " characters");
        }
        String normalized = normalize(query);
        if (normalized.isEmpty()) throw ApiProblem.badRequest("INVALID_QUERY", "q must contain letters or digits");
        return normalized;
    }

    /** Longest phrase first at each word; unmatched words stay as the person's own search, which always runs first. */
    static SearchPlan plan(String query, String normalized, List<SearchConceptView> concepts) {
        Map<String, SearchConceptView> byPhrase = new LinkedHashMap<>(EVERYDAY);
        concepts.stream().filter(SearchConceptView::active).forEach(c -> byPhrase.put(c.phrase(), c));
        List<String> phrases = new ArrayList<>();
        Long maxPricePaise = null;
        String unpriced = normalized;
        Matcher price = MAX_PRICE.matcher(normalized);
        if (price.find()) {
            maxPricePaise = Long.parseLong(price.group(1).replace(" ", "")) * 100;
            phrases.add(price.group());
            unpriced = (normalized.substring(0, price.start()) + normalized.substring(price.end())).strip().replace("  ", " ");
        }
        String[] words = unpriced.isEmpty() ? new String[0] : unpriced.split(" ");
        List<String> residual = new ArrayList<>();
        List<SearchConceptView> matched = new ArrayList<>();
        for (int i = 0; i < words.length; ) {
            int taken = 0;
            for (int n = Math.min(MAX_PHRASE_WORDS, words.length - i); n >= 1 && taken == 0; n--) {
                SearchConceptView concept = byPhrase.get(String.join(" ", Arrays.copyOfRange(words, i, i + n)));
                if (concept != null && !(concept == EVERYDAY.get(concept.phrase()) && i > 0 && NEGATIONS.contains(words[i - 1]))) {
                    matched.add(concept);
                    taken = n;
                }
            }
            if (taken == 0) {
                residual.add(words[i]);
                taken = 1;
            }
            i += taken;
        }
        phrases.addAll(0, matched.stream().map(SearchConceptView::phrase).toList());
        if (maxPricePaise != null || matched.stream().anyMatch(c -> c.foodType() != null || c.spiceLevel() != null || c.category() != null)) {
            residual.removeIf(FILLERS::contains);
        }
        Set<String> texts = new LinkedHashSet<>();
        List<PlannedSearch> searches = new ArrayList<>();
        if (!residual.isEmpty()) {
            String own = String.join(" ", residual);
            texts.add(own);
            searches.add(new PlannedSearch(own, true));
        }
        for (SearchConceptView concept : matched) {
            for (String term : concept.searchTerms()) {
                if (searches.size() < MAX_SEARCHES && texts.add(term)) searches.add(new PlannedSearch(term, false));
            }
        }
        String foodType = agreed(matched.stream().map(SearchConceptView::foodType).toList());
        String spiceLevel = agreed(matched.stream().map(SearchConceptView::spiceLevel).toList());
        String category = agreed(matched.stream().map(SearchConceptView::category).toList());
        if (searches.isEmpty()) searches.add(new PlannedSearch(null, false)); // only filters were meant ("veg", "spicy")
        return new SearchPlan(query, normalized, List.copyOf(phrases), List.copyOf(searches), foodType, spiceLevel, category, maxPricePaise);
    }

    /** One value when every concept that sets it agrees; none when they disagree ("veg" and "chicken" together). */
    private static String agreed(List<String> values) {
        Set<String> set = new LinkedHashSet<>();
        values.stream().filter(Objects::nonNull).forEach(set::add);
        return set.size() == 1 ? set.iterator().next() : null;
    }

    /** Merges per-search results: higher score first, then the earliest Catalog position (nearest first) across the searches. */
    static List<SemanticDish> merge(List<PlannedSearch> searches, List<List<FoundDish>> results) {
        record Hit(FoundDish dish, int score, int firstPosition, List<String> matchedBy) { }
        Map<UUID, Hit> hits = new LinkedHashMap<>();
        for (int s = 0; s < results.size(); s++) {
            PlannedSearch search = searches.get(s);
            String label = search.text() == null ? "filters" : search.text();
            List<FoundDish> found = results.get(s);
            for (int position = 0; position < found.size(); position++) {
                FoundDish dish = found.get(position);
                int points = search.ownWords() ? 2 : 1;
                int at = position;
                hits.merge(dish.menuItemId(), new Hit(dish, points, at, List.of(label)), (a, b) -> a.matchedBy().contains(label) ? a
                        : new Hit(a.dish(), a.score() + b.score(), Math.min(a.firstPosition(), b.firstPosition()), concat(a.matchedBy(), label)));
            }
        }
        return hits.values().stream().sorted(Comparator.comparingInt(Hit::score).reversed().thenComparingInt(Hit::firstPosition))
                .limit(MAX_RESULTS).map(h -> view(h.dish(), h.score(), h.matchedBy())).toList();
    }

    /** The index's order, but only the dishes Catalog sells here now, and as Catalog describes them. */
    static List<SemanticDish> ranked(List<UUID> bestFirst, String words, List<FoundDish> sold) {
        Map<UUID, FoundDish> byId = new LinkedHashMap<>();
        sold.forEach(dish -> byId.put(dish.menuItemId(), dish));
        List<SemanticDish> out = new ArrayList<>();
        for (int i = 0; i < bestFirst.size(); i++) {
            FoundDish dish = byId.get(bestFirst.get(i));
            if (dish != null) out.add(view(dish, bestFirst.size() - i, List.of(words)));
        }
        return List.copyOf(out);
    }

    private static SemanticDish view(FoundDish d, int score, List<String> matchedBy) {
        return new SemanticDish(d.menuItemId(), d.kitchenId(), d.kitchenName(), d.itemName(), d.description(), d.category(), d.foodType(),
                d.spiceLevel(), d.pricePaise(), d.distanceMeters(), d.imageUrl(), score, matchedBy);
    }

    private static List<String> concat(List<String> list, String item) {
        List<String> out = new ArrayList<>(list);
        out.add(item);
        return List.copyOf(out);
    }
}
