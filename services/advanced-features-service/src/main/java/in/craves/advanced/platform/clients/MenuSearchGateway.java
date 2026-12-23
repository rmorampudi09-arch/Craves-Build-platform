package in.craves.advanced.platform.clients;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;

/** Catalog's public nearby dish discovery ({@code GET /api/v1/discovery/menu-items}); Catalog stays the authority on what is shown. */
public interface MenuSearchGateway {
    /**
     * text, foodType (VEG, NON_VEG, EGG), spiceLevel (MILD, MEDIUM, SPICY), category, maxPricePaise and menuItemIds (only these dishes)
     * are optional; Catalog validates everything.
     */
    record MenuSearch(BigDecimal latitude, BigDecimal longitude, int radiusMeters, String text, String foodType, String spiceLevel,
                      String category, Long maxPricePaise, List<UUID> menuItemIds, int size) { }

    record FoundDish(UUID menuItemId, UUID kitchenId, String kitchenName, String itemName, String description, String category,
                     String foodType, String spiceLevel, Long pricePaise, long distanceMeters, String imageUrl) { }

    /** A dish on sale and where its kitchen is. The place is for the search index only and never goes into an answer. */
    record SellableDish(FoundDish dish, BigDecimal latitude, BigDecimal longitude) { }

    /** Catalog's order (nearest first by default). A request Catalog refuses answers 400 with Catalog's own code. */
    List<FoundDish> nearbyDishes(MenuSearch search);

    /** Every dish on sale, a page at a time by id, from Catalog's private feed: the page after the given id (null = the first); empty = the end. */
    List<SellableDish> sellableDishes(UUID after);
}
