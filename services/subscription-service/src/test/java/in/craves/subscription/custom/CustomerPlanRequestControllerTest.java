package in.craves.subscription.custom;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import in.craves.subscription.config.SecurityConfig;
import in.craves.subscription.security.CravesJwtAuthenticationFilter;
import in.craves.subscription.security.CurrentUser;
import in.craves.subscription.security.JwtVerifier;
import in.craves.subscription.custom.CustomPlanModels.PlanRequestResponse;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import org.springframework.http.MediaType;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest(CustomerPlanRequestController.class)
@Import({SecurityConfig.class, CravesJwtAuthenticationFilter.class, CustomPlanProperties.class})
class CustomerPlanRequestControllerTest {
    // Unsigned stand-in: the verifier is mocked, but the admin-session interceptor still decodes the roles claim of a three-part token.
    private static final String TOKEN = "e30." + Base64.getUrlEncoder().withoutPadding()
        .encodeToString("{\"roles\":[\"CUSTOMER\"]}".getBytes(StandardCharsets.UTF_8)) + ".signature";
    private static final CurrentUser CUSTOMER = new CurrentUser(
        UUID.fromString("77777777-7777-4777-8777-777777777777"), "firebase-customer", "+919999999999", List.of("CUSTOMER")
    );
    private static final String PATH = "/api/v1/subscriptions/plan-requests/config";

    @Autowired
    private MockMvc mockMvc;

    @MockBean
    private JwtVerifier jwtVerifier;

    @MockBean
    private CustomPlanRequestService service;

    @Autowired
    private CustomPlanProperties properties;

    @BeforeEach
    void signedInCustomer() {
        when(jwtVerifier.verify(TOKEN)).thenReturn(CUSTOMER);
        properties.setEnabled(true);
    }

    @Test
    void configIsServedWhenSwitchIsOff() throws Exception {
        properties.setEnabled(false);
        mockMvc.perform(get(PATH).header("Authorization", "Bearer " + TOKEN))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.enabled").value(false))
            .andExpect(jsonPath("$.chefAnswerHours").value(24))
            .andExpect(jsonPath("$.customerAnswerHours").value(24))
            .andExpect(jsonPath("$.payHours").value(24));
    }

    @Test
    void createNeedsAnIdempotencyKey() throws Exception {
        mockMvc.perform(post("/api/v1/subscriptions/plan-requests").header("Authorization", "Bearer " + TOKEN)
                .contentType(MediaType.APPLICATION_JSON).content("{}"))
            .andExpect(status().isBadRequest());
    }

    @Test
    void createPassesTheBodyToTheService() throws Exception {
        UUID id = UUID.randomUUID();
        when(service.create(any(), eq("key-12345678"), any())).thenReturn(new PlanRequestResponse(id, "WAITING", null,
            "WEEKLY", 1, UUID.randomUUID(), null, new BigDecimal("320.00"), new BigDecimal("320.00"), "INR", Instant.now(), List.of()));
        mockMvc.perform(post("/api/v1/subscriptions/plan-requests").header("Authorization", "Bearer " + TOKEN)
                .header("Idempotency-Key", "key-12345678").contentType(MediaType.APPLICATION_JSON)
                .content("{\"deliveryAddressId\":\"" + UUID.randomUUID() + "\",\"billingPeriod\":\"WEEKLY\",\"meals\":[]}"))
            .andExpect(status().isCreated())
            .andExpect(jsonPath("$.status").value("WAITING"));
    }

    @Test
    void eligibleChefsNeedsAllThreeParameters() throws Exception {
        mockMvc.perform(get("/api/v1/subscriptions/plan-requests/eligible-chefs").param("addressId", UUID.randomUUID().toString())
                .header("Authorization", "Bearer " + TOKEN))
            .andExpect(status().isBadRequest());
    }

    @Test
    void configNeedsASignedInUser() throws Exception {
        mockMvc.perform(get(PATH)).andExpect(status().isUnauthorized());
    }

    @Test
    void switchOffWinsOverMissingParameters() throws Exception {
        properties.setEnabled(false);
        mockMvc.perform(post("/api/v1/subscriptions/plan-requests").header("Authorization", "Bearer " + TOKEN)
                .contentType(MediaType.APPLICATION_JSON).content("{}"))
            .andExpect(status().isNotFound())
            .andExpect(jsonPath("$.code").value("CUSTOM_PLANS_DISABLED"));
        mockMvc.perform(get("/api/v1/subscriptions/plan-requests/eligible-chefs").header("Authorization", "Bearer " + TOKEN))
            .andExpect(status().isNotFound())
            .andExpect(jsonPath("$.code").value("CUSTOM_PLANS_DISABLED"));
    }
}
