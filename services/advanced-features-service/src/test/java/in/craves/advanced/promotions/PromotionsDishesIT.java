package in.craves.advanced.promotions;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import in.craves.advanced.platform.clients.CatalogGateway.MenuItem;
import in.craves.advanced.promotions.PromotionsDtos.DiscountKind;
import in.craves.advanced.promotions.PromotionsDtos.FundedBy;
import in.craves.advanced.promotions.PromotionsDtos.NewPromotion;
import in.craves.advanced.promotions.PromotionsDtos.PromotionDishes;
import in.craves.advanced.support.IntegrationTestBase;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.ResultActions;

/** M28d: dish offers, buy X get Y and free delivery through the HTTP API and PostgreSQL. */
@TestPropertySource(properties = {
        "craves.internal.service-secret=" + PromotionsInternalIT.SECRET,
        "CRAVES_ADV_TASTE_MEMORY_ENABLED=false",
        "CRAVES_ADV_PARTNER_OFFERS_ENABLED=false"})
class PromotionsDishesIT extends IntegrationTestBase {
    static final String BASE = "/api/v1/advanced/promotions";
    @Autowired
    JdbcTemplate jdbc;
    @Autowired
    ObjectMapper json;
    MenuItem biryani;
    MenuItem kebab;
    MenuItem lassi;
    String admin;
    UUID aliceId;
    String alice;

    @BeforeEach
    void setUp() {
        jdbc.update("DELETE FROM adv_promotions.redemption");
        jdbc.update("DELETE FROM adv_promotions.promotion_person");
        jdbc.update("DELETE FROM adv_promotions.unique_code");
        jdbc.update("DELETE FROM adv_promotions.promotion");
        UUID kitchen = UUID.randomUUID();
        biryani = CATALOG.add(kitchen, "Chicken dum biryani", 32000);
        kebab = CATALOG.add(kitchen, "Seekh kebab", 24000);
        lassi = CATALOG.add(kitchen, "Sweet lassi", 8000);
        admin = bearer(UUID.randomUUID(), "PAYMENTS_ADMIN");
        aliceId = UUID.randomUUID();
        alice = bearer(aliceId, "CUSTOMER");
    }

    NewPromotion terms(String code, DiscountKind kind, Integer percent, Long cap, long minOrder, PromotionDishes dishes) {
        Instant now = CLOCK.instant();
        return new NewPromotion("Internal " + code, "Offer " + code, null, code, kind, percent, null, cap, minOrder, List.of(), FundedBy.CRAVES, 5,
                1_000_000L, null, now.minus(Duration.ofHours(1)), now.plus(Duration.ofDays(7)), true, null, dishes);
    }

    JsonNode live(NewPromotion terms) throws Exception {
        JsonNode created = json.readTree(mvc.perform(post(BASE + "/admin/promotions").header("Authorization", admin)
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(terms))).andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString());
        ObjectNode body = json.createObjectNode();
        body.set("promotion", created.get("promotion"));
        body.put("status", "ACTIVE");
        body.put("expectedVersion", created.get("version").asLong());
        return json.readTree(mvc.perform(put(BASE + "/admin/promotions/" + created.get("id").asText()).header("Authorization", admin)
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body))).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString());
    }

    ResultActions quote(String code, Long fee, Object... dishAndQuantity) throws Exception {
        List<Map<String, Object>> items = new java.util.ArrayList<>();
        for (int i = 0; i < dishAndQuantity.length; i += 2) {
            items.add(Map.of("menuItemId", ((MenuItem) dishAndQuantity[i]).id(), "quantity", dishAndQuantity[i + 1]));
        }
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("code", code);
        body.put("items", items);
        body.put("deliveryFeePaise", fee);
        return mvc.perform(post(BASE + "/quote").header("Authorization", alice).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(body)));
    }

    @Test
    void dishOffersCountOnlyTheChosenDishes() throws Exception {
        live(terms("BIRYANI20", DiscountKind.PERCENT, 20, null, 30000, new PromotionDishes(List.of(biryani.id()), null, null)));
        mvc.perform(get(BASE + "/offers")).andExpect(jsonPath("$[0].menuItemIds[0]").value(biryani.id().toString()));
        // The kebab and lassi do not count towards the minimum or the discount.
        quote("BIRYANI20", null, kebab, 2, lassi, 1).andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.code").value("PROMO_NOT_FOR_THESE_DISHES"));
        quote("BIRYANI20", null, biryani, 1, kebab, 2).andExpect(status().isOk()).andExpect(jsonPath("$.eligibleSubtotalPaise").value(32000))
                .andExpect(jsonPath("$.discountPaise").value(6400));
    }

    @Test
    void buyTwoGetOneFreesTheCheapestUnitOfTheChosenDishes() throws Exception {
        live(terms("FEAST", DiscountKind.BUY_X_GET_Y, null, null, 0, new PromotionDishes(List.of(biryani.id(), kebab.id()), 2, 1)));
        quote("FEAST", null, biryani, 2, lassi, 3).andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.code").value("PROMO_ADD_MORE_ITEMS"));
        quote("FEAST", null, biryani, 2, kebab, 1, lassi, 3).andExpect(status().isOk()).andExpect(jsonPath("$.discountPaise").value(24000));
        mvc.perform(post(BASE + "/redemptions").header("Authorization", alice).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("code", "FEAST", "items", List.of(Map.of("menuItemId", kebab.id(), "quantity", 6))))))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.discountPaise").value(48000));
        mvc.perform(post(BASE + "/admin/promotions").header("Authorization", admin).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(terms("FEAST2", DiscountKind.BUY_X_GET_Y, null, null, 0, null))))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.details[0]").value("BUY_X_GET_Y_NEEDS_DISHES_AND_QUANTITIES_ONLY"));
    }

    @Test
    void freeDeliveryTakesTheFeeUpToTheCapAndKeepsItsTermsWhenAnOldClientSaves() throws Exception {
        JsonNode promotion = live(terms("FREEDEL", DiscountKind.FREE_DELIVERY, null, 4000L, 30000, null));
        // The cart offers screen shows the saving with the fee the app sends, up to the cap.
        cartOffers(3000).andExpect(jsonPath("$.offers[0].discountPaise").value(3000));
        cartOffers(9000).andExpect(jsonPath("$.offers[0].discountPaise").value(4000));
        quote("FREEDEL", null, biryani, 1).andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.code").value("PROMO_NO_DELIVERY_FEE"));
        quote("FREEDEL", 3000L, biryani, 1).andExpect(status().isOk()).andExpect(jsonPath("$.discountPaise").value(3000));
        // The fee stated at reserve is only the caller's word: checkout keeps the offer only when the order's own fee gives the same discount.
        String held = json.readTree(mvc.perform(post(BASE + "/redemptions").header("Authorization", alice).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("code", "FREEDEL", "deliveryFeePaise", 3000, "items", List.of(Map.of("menuItemId", biryani.id(), "quantity", 1))))))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.discountPaise").value(3000)).andReturn().getResponse().getContentAsString()).get("id").asText();
        checkoutTerms(held, null).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("PROMO_DELIVERY_FEE_CHECK_NEEDED"));
        checkoutTerms(held, 2000L).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("PROMO_DELIVERY_FEE_CHANGED"));
        checkoutTerms(held, 3000L).andExpect(status().isOk()).andExpect(jsonPath("$.discountKind").value("FREE_DELIVERY"))
                .andExpect(jsonPath("$.discountPaise").value(3000));
        quote("FREEDEL", 3000L, lassi, 1).andExpect(jsonPath("$.code").value("PROMO_MIN_ORDER"));
        quote("FREEDEL", -1L, biryani, 1).andExpect(status().isBadRequest());

        // A buy-X-get-Y promotion saved by a client from before M28d (no dishes field) keeps its dishes.
        JsonNode feast = live(terms("FEAST3", DiscountKind.BUY_X_GET_Y, null, null, 0, new PromotionDishes(List.of(kebab.id()), 1, 1)));
        ObjectNode old = (ObjectNode) feast.get("promotion").deepCopy();
        old.remove("dishes");
        old.put("title", "Renamed");
        ObjectNode body = json.createObjectNode();
        body.set("promotion", old);
        body.put("status", "ACTIVE");
        body.put("expectedVersion", feast.get("version").asLong());
        mvc.perform(put(BASE + "/admin/promotions/" + feast.get("id").asText()).header("Authorization", admin).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(body))).andExpect(status().isOk()).andExpect(jsonPath("$.promotion.dishes.buyQuantity").value(1))
                .andExpect(jsonPath("$.promotion.title").value("Renamed"));
        cartOffers(3000).andExpect(status().isOk()).andExpect(jsonPath("$.bestPromotionId").value(promotion.get("id").asText()));
    }

    ResultActions checkoutTerms(String redemption, Long fee) throws Exception {
        var request = get(PromotionsInternalIT.INTERNAL + redemption + "/checkout-terms").param("personId", aliceId.toString())
                .header("X-Craves-Internal-Secret", PromotionsInternalIT.SECRET);
        return mvc.perform(fee == null ? request : request.param("deliveryFeePaise", fee.toString()));
    }

    ResultActions cartOffers(long fee) throws Exception {
        return mvc.perform(post(BASE + "/cart-offers").header("Authorization", alice).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("items", List.of(Map.of("menuItemId", biryani.id(), "quantity", 1)), "deliveryFeePaise", fee))));
    }
}
