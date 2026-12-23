package in.craves.advanced.support;

import in.craves.advanced.platform.clients.MenuSearchGateway;
import in.craves.advanced.platform.web.ApiProblem;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

/** Dishes matched like Catalog's simple text search (every word in name, description or category) plus its filters; records each search. All are on sale. */
public final class FakeMenuSearch implements MenuSearchGateway {
    public final List<FoundDish> dishes = new ArrayList<>();
    public final List<MenuSearch> calls = new ArrayList<>();
    public volatile boolean down;

    public synchronized void reset() {
        dishes.clear();
        calls.clear();
        down = false;
    }

    @Override
    public synchronized List<FoundDish> nearbyDishes(MenuSearch search) {
        calls.add(search);
        if (down) throw ApiProblem.unavailable("CATALOG_UNAVAILABLE", "down");
        return dishes.stream().filter(d -> search.foodType() == null || search.foodType().equals(d.foodType()))
                .filter(d -> search.spiceLevel() == null || search.spiceLevel().equals(d.spiceLevel()))
                .filter(d -> search.category() == null || search.category().equalsIgnoreCase(d.category()))
                .filter(d -> search.maxPricePaise() == null || d.pricePaise() <= search.maxPricePaise())
                .filter(d -> search.menuItemIds() == null || search.menuItemIds().contains(d.menuItemId()))
                .filter(d -> search.text() == null || List.of(search.text().split(" ")).stream().allMatch(word ->
                        (d.itemName() + " " + d.description() + " " + d.category()).toLowerCase(Locale.ROOT).contains(word)))
                .limit(search.size()).toList();
    }

    /** Two a page, so paging is always used. */
    @Override
    public synchronized List<SellableDish> sellableDishes(UUID after) {
        if (down) throw ApiProblem.unavailable("CATALOG_UNAVAILABLE", "down");
        return dishes.stream().filter(d -> after == null || d.menuItemId().toString().compareTo(after.toString()) > 0)
                .sorted(Comparator.comparing(d -> d.menuItemId().toString())).limit(2)
                .map(d -> new SellableDish(d, new BigDecimal("17.4"), new BigDecimal("78.4"))).toList();
    }
}
