package in.craves.advanced.semanticsearch;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import in.craves.advanced.platform.clients.MenuSearchGateway.FoundDish;
import in.craves.advanced.platform.web.ApiProblem;
import in.craves.advanced.semanticsearch.SemanticSearchDtos.PlannedSearch;
import in.craves.advanced.semanticsearch.SemanticSearchDtos.SearchConceptView;
import in.craves.advanced.semanticsearch.SemanticSearchDtos.SearchPlan;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class SemanticSearchRulesTest {
    static SearchConceptView concept(String phrase, List<String> terms, String foodType, String spice, boolean active) {
        return new SearchConceptView(UUID.randomUUID(), phrase, terms, foodType, spice, null, active, 1, null);
    }

    static FoundDish dish(UUID id, String name) {
        return new FoundDish(id, UUID.randomUUID(), "K", name, null, null, null, null, 10000L, 100, null);
    }

    @Test
    void normalizesAnyScriptAndRefusesEmptyOrLongQueries() {
        assertThat(SemanticSearchRules.normalize("  Comfort-FOOD!!  ")).isEqualTo("comfort food");
        assertThat(SemanticSearchRules.normalize("पनीर   टिक्का")).isEqualTo("पनीर टिक्का");
        assertThat(SemanticSearchRules.normalize("ｄａｌ\u0000")).isEqualTo("dal");
        assertThatThrownBy(() -> SemanticSearchRules.checkedQuery("?!")).isInstanceOf(ApiProblem.class);
        assertThatThrownBy(() -> SemanticSearchRules.checkedQuery("x".repeat(121))).isInstanceOf(ApiProblem.class);
    }

    @Test
    void longestPhraseWinsAndLeftoverWordsAreTheirOwnSearch() {
        List<SearchConceptView> concepts = List.of(concept("comfort food", List.of("khichdi", "dal"), null, null, true),
                concept("comfort", List.of("soup"), null, null, true), concept("spicy", List.of(), null, "SPICY", true),
                concept("old", List.of("ignored"), null, null, false));
        SearchPlan plan = SemanticSearchRules.plan("Spicy comfort food tonight old", "spicy comfort food tonight old", concepts);
        assertThat(plan.matchedPhrases()).containsExactly("spicy", "comfort food");
        assertThat(plan.searches()).containsExactly(new PlannedSearch("tonight old", true), new PlannedSearch("khichdi", false),
                new PlannedSearch("dal", false));
        assertThat(plan.spiceLevel()).isEqualTo("SPICY");
    }

    @Test
    void filtersOnlyAndDisagreeingFiltersAreDropped() {
        SearchPlan vegOnly = SemanticSearchRules.plan("veg", "veg", List.of(concept("veg", List.of(), "VEG", null, true)));
        assertThat(vegOnly.searches()).containsExactly(new PlannedSearch(null, false));
        assertThat(vegOnly.foodType()).isEqualTo("VEG");
        SearchPlan clash = SemanticSearchRules.plan("veg chicken", "veg chicken",
                List.of(concept("veg", List.of(), "VEG", null, true), concept("chicken", List.of("chicken"), "NON_VEG", null, true)));
        assertThat(clash.foodType()).isNull();
        assertThat(clash.searches()).containsExactly(new PlannedSearch("chicken", false));
    }

    static SearchPlan everyday(String query) {
        return SemanticSearchRules.plan(query, SemanticSearchRules.normalize(query), List.of());
    }

    @Test
    void everydayWordsAreFiltersWithoutAnyConcept() {
        SearchPlan plan = everyday("Spicy non-veg biryani under ₹1,000");
        assertThat(plan.foodType()).isEqualTo("NON_VEG");
        assertThat(plan.spiceLevel()).isEqualTo("SPICY");
        assertThat(plan.maxPricePaise()).isEqualTo(100_000L);
        assertThat(plan.searches()).containsExactly(new PlannedSearch("biryani", true));
        assertThat(plan.matchedPhrases()).containsExactly("spicy", "non veg", "under 1 000");
        assertThat(everyday("pure veg thali").foodType()).isEqualTo("VEG");
        assertThat(everyday("vegetarian").foodType()).isEqualTo("VEG");
        assertThat(everyday("egg curry").foodType()).isEqualTo("EGG");
        assertThat(everyday("mild dal").spiceLevel()).isEqualTo("MILD");
        assertThat(everyday("not too spicy dal").spiceLevel()).isEqualTo("MILD");
        assertThat(everyday("something veg").searches()).containsExactly(new PlannedSearch(null, false));
        assertThat(everyday("veg or egg").foodType()).isNull();
        // Other words are the person's own search, exactly as before.
        assertThat(everyday("some food").searches()).containsExactly(new PlannedSearch("some food", true));
        for (String other : List.of("vegetable pulao", "veggies", "eggless cake", "eggplant curry", "no egg cake", "biryani without egg", "not veg")) {
            assertThat(everyday(other).foodType()).as(other).isNull();
            assertThat(everyday(other).searches()).as(other).containsExactly(new PlannedSearch(other, true));
        }
    }

    @Test
    void staffConceptsReplaceTheEverydayRuleForTheSamePhrase() {
        SearchPlan plan = SemanticSearchRules.plan("spicy", "spicy", List.of(concept("spicy", List.of("andhra"), null, "SPICY", true)));
        assertThat(plan.searches()).containsExactly(new PlannedSearch("andhra", false));
        assertThat(plan.spiceLevel()).isEqualTo("SPICY");
    }

    @Test
    void readsAPriceLimitButNotOtherLimits() {
        for (String query : List.of("dal under 200", "dal below Rs. 200", "dal less than 200 rupees", "dal under 200rs", "under 200 dal", "dal upto ₹200",
                "dal within 200", "dal max 200")) {
            SearchPlan plan = everyday(query);
            assertThat(plan.maxPricePaise()).as(query).isEqualTo(20_000L);
            assertThat(plan.searches()).as(query).containsExactly(new PlannedSearch("dal", true));
        }
        for (String query : List.of("dal under 30 minutes", "dal under 500 calories", "dal under 1 000 kcal", "dal within 5 km", "dal 200", "dal under 200g",
                "thali under 4 people", "chicken 65", "dal under 0")) {
            assertThat(everyday(query).maxPricePaise()).as(query).isNull();
            assertThat(everyday(query).searches()).as(query).containsExactly(new PlannedSearch(query, true));
        }
    }

    @Test
    void ownWordsCountDoubleAndTiesKeepCatalogsOrder() {
        UUID a = UUID.randomUUID(), b = UUID.randomUUID(), c = UUID.randomUUID();
        List<PlannedSearch> searches = List.of(new PlannedSearch("dal", true), new PlannedSearch("khichdi", false));
        var merged = SemanticSearchRules.merge(searches, List.of(List.of(dish(a, "Dal"), dish(b, "Dal khichdi")), List.of(dish(c, "Khichdi"), dish(b, "Dal khichdi"))));
        assertThat(merged).extracting(d -> d.menuItemId()).containsExactly(b, a, c);
        assertThat(merged.get(0).score()).isEqualTo(3);
        assertThat(merged.get(0).matchedBy()).containsExactly("dal", "khichdi");
    }
}
