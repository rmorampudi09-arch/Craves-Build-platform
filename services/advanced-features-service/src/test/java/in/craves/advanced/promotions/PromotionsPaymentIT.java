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
import in.craves.advanced.promotions.PromotionsDtos.DiscountKind;
import in.craves.advanced.promotions.PromotionsDtos.FundedBy;
import in.craves.advanced.promotions.PromotionsDtos.NewPromotion;
import in.craves.advanced.promotions.PromotionsDtos.PaymentMethod;
import in.craves.advanced.promotions.PromotionsDtos.PromotionPayment;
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

/** M28e: payment offers; same properties as PromotionsInternalIT so they share one Spring context. */
@TestPropertySource(properties = {
        "craves.internal.service-secret=" + PromotionsInternalIT.SECRET,
        "CRAVES_ADV_TASTE_MEMORY_ENABLED=false",
        "CRAVES_ADV_PARTNER_OFFERS_ENABLED=false"})
class PromotionsPaymentIT extends IntegrationTestBase {
    static final String BASE = "/api/v1/advanced/promotions";
    static final String INTERNAL = "/internal/v1/promotions/redemptions/";
    @Autowired
    JdbcTemplate jdbc;
    @Autowired
    ObjectMapper json;
    @Autowired
    PromotionsService service;
    MenuItem biryani;
    String admin;
    UUID aliceId;
    String alice;

    @BeforeEach
    void setUp() {
        jdbc.update("DELETE FROM adv_promotions.redemption");
        jdbc.update("DELETE FROM adv_promotions.promotion_person");
        jdbc.update("DELETE FROM adv_promotions.unique_code");
        jdbc.update("DELETE FROM adv_promotions.promotion");
        biryani = CATALOG.add(UUID.randomUUID(), "Chicken dum biryani", 32000);
        admin = bearer(UUID.randomUUID(), "PAYMENTS_ADMIN");
        aliceId = UUID.randomUUID();
        alice = bearer(aliceId, "CUSTOMER");
    }

    JsonNode live(String code, PromotionPayment payment) throws Exception {
        Instant now = CLOCK.instant();
        NewPromotion terms = new NewPromotion("Internal " + code, "Offer " + code, null, code, DiscountKind.FLAT, null, 5000L, null, 0L, List.of(),
                FundedBy.CRAVES, 3, 1_000_000L, null, now.minus(Duration.ofHours(1)), now.plus(Duration.ofDays(7)), true, null, null, payment);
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

    String cart(String code, Map<String, Object> payment) throws Exception {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("code", code);
        body.put("items", List.of(Map.of("menuItemId", biryani.id(), "quantity", 1)));
        body.put("payment", payment);
        return json.writeValueAsString(body);
    }

    ResultActions call(String path, String body) throws Exception {
        return mvc.perform(post(BASE + path).header("Authorization", alice).contentType(MediaType.APPLICATION_JSON).content(body));
    }

    @Test
    void upiAppOfferNeedsThatAppAndCheckoutMustCheckThePayment() throws Exception {
        live("PHONEPE50", new PromotionPayment(List.of(PaymentMethod.UPI), List.of("phonepe"), null, null));
        mvc.perform(get(BASE + "/offers")).andExpect(jsonPath("$[0].paymentMethods[0]").value("UPI")).andExpect(jsonPath("$[0].upiApps[0]").value("PHONEPE"));
        call("/quote", cart("PHONEPE50", null)).andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.code").value("PROMO_PAYMENT_NEEDED"))
                .andExpect(jsonPath("$.details[0]").value("PAYMENT_DETAIL_LIMIT")); // so checkout refuses it instead of asking UPI or card
        call("/quote", cart("PHONEPE50", Map.of("method", "UPI", "upiApp", "GPAY"))).andExpect(jsonPath("$.code").value("PROMO_NOT_FOR_THIS_PAYMENT"));
        call("/quote", cart("PHONEPE50", Map.of("method", "CARD", "cardBin", "12345"))).andExpect(status().isBadRequest());
        call("/cart-offers", cart(null, Map.of("method", "UPI", "upiApp", "GPAY"))).andExpect(jsonPath("$.offers[0].lockedReason").value("PROMO_NOT_FOR_THIS_PAYMENT"));
        call("/cart-offers", cart(null, Map.of("method", "UPI", "upiApp", "phonepe"))).andExpect(jsonPath("$.offers[0].state").value("APPLICABLE"));
        String id = json.readTree(call("/redemptions", cart("PHONEPE50", Map.of("method", "UPI", "upiApp", "phonepe"))).andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString()).get("id").asText();

        // Order-service as it is today does not check payments, so it is refused rather than honour the offer for another payment.
        mvc.perform(get(INTERNAL + id + "/checkout-terms").param("personId", aliceId.toString()).header("X-Craves-Internal-Secret", PromotionsInternalIT.SECRET))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("PROMO_PAYMENT_CHECK_NEEDED"));
        mvc.perform(get(INTERNAL + id + "/checkout-terms").param("personId", aliceId.toString()).param("checksPayment", "true")
                        .header("X-Craves-Internal-Secret", PromotionsInternalIT.SECRET)).andExpect(status().isOk())
                .andExpect(jsonPath("$.paymentTerms.upiApps[0]").value("PHONEPE")).andExpect(jsonPath("$.chosenPayment.upiApp").value("PHONEPE"));
    }

    @Test
    void anOfferForOneWayToPayNeedsOnlyTheMethod() throws Exception {
        live("UPI50", new PromotionPayment(List.of(PaymentMethod.UPI), null, null, null));
        call("/redemptions", cart("UPI50", null)).andExpect(jsonPath("$.code").value("PROMO_PAYMENT_NEEDED")).andExpect(jsonPath("$.details").isEmpty());
        call("/redemptions", cart("UPI50", Map.of("method", "CARD"))).andExpect(jsonPath("$.code").value("PROMO_NOT_FOR_THIS_PAYMENT")).andExpect(jsonPath("$.details").isEmpty());
        String id = json.readTree(call("/redemptions", cart("UPI50", Map.of("method", "UPI"))).andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString()).get("id").asText();
        mvc.perform(get(INTERNAL + id + "/checkout-terms").param("personId", aliceId.toString()).param("checksPayment", "true")
                        .header("X-Craves-Internal-Secret", PromotionsInternalIT.SECRET)).andExpect(status().isOk())
                .andExpect(jsonPath("$.paymentTerms.methods[0]").value("UPI")).andExpect(jsonPath("$.chosenPayment.method").value("UPI"));
    }

    @Test
    void cardOffersKeepTheBinUntilErasureAndAnyPaymentOffersStayAsBefore() throws Exception {
        live("HDFC10", new PromotionPayment(List.of(PaymentMethod.CARD), null, null, List.of("4386")));
        call("/redemptions", cart("HDFC10", Map.of("method", "CARD", "cardNetwork", "VISA", "cardBin", "411111")))
                .andExpect(jsonPath("$.code").value("PROMO_NOT_FOR_THIS_PAYMENT"));
        call("/redemptions", cart("HDFC10", Map.of("method", "CARD", "cardNetwork", "VISA", "cardBin", "438612"))).andExpect(status().isCreated());
        assertThat(jdbc.queryForObject("SELECT payment_card_bin FROM adv_promotions.redemption", String.class)).isEqualTo("438612");
        assertThat(service.export(aliceId).get("redemptionDetails").toString()).contains("438612");
        service.erase(aliceId);
        assertThat(jdbc.queryForList("SELECT payment_card_bin FROM adv_promotions.redemption", String.class)).containsOnlyNulls();

        JsonNode any = live("ANYPAY", null);
        String id = json.readTree(call("/redemptions", cart("ANYPAY", Map.of("method", "CARD", "cardBin", "411111"))).andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString()).get("id").asText();
        assertThat(jdbc.queryForObject("SELECT payment_card_bin FROM adv_promotions.redemption WHERE id = ?", String.class, UUID.fromString(id))).isNull();
        mvc.perform(get(INTERNAL + id + "/checkout-terms").param("personId", aliceId.toString()).header("X-Craves-Internal-Secret", PromotionsInternalIT.SECRET))
                .andExpect(status().isOk()).andExpect(jsonPath("$.paymentTerms").doesNotExist());
        assertThat(any.get("promotion").get("payment").get("methods")).isEmpty();
    }
}
