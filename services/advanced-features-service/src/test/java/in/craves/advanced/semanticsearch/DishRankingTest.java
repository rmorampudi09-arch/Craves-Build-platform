package in.craves.advanced.semanticsearch;

import static org.assertj.core.api.Assertions.assertThat;

import in.craves.advanced.semanticsearch.DishRanking.Dish;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class DishRankingTest {
    static final float[] QUERY = {1, 0};
    final Map<UUID, String> names = new LinkedHashMap<>();
    final List<Dish> dishes = new ArrayList<>();

    void dish(String name, String category, String description, Double similarity) {
        UUID id = UUID.randomUUID();
        names.put(id, name);
        dishes.add(new Dish(id, name.length(), DishRanking.words(name, category, description, "Asha's Kitchen"),
                similarity == null ? null : new float[] {similarity.floatValue(), (float) Math.sqrt(1 - similarity * similarity)}));
    }

    void dish(String name) {
        dish(name, "Mains", null, null);
    }

    List<String> best(String search) {
        return DishRanking.best(dishes, search, QUERY, DishRanking.average(dishes, 1)).stream().map(names::get).toList();
    }

    @Test
    void theNameCountsMostThenTheCategoryThenTheDescription() {
        dish("Veg thali", "Mains", "Dal, rice and a small biryani", null);
        dish("Mutton dum", "Biryani", null, null);
        dish("Hyderabadi biryani", "Mains", null, null);
        dish("Curd rice", "Mains", "Cool and light", null);
        assertThat(best("biryani")).containsExactly("Hyderabadi biryani", "Mutton dum", "Veg thali");
    }

    @Test
    void moreOfTheWordsAndRarerWordsComeFirst() {
        for (int i = 0; i < 5; i++) dish("Chicken no " + i);
        dish("Tikka roll");
        dish("Chicken tikka roll");
        dish("Chicken tikka");
        assertThat(best("chicken tikka")).startsWith("Chicken tikka", "Chicken tikka roll", "Tikka roll").hasSize(8);
    }

    @Test
    void smallSpellingMistakesStillFindTheDish() {
        dish("Paneer butter masala");
        dish("Chicken biryani");
        dish("Daal tadka");
        dish("Mild fish curry", "Mains", "Made by our team with milk", null);
        assertThat(best("panner")).containsExactly("Paneer butter masala");
        assertThat(best("biriyani")).containsExactly("Chicken biryani");
        assertThat(best("chikcen")).containsExactly("Chicken biryani");
        assertThat(best("dal")).containsExactly("Daal tadka");
        assertThat(best("dish wish")).isEmpty(); // the first letter is never the mistake
        assertThat(best("tea")).isEmpty(); // "team" is only in a description
        dish("Badam milk");
        assertThat(best("milk")).containsExactly("Badam milk", "Mild fish curry"); // for its description, not for "mild"
        dish("Mild stew");
        assertThat(best("milk")).doesNotContain("Mild stew");
    }

    @Test
    void oneAndManyAreTheSameWord() {
        dish("Masala dosa");
        dish("Potato curries");
        dish("Butter cookies");
        dish("Cheese sandwiches");
        assertThat(best("dosas")).containsExactly("Masala dosa");
        assertThat(best("curry")).containsExactly("Potato curries");
        assertThat(best("cookie")).containsExactly("Butter cookies");
        assertThat(best("sandwich")).containsExactly("Cheese sandwiches");
        assertThat(best("potatoes")).containsExactly("Potato curries");
    }

    @Test
    void wordsThatSayNothingAboutADishFindNothing() {
        dish("Rice with dal", "Mains", "Food for two, please order a day before", null);
        dish("Paneer tikka");
        assertThat(best("something with paneer for me")).containsExactly("Paneer tikka");
        assertThat(best("please show me some food")).isEmpty();
    }

    @Test
    void meaningFindsOnlyDishesThatAreClearlyCloserThanTheRestOfTheMenu() {
        dish("Moong khichdi", "Mains", null, 0.28); // measured: "something light for a fever" gives low numbers for right dishes
        for (int i = 0; i < 4; i++) dish("Mutton biryani " + i, "Mains", null, 0.17);
        dish("Not embedded yet");
        assertThat(best("light when ill")).containsExactly("Moong khichdi");
        assertThat(DishRanking.best(dishes, "light when ill", null, null)).isEmpty();
    }

    @Test
    void onASmallMenuOnlyWordsFindDishes() {
        dish("Chicken alfam", "Grill", null, 0.45); // live menu of 5 dishes: "fish" and "zzzz" found it by meaning
        for (int i = 0; i < DishRanking.MENU_FOR_MEANING - 2; i++) dish("Carrot " + i, "Curry", null, 0.2);
        assertThat(DishRanking.average(dishes, DishRanking.MENU_FOR_MEANING)).isNull();
        assertThat(DishRanking.best(dishes, "fish", QUERY, null)).isEmpty();
        assertThat(DishRanking.best(dishes, "chiken", QUERY, null)).hasSize(1);
        dish("Carrot again", "Curry", null, 0.2);
        assertThat(DishRanking.average(dishes, DishRanking.MENU_FOR_MEANING)).isNotNull();
    }

    @Test
    void aMenuWithNothingThatFitsFindsNothing() {
        dish("Chicken curry", "Curry", null, 0.46); // measured: "paneer" gives high numbers for wrong dishes
        dish("Fresh carrot", "Vegetable", null, 0.43);
        dish("Prawn masala", "Curry", null, 0.41);
        assertThat(best("paneer")).isEmpty();
        dishes.clear();
        dish("Kheer", "Dessert", null, 0.19);
        for (int i = 0; i < 4; i++) dish("Dal " + i, "Mains", null, 0.05);
        assertThat(best("laptop")).isEmpty();
    }

    @Test
    void aDishWithoutTheWordsIsNotAddedToThoseThatHaveThem() {
        dish("Paneer pizza", "Mains", null, 0.1);
        dish("Paneer tikka", "Mains", null, 0.5);
        dish("Chicken curry", "Mains", null, 0.7);
        dish("Plain rice", "Mains", "Good beside paneer", 0.2);
        assertThat(best("paneer")).containsExactly("Paneer tikka", "Paneer pizza", "Plain rice");
    }

    @Test
    void neverTheWholeMenu() {
        for (int i = 0; i < 60; i++) dish("Dosa " + i, "Mains", null, 0.1);
        for (int i = 0; i < 60; i++) dish("Close " + i, "Mains", null, 0.9);
        assertThat(best("nothing alike")).hasSize(DishRanking.MAX_BY_MEANING);
        assertThat(best("dosa")).hasSize(SemanticSearchRules.MAX_RESULTS);
    }
}
