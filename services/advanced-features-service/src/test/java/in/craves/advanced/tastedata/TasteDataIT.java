package in.craves.advanced.tastedata;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import static org.assertj.core.api.Assertions.assertThat;

import in.craves.advanced.support.IntegrationTestBase;
import java.time.Duration;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;

class TasteDataIT extends IntegrationTestBase {
    @Autowired
    JdbcTemplate jdbc;

    @Test
    void exportShowsEverythingAndEraseRemovesIt() throws Exception {
        UUID person = UUID.randomUUID();
        String me = bearer(person, "CUSTOMER");
        mvc.perform(post("/api/v1/advanced/food-lists").header("Authorization", me).header("Idempotency-Key", "taste-data-erase-01")
                .contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"Mine\"}")).andExpect(status().isCreated());
        mvc.perform(put("/api/v1/advanced/my-taste-data/consent").header("Authorization", me).contentType(MediaType.APPLICATION_JSON)
                .content("{\"personalization\":true,\"productAnalytics\":false}")).andExpect(status().isOk())
                .andExpect(jsonPath("$.personalization").value(true));

        mvc.perform(get("/api/v1/advanced/my-taste-data/export").header("Authorization", me))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$['food-lists'].foodLists[0].name").value("Mine"))
                .andExpect(jsonPath("$.consent.personalization").value(true))
                .andExpect(jsonPath("$['group-orders'].groupOrders.length()").value(0));

        mvc.perform(delete("/api/v1/advanced/my-taste-data").header("Authorization", me)).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("CONFIRMATION_REQUIRED"));
        mvc.perform(delete("/api/v1/advanced/my-taste-data").header("Authorization", me).header("X-Confirm-Erase", "ERASE"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.recordsErased").value(2));
        mvc.perform(get("/api/v1/advanced/food-lists").header("Authorization", me)).andExpect(jsonPath("$.length()").value(0));
        mvc.perform(get("/api/v1/advanced/my-taste-data/consent").header("Authorization", me)).andExpect(jsonPath("$.personalization").value(false));
        // The stored reply of the keyed request (it holds the list's name) is erased too.
        assertThat(jdbc.queryForObject("SELECT count(*) FROM adv_platform.idempotency_record WHERE actor_id = ?", Integer.class, person)).isZero();
    }

    @Test
    void eraseIsRefusedWithinADayOfTheLastOneSoLimitsCannotBeResetInALoop() throws Exception {
        UUID person = UUID.randomUUID();
        mvc.perform(delete("/api/v1/advanced/my-taste-data").header("Authorization", bearer(person, "CUSTOMER")).header("X-Confirm-Erase", "ERASE"))
                .andExpect(status().isOk());
        CLOCK.advance(Duration.ofHours(23));
        String me = bearer(person, "CUSTOMER"); // a fresh token: the first one has expired by now
        mvc.perform(delete("/api/v1/advanced/my-taste-data").header("Authorization", me).header("X-Confirm-Erase", "ERASE"))
                .andExpect(status().isTooManyRequests()).andExpect(jsonPath("$.code").value("ERASE_RECENTLY_DONE"));
        // Someone else is unaffected, and a day after the first erase it works again.
        mvc.perform(delete("/api/v1/advanced/my-taste-data").header("Authorization", bearer(UUID.randomUUID(), "CUSTOMER")).header("X-Confirm-Erase", "ERASE"))
                .andExpect(status().isOk());
        CLOCK.advance(Duration.ofHours(1));
        mvc.perform(delete("/api/v1/advanced/my-taste-data").header("Authorization", bearer(person, "CUSTOMER")).header("X-Confirm-Erase", "ERASE")).andExpect(status().isOk());
    }
}
