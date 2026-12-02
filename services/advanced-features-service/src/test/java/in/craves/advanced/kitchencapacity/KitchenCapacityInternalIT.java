package in.craves.advanced.kitchencapacity;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import in.craves.advanced.platform.clients.CatalogGateway.MenuItem;
import in.craves.advanced.support.IntegrationTestBase;
import java.time.Duration;
import java.time.ZoneId;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.ResultActions;

/** M24b internal bind/confirm/release of portion holds; same properties as PromotionsInternalIT so they share one Spring context. */
@TestPropertySource(properties = {
        "craves.internal.service-secret=" + KitchenCapacityInternalIT.SECRET,
        "CRAVES_ADV_TASTE_MEMORY_ENABLED=false",
        "CRAVES_ADV_PARTNER_OFFERS_ENABLED=false"})
class KitchenCapacityInternalIT extends IntegrationTestBase {
    static final String SECRET = "test-internal-secret-0123456789"; // same as PromotionsInternalIT and AccountErasureIT
    static final String BASE = "/api/v1/advanced/kitchen-capacity";
    static final String INTERNAL = "/internal/v1/kitchen-capacity/holds/";
    @Autowired
    ObjectMapper json;
    MenuItem biryani;
    String chef;
    UUID alice;
    UUID bob;
    String batch;

    @BeforeEach
    void batch() throws Exception {
        UUID kitchen = UUID.randomUUID();
        biryani = CATALOG.add(kitchen, "Chicken dum biryani", 32000);
        chef = bearer(UUID.randomUUID(), "CUSTOMER", "CHEF");
        CATALOG.chefKitchens.put(chef.substring("Bearer ".length()), kitchen);
        alice = UUID.randomUUID();
        bob = UUID.randomUUID();
        String body = "{\"menuItemId\":\"" + biryani.id() + "\",\"serviceDate\":\"" + CLOCK.instant().atZone(ZoneId.of("Asia/Kolkata")).toLocalDate()
                + "\",\"portions\":3}";
        batch = json.readTree(mvc.perform(post(BASE + "/chef/batches").header("Authorization", chef).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString()).get("id").asText();
    }

    String hold(UUID person, int portions) throws Exception {
        return json.readTree(mvc.perform(post(BASE + "/batches/" + batch + "/holds").header("Authorization", bearer(person, "CUSTOMER"))
                .contentType(MediaType.APPLICATION_JSON).content("{\"portions\":" + portions + "}")).andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString()).get("id").asText();
    }

    ResultActions internal(String hold, String action, String secret, Map<String, Object> body) throws Exception {
        var request = post(INTERNAL + hold + "/" + action).contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body));
        if (secret != null) request.header("X-Craves-Internal-Secret", secret);
        return mvc.perform(request);
    }

    Map<String, Object> bind(UUID person, UUID order, int maxPortions) {
        return Map.of("personId", person, "orderId", order, "menuItemId", biryani.id(), "maxPortions", maxPortions, "holdMinutes", 40);
    }

    void remaining(int portions) throws Exception {
        mvc.perform(get(BASE + "/menu-items/" + biryani.id() + "/batches")).andExpect(status().isOk()).andExpect(jsonPath("$[0].remaining").value(portions));
    }

    @Test
    void aCheckoutBindsTheHoldAndOnlyItsPaidOrderConfirmsItOnce() throws Exception {
        String hold = hold(alice, 2);
        UUID order = UUID.randomUUID();
        internal(hold, "bind", null, bind(alice, order, 2)).andExpect(status().isUnauthorized());
        internal(hold, "bind", "wrong", bind(alice, order, 2)).andExpect(status().isUnauthorized());
        mvc.perform(post(INTERNAL + hold + "/confirm").header("Authorization", bearer(alice, "CUSTOMER")).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("personId", alice, "orderId", order)))).andExpect(status().isUnauthorized());
        // Another person's hold answers like a missing one; the dish and the ordered quantity must fit.
        internal(hold, "bind", SECRET, bind(bob, order, 2)).andExpect(status().isNotFound());
        internal(hold, "bind", SECRET, bind(alice, order, 1)).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("HOLD_EXCEEDS_ORDER"));
        // Never bound: nothing to confirm, however valid the secret.
        internal(hold, "confirm", SECRET, Map.of("personId", alice, "orderId", order)).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("HOLD_NOT_BOUND"));
        internal(hold, "bind", SECRET, bind(alice, order, 2)).andExpect(status().isOk()).andExpect(jsonPath("$.status").value("HELD"))
                .andExpect(jsonPath("$.orderId").value(order.toString()));
        internal(hold, "bind", SECRET, bind(alice, order, 2)).andExpect(status().isOk());
        internal(hold, "bind", SECRET, bind(alice, UUID.randomUUID(), 2)).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("HOLD_BOUND"));
        // Reserved for a checkout: the customer cannot give it back (the order could then be paid without its portions).
        mvc.perform(delete(BASE + "/holds/" + hold).header("Authorization", bearer(alice, "CUSTOMER"))).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("HOLD_BOUND"));
        // Still held past the customer's own 10 minutes, for as long as the checkout may be paid.
        CLOCK.advance(Duration.ofMinutes(25));
        remaining(1);
        internal(hold, "confirm", SECRET, Map.of("personId", alice, "orderId", UUID.randomUUID())).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("HOLD_NOT_BOUND"));
        internal(hold, "confirm", SECRET, Map.of("personId", alice, "orderId", order)).andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("CONFIRMED")).andExpect(jsonPath("$.orderId").value(order.toString()));
        internal(hold, "confirm", SECRET, Map.of("personId", alice, "orderId", order)).andExpect(status().isOk());
        internal(hold, "release", SECRET, Map.of("personId", alice, "orderId", order)).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("HOLD_CONFIRMED"));
        remaining(1);
    }

    @Test
    void anUnpaidOrCancelledCheckoutGivesItsHoldBack() throws Exception {
        String hold = hold(alice, 3);
        UUID order = UUID.randomUUID();
        // Not bound (the bind never arrived): the customer's own hold is left alone.
        internal(hold, "release", SECRET, Map.of("personId", alice, "orderId", order)).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("HOLD_NOT_BOUND"));
        internal(hold, "bind", SECRET, bind(alice, order, 3)).andExpect(status().isOk());
        remaining(0);
        internal(hold, "release", SECRET, Map.of("personId", bob, "orderId", order)).andExpect(status().isNotFound());
        internal(hold, "release", SECRET, Map.of("personId", alice, "orderId", order)).andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("RELEASED"));
        internal(hold, "release", SECRET, Map.of("personId", alice, "orderId", order)).andExpect(status().isOk());
        remaining(3);
        internal(hold, "confirm", SECRET, Map.of("personId", alice, "orderId", order)).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("HOLD_RELEASED"));
    }

    @Test
    void aBoundHoldPaidAfterItLapsedIsNotConfirmed() throws Exception {
        String hold = hold(alice, 1);
        UUID order = UUID.randomUUID();
        internal(hold, "bind", SECRET, bind(alice, order, 1)).andExpect(status().isOk());
        CLOCK.advance(Duration.ofMinutes(41));
        internal(hold, "confirm", SECRET, Map.of("personId", alice, "orderId", order)).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("HOLD_EXPIRED"));
    }

    /** The checkout switch is off in this context: the public confirm keeps working as before. */
    @Test
    void withTheCheckoutSwitchOffTheCustomerStillConfirmsTheirOwnHold() throws Exception {
        String hold = hold(alice, 1);
        UUID order = UUID.randomUUID();
        mvc.perform(post(BASE + "/holds/" + hold + "/confirm").header("Authorization", bearer(alice, "CUSTOMER")).contentType(MediaType.APPLICATION_JSON)
                .content("{\"orderId\":\"" + order + "\"}")).andExpect(status().isOk()).andExpect(jsonPath("$.status").value("CONFIRMED"));
    }
}
