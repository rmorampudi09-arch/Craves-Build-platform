package in.craves.advanced.promotions;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import in.craves.advanced.platform.clients.CatalogGateway.MenuItem;
import in.craves.advanced.platform.data.PersonalDataContributor;
import in.craves.advanced.promotions.PromotionsDtos.Audience;
import in.craves.advanced.promotions.PromotionsDtos.DiscountKind;
import in.craves.advanced.promotions.PromotionsDtos.FundedBy;
import in.craves.advanced.promotions.PromotionsDtos.NewPromotion;
import in.craves.advanced.promotions.PromotionsDtos.PromotionEligibility;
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

/** M28a: first-order offers, personal lists, single-use code batches and pincode targeting. */
@TestPropertySource(properties = { // same as PromotionsInternalIT, so the Spring context is shared
        "craves.internal.service-secret=" + PromotionsInternalIT.SECRET,
        "CRAVES_ADV_TASTE_MEMORY_ENABLED=false",
        "CRAVES_ADV_PARTNER_OFFERS_ENABLED=false"})
class PromotionsEligibilityIT extends IntegrationTestBase {
    static final String BASE = "/api/v1/advanced/promotions";
    @Autowired
    JdbcTemplate jdbc;
    @Autowired
    ObjectMapper json;
    @Autowired
    PromotionsService service;
    UUID kitchen;
    MenuItem biryani;
    String admin;
    UUID aliceId;
    String alice;
    UUID bobId;
    String bob;

    @BeforeEach
    void setUp() {
        jdbc.update("DELETE FROM adv_promotions.redemption");
        jdbc.update("DELETE FROM adv_promotions.promotion_person");
        jdbc.update("DELETE FROM adv_promotions.unique_code");
        jdbc.update("DELETE FROM adv_promotions.promotion");
        ORDERS.reset();
        kitchen = UUID.randomUUID();
        biryani = CATALOG.add(kitchen, "Chicken dum biryani", 32000);
        admin = bearer(UUID.randomUUID(), "PAYMENTS_ADMIN");
        aliceId = UUID.randomUUID();
        alice = bearer(aliceId, "CUSTOMER");
        bobId = UUID.randomUUID();
        bob = bearer(bobId, "CUSTOMER");
    }

    NewPromotion flat(String code, long paise, int perPerson, PromotionEligibility who) {
        Instant now = CLOCK.instant();
        return new NewPromotion("Internal " + code, "Offer " + code, null, code, DiscountKind.FLAT, null, paise, null, 0L, List.of(),
                FundedBy.CRAVES, perPerson, 1_000_000L, null, now.minus(Duration.ofHours(1)), now.plus(Duration.ofDays(7)), true, who);
    }

    UUID live(NewPromotion terms) throws Exception {
        JsonNode created = json.readTree(mvc.perform(post(BASE + "/admin/promotions").header("Authorization", admin)
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(terms))).andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString());
        UUID id = UUID.fromString(created.get("id").asText());
        change(created.get("promotion"), id, created.get("version").asLong()).andExpect(status().isOk());
        return id;
    }

    ResultActions change(JsonNode promotion, UUID id, long version) throws Exception {
        ObjectNode body = json.createObjectNode();
        body.set("promotion", promotion);
        body.put("status", "ACTIVE");
        body.put("expectedVersion", version);
        return mvc.perform(put(BASE + "/admin/promotions/" + id).header("Authorization", admin).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(body)));
    }

    String cart(String code, String pincode) throws Exception {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("code", code);
        body.put("items", List.of(Map.of("menuItemId", biryani.id(), "quantity", 1)));
        body.put("deliveryPincode", pincode);
        return json.writeValueAsString(body);
    }

    ResultActions quote(String auth, String cart) throws Exception {
        return mvc.perform(post(BASE + "/quote").header("Authorization", auth).contentType(MediaType.APPLICATION_JSON).content(cart));
    }

    ResultActions reserve(String auth, String cart) throws Exception {
        return mvc.perform(post(BASE + "/redemptions").header("Authorization", auth).contentType(MediaType.APPLICATION_JSON).content(cart));
    }

    ResultActions admin(org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder request, Object body) throws Exception {
        request.header("Authorization", admin);
        if (body != null) request.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body));
        return mvc.perform(request);
    }

    @Test
    void firstOrderOffersAskOrderServiceAndAreNotListedForStrangers() throws Exception {
        live(flat("WELCOME", 10000, 1, new PromotionEligibility(Audience.NEW_CUSTOMERS, null, null)));
        live(flat(null, 2000, 5, null)); // everyone's automatic offer
        mvc.perform(get(BASE + "/offers")).andExpect(jsonPath("$[?(@.code == 'WELCOME')].newCustomersOnly").value(true));

        // Only orders that were paid and went ahead count; a cancelled or unpaid one leaves the person new.
        ORDERS.place(aliceId, kitchen, "CANCELLED", biryani, 1);
        ORDERS.place(aliceId, kitchen, "PAYMENT_PENDING", biryani, 1);
        quote(alice, cart("welcome", null)).andExpect(status().isOk()).andExpect(jsonPath("$.discountPaise").value(10000));
        ORDERS.place(aliceId, kitchen, "DELIVERED", biryani, 1);
        quote(alice, cart("WELCOME", null)).andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("PROMO_NEW_CUSTOMERS_ONLY"));
        reserve(alice, cart("WELCOME", null)).andExpect(status().isUnprocessableEntity());
        // Automatic choice skips the first-order offer for her and falls back to the everyone offer.
        live(flat(null, 9000, 1, new PromotionEligibility(Audience.NEW_CUSTOMERS, null, null)));
        quote(alice, cart(null, null)).andExpect(jsonPath("$.discountPaise").value(2000));
        quote(bob, cart(null, null)).andExpect(jsonPath("$.discountPaise").value(9000));
        // Order service down: the first-order offer cannot be checked, so it is refused with Order service's error, never given blindly.
        ORDERS.down = true;
        quote(bob, cart("WELCOME", null)).andExpect(status().is5xxServerError());
        // Without a code, a first-order offer that cannot be checked is skipped and the everyone offer still applies.
        quote(bob, cart(null, null)).andExpect(status().isOk()).andExpect(jsonPath("$.discountPaise").value(2000));
        ORDERS.down = false;
        reserve(bob, cart("WELCOME", null)).andExpect(status().isCreated()).andExpect(jsonPath("$.discountPaise").value(10000));
    }

    @Test
    void personalCodesWorkOnlyForPeopleOnTheList() throws Exception {
        UUID winBack = live(flat("COMEBACK", 15000, 1, new PromotionEligibility(Audience.LISTED_PEOPLE, null, null)));
        mvc.perform(get(BASE + "/offers")).andExpect(jsonPath("$.length()").value(0));
        quote(alice, cart("COMEBACK", null)).andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.code").value("PROMO_NOT_FOR_YOU"));

        admin(post(BASE + "/admin/promotions/" + winBack + "/people"), Map.of("add", List.of(aliceId, aliceId)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(1)).andExpect(jsonPath("$.items[0].personId").value(aliceId.toString()));
        mvc.perform(post(BASE + "/admin/promotions/" + winBack + "/people").header("Authorization", alice)
                .contentType(MediaType.APPLICATION_JSON).content("{\"add\":[\"" + bobId + "\"]}")).andExpect(status().isForbidden());
        quote(alice, cart("COMEBACK", null)).andExpect(status().isOk()).andExpect(jsonPath("$.discountPaise").value(15000));
        quote(bob, cart("COMEBACK", null)).andExpect(jsonPath("$.code").value("PROMO_NOT_FOR_YOU"));

        // Export names the list; erasure takes the person off it.
        PersonalDataContributor contributor = service;
        assertThat(contributor.export(aliceId).get("promotionLists")).isEqualTo(List.of(winBack));
        contributor.erase(aliceId);
        quote(alice, cart("COMEBACK", null)).andExpect(jsonPath("$.code").value("PROMO_NOT_FOR_YOU"));

        admin(post(BASE + "/admin/promotions/" + winBack + "/people"), Map.of("add", List.of(bobId), "remove", List.of(aliceId)))
                .andExpect(jsonPath("$.items.length()").value(1));
        // A client from before M28a sends no eligibility: the promotion keeps its own and stays personal.
        JsonNode draft = json.readTree(mvc.perform(post(BASE + "/admin/promotions").header("Authorization", admin).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(flat("COMEBACK2", 100, 1, new PromotionEligibility(Audience.LISTED_PEOPLE, null, null)))))
                .andReturn().getResponse().getContentAsString());
        ((ObjectNode) draft.get("promotion")).remove("eligibility");
        change(draft.get("promotion"), UUID.fromString(draft.get("id").asText()), 1).andExpect(status().isOk())
                .andExpect(jsonPath("$.promotion.eligibility.audience").value("LISTED_PEOPLE"));
        UUID everyone = live(flat("EVERY1", 100, 1, null));
        admin(post(BASE + "/admin/promotions/" + everyone + "/people"), Map.of("add", List.of(bobId)))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("PROMOTION_NOT_FOR_LISTED_PEOPLE"));
        assertThat(jdbc.queryForList("SELECT action FROM adv_platform.audit_event WHERE module = 'promotions' AND action = 'PROMOTION_PEOPLE_CHANGED'",
                String.class)).hasSize(2);
    }

    @Test
    void singleUseCodesWorkOnceForAnyone() throws Exception {
        NewPromotion batch = flat(null, 5000, 1, new PromotionEligibility(null, null, true));
        UUID influencer = live(batch);
        // A single-use promotion is never applied by itself and never listed.
        quote(alice, cart(null, null)).andExpect(jsonPath("$.discountPaise").value(0));
        mvc.perform(get(BASE + "/offers")).andExpect(jsonPath("$.length()").value(0));

        JsonNode codes = json.readTree(admin(post(BASE + "/admin/promotions/" + influencer + "/codes"), Map.of("count", 3, "prefix", "riya"))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString()).get("codes");
        assertThat(codes).hasSize(3);
        String code = codes.get(0).asText();
        assertThat(code).matches("RIYA[A-HJ-NP-Z2-9]{8}");
        quote(alice, cart(code.toLowerCase(), null)).andExpect(status().isOk()).andExpect(jsonPath("$.discountPaise").value(5000));
        String held = json.readTree(reserve(alice, cart(code, null)).andExpect(status().isCreated()).andExpect(jsonPath("$.uniqueCode").value(code))
                .andReturn().getResponse().getContentAsString()).get("id").asText();
        reserve(bob, cart(code, null)).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("PROMO_CODE_USED"));
        mvc.perform(post(BASE + "/redemptions/" + held + "/confirm").header("Authorization", alice).contentType(MediaType.APPLICATION_JSON)
                .content("{\"orderId\":\"" + UUID.randomUUID() + "\"}")).andExpect(status().isOk());
        CLOCK.advance(Duration.ofMinutes(15));
        reserve(bob, cart(code, null)).andExpect(jsonPath("$.code").value("PROMO_CODE_USED"));
        reserve(bob, cart(codes.get(1).asText(), null)).andExpect(status().isCreated());
        admin(get(BASE + "/admin/promotions/" + influencer + "/codes").param("limit", "2"), null).andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(2)).andExpect(jsonPath("$.nextCursor").isNotEmpty());
        JsonNode all = json.readTree(admin(get(BASE + "/admin/promotions/" + influencer + "/codes"), null).andReturn().getResponse().getContentAsString());
        long used = 0, reserved = 0;
        for (JsonNode row : all.get("items")) {
            used += row.get("used").asBoolean() ? 1 : 0;
            reserved += row.get("reserved").asBoolean() ? 1 : 0;
        }
        assertThat(used).isEqualTo(1);
        assertThat(reserved).isEqualTo(1);

        // Shared codes and single-use codes never collide or mix.
        UUID shared = live(flat("SHARED1", 100, 1, null));
        admin(post(BASE + "/admin/promotions/" + shared + "/codes"), Map.of("count", 1)).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("PROMOTION_NOT_SINGLE_USE"));
        mvc.perform(post(BASE + "/admin/promotions").header("Authorization", admin).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(flat(codes.get(2).asText(), 100, 1, null)))).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CODE_IN_USE"));
        mvc.perform(post(BASE + "/admin/promotions").header("Authorization", admin).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(flat("BOTH1", 100, 1, new PromotionEligibility(null, null, true))))).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.details[0]").value("SINGLE_USE_CODES_NEED_NO_SHARED_CODE"));
    }

    @Test
    void pincodeOffersNeedADeliveryPincodeInTheArea() throws Exception {
        live(flat("HYD50", 5000, 1, new PromotionEligibility(null, List.of("500"), null)));
        mvc.perform(get(BASE + "/offers")).andExpect(jsonPath("$[0].pincodePrefixes[0]").value("500"));
        quote(alice, cart("HYD50", null)).andExpect(jsonPath("$.code").value("PROMO_PINCODE_NEEDED"));
        quote(alice, cart("HYD50", "560001")).andExpect(jsonPath("$.code").value("PROMO_NOT_IN_YOUR_AREA"));
        quote(alice, cart("HYD50", "5000")).andExpect(status().isBadRequest());
        String held = json.readTree(reserve(alice, cart("HYD50", "500081")).andExpect(status().isCreated()).andExpect(jsonPath("$.discountPaise").value(5000))
                .andReturn().getResponse().getContentAsString()).get("id").asText();
        // Checkout that does not compare the order's own pincode is refused; one that does gets the areas and the pincode given at reserve.
        String terms = PromotionsPaymentIT.INTERNAL + held + "/checkout-terms";
        mvc.perform(get(terms).param("personId", aliceId.toString()).header("X-Craves-Internal-Secret", PromotionsInternalIT.SECRET))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("PROMO_PINCODE_CHECK_NEEDED"));
        mvc.perform(get(terms).param("personId", aliceId.toString()).param("checksPincode", "true").header("X-Craves-Internal-Secret", PromotionsInternalIT.SECRET))
                .andExpect(status().isOk()).andExpect(jsonPath("$.pincodePrefixes[0]").value("500")).andExpect(jsonPath("$.deliveryPincode").value("500081"));
        assertThat(jdbc.queryForObject("SELECT delivery_pincode FROM adv_promotions.redemption", String.class)).isEqualTo("500081");
        service.erase(aliceId);
        assertThat(jdbc.queryForList("SELECT delivery_pincode FROM adv_promotions.redemption", String.class)).containsOnlyNulls();
    }

    @Test
    void happyHoursDaysAndDailyLimitsFollowIndiaTime() throws Exception {
        java.time.ZonedDateTime india = CLOCK.instant().atZone(PromotionRules.INDIA);
        java.time.LocalTime from = india.toLocalTime().plusHours(1).truncatedTo(java.time.temporal.ChronoUnit.MINUTES);
        String start = from.toString().substring(0, 5);
        String end = from.plusHours(1).toString().substring(0, 5);
        live(flat("HAPPY", 3000, 5, new PromotionEligibility(null, null, null, null, start, end, null)));
        List<java.time.DayOfWeek> otherDays = java.util.Arrays.stream(java.time.DayOfWeek.values()).filter(d -> d != india.getDayOfWeek()).toList();
        live(flat("NOTTODAY", 3000, 5, new PromotionEligibility(null, null, null, otherDays, null, null, null)));
        live(flat("ONCEADAY", 3000, 5, new PromotionEligibility(null, null, null, List.of(), null, null, 1)));
        mvc.perform(get(BASE + "/offers")).andExpect(jsonPath("$[?(@.code == 'HAPPY')].fromTimeIst").value(start));

        quote(alice, cart("HAPPY", null)).andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.code").value("PROMO_NOT_NOW"))
                .andExpect(jsonPath("$.details[0]").value(start + "-" + end + " IST"));
        quote(alice, cart("NOTTODAY", null)).andExpect(jsonPath("$.code").value("PROMO_NOT_TODAY"));
        String first = json.readTree(reserve(alice, cart("ONCEADAY", null)).andExpect(status().isCreated()).andReturn().getResponse()
                .getContentAsString()).get("id").asText();
        mvc.perform(post(BASE + "/redemptions/" + first + "/confirm").header("Authorization", alice).contentType(MediaType.APPLICATION_JSON)
                .content("{\"orderId\":\"" + UUID.randomUUID() + "\"}")).andExpect(status().isOk());
        reserve(alice, cart("ONCEADAY", null)).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("PROMO_DAILY_LIMIT"));
        reserve(bob, cart("ONCEADAY", null)).andExpect(status().isCreated());

        CLOCK.advance(Duration.ofMinutes(61));
        quote(alice, cart("HAPPY", null)).andExpect(status().isOk()).andExpect(jsonPath("$.discountPaise").value(3000));
        // Next India-time day: the daily limit starts again.
        Instant tomorrow = PromotionRules.startOfIndiaDay(CLOCK.instant()).plus(Duration.ofDays(1)).plusSeconds(60);
        CLOCK.advance(Duration.between(CLOCK.instant(), tomorrow));
        // Late in the India day this jump passes 24 h, when test tokens expire: mint fresh ones.
        alice = bearer(aliceId, "CUSTOMER");
        admin = bearer(UUID.randomUUID(), "PAYMENTS_ADMIN");
        reserve(alice, cart("ONCEADAY", null)).andExpect(status().isCreated());

        mvc.perform(post(BASE + "/admin/promotions").header("Authorization", admin).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(flat("BADHOURS", 100, 1, new PromotionEligibility(null, null, null, null, "15:00", null, 2)))))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.details[0]").value("TIME_WINDOW_NEEDS_DIFFERENT_START_AND_END"))
                .andExpect(jsonPath("$.details[1]").value("DAILY_LIMIT_ABOVE_PERSON_LIMIT"));
    }

    NewPromotion percent(String code, int off, long minOrder, PromotionEligibility who) {
        NewPromotion t = flat(code, 1, 5, who);
        return new NewPromotion(t.name(), t.title(), null, code, DiscountKind.PERCENT, off, null, null, minOrder, List.of(), FundedBy.CRAVES, 5,
                1_000_000L, null, t.startsAt(), t.endsAt(), true, who);
    }

    @Test
    void cartOffersRankWhatAppliesWhatUnlocksAndWhatIsLocked() throws Exception {
        UUID big = live(percent("BIG20", 20, 30000, null));                 // 20 % of 320.00 = 64.00
        UUID small = live(flat(null, 2500, 5, null));                        // applies by itself
        UUID far = live(percent("FEAST", 50, 100000, null));                 // needs 680.00 more
        UUID near = live(percent("NEAR", 10, 40000, null));                  // needs 80.00 more
        UUID area = live(flat("HYDNINE", 9000, 1, new PromotionEligibility(null, List.of("500"), null)));
        UUID mine = live(flat("ONLYME", 1000, 1, new PromotionEligibility(Audience.LISTED_PEOPLE, null, null)));
        live(flat(null, 7000, 1, new PromotionEligibility(null, null, true)));  // single-use: never shown untyped
        admin(post(BASE + "/admin/promotions/" + mine + "/people"), Map.of("add", List.of(aliceId))).andExpect(status().isOk());

        JsonNode screen = json.readTree(mvc.perform(post(BASE + "/cart-offers").header("Authorization", alice).contentType(MediaType.APPLICATION_JSON)
                .content(cart(null, "560001"))).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        assertThat(screen.get("subtotalPaise").asLong()).isEqualTo(32000);
        assertThat(screen.get("bestPromotionId").asText()).isEqualTo(big.toString());
        List<String> order = new java.util.ArrayList<>();
        for (JsonNode o : screen.get("offers")) order.add(o.at("/offer/id").asText() + ":" + o.get("state").asText() + ":" + o.get("discountPaise").asLong()
                + ":" + o.get("addMorePaise").asLong() + ":" + o.get("lockedReason").asText());
        assertThat(order).containsExactly(big + ":APPLICABLE:6400:0:null", small + ":APPLICABLE:2500:0:null", mine + ":APPLICABLE:1000:0:null",
                near + ":ADD_MORE:4000:8000:null", far + ":ADD_MORE:50000:68000:null", area + ":LOCKED:0:0:PROMO_NOT_IN_YOUR_AREA");

        // Bob is not on the personal list; a typed single-use code shows up, and an unknown code is refused like at quote.
        String code = json.readTree(admin(post(BASE + "/admin/promotions/" + jdbc.queryForObject(
                "SELECT id FROM adv_promotions.promotion WHERE single_use_codes", UUID.class) + "/codes"), Map.of("count", 1))
                .andReturn().getResponse().getContentAsString()).at("/codes/0").asText();
        JsonNode bobs = json.readTree(mvc.perform(post(BASE + "/cart-offers").header("Authorization", bob).contentType(MediaType.APPLICATION_JSON)
                .content(cart(code, "500081"))).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        assertThat(bobs.get("bestPromotionId").asText()).isEqualTo(area.toString());
        assertThat(bobs.findValuesAsText("id")).doesNotContain(mine.toString());
        assertThat(bobs.get("offers").get(1).get("discountPaise").asLong()).isEqualTo(7000);
        mvc.perform(post(BASE + "/cart-offers").header("Authorization", bob).contentType(MediaType.APPLICATION_JSON).content(cart("NOPE1234", null)))
                .andExpect(status().isNotFound());
        mvc.perform(post(BASE + "/cart-offers").contentType(MediaType.APPLICATION_JSON).content(cart(null, null))).andExpect(status().isUnauthorized());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM adv_promotions.redemption", Integer.class)).isZero();
    }

    @Test
    void ownUnpaidHoldDoesNotShowTheOfferAsUsed() throws Exception {
        UUID once = live(flat("ONCE", 1000, 1, null));
        reserve(alice, cart("ONCE", null)).andExpect(status().isCreated());
        JsonNode screen = json.readTree(mvc.perform(post(BASE + "/cart-offers").header("Authorization", alice).contentType(MediaType.APPLICATION_JSON)
                .content(cart(null, null))).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        JsonNode offer = screen.get("offers").get(0);
        assertThat(offer.at("/offer/id").asText()).isEqualTo(once.toString());
        assertThat(offer.get("state").asText()).isEqualTo("APPLICABLE");
        // A paid one does count.
        jdbc.update("UPDATE adv_promotions.redemption SET status = 'CONFIRMED', order_id = ?", UUID.randomUUID());
        JsonNode after = json.readTree(mvc.perform(post(BASE + "/cart-offers").header("Authorization", alice).contentType(MediaType.APPLICATION_JSON)
                .content(cart(null, null))).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        assertThat(after.get("offers").get(0).get("lockedReason").asText()).isEqualTo("PROMO_PERSON_LIMIT");
    }
}
