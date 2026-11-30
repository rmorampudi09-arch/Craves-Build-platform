package in.craves.subscription.custom;

import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import in.craves.subscription.config.SecurityConfig;
import in.craves.subscription.custom.CustomPlanModels.ChefPlanRequestResponse;
import in.craves.subscription.security.CravesJwtAuthenticationFilter;
import in.craves.subscription.security.CurrentUser;
import in.craves.subscription.security.JwtVerifier;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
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

@WebMvcTest(ChefPlanRequestController.class)
@Import({SecurityConfig.class, CravesJwtAuthenticationFilter.class, CustomPlanProperties.class})
class ChefPlanRequestControllerTest {
    // Unsigned stand-in: the verifier is mocked, but the admin-session interceptor still decodes the roles claim of a three-part token.
    private static final String TOKEN = "e30." + Base64.getUrlEncoder().withoutPadding()
        .encodeToString("{\"roles\":[\"CHEF\"]}".getBytes(StandardCharsets.UTF_8)) + ".signature";
    private static final CurrentUser CHEF = new CurrentUser(
        UUID.fromString("88888888-8888-4888-8888-888888888888"), "firebase-chef", "+919999999998", List.of("CHEF"));

    @Autowired
    private MockMvc mockMvc;

    @MockBean
    private JwtVerifier jwtVerifier;

    @MockBean
    private CustomPlanChefService service;

    @BeforeEach
    void signedInChef() {
        when(jwtVerifier.verify(TOKEN)).thenReturn(CHEF);
    }

    @Test
    void routesNeedASignedInUser() throws Exception {
        mockMvc.perform(get("/api/v1/chef/plan-requests")).andExpect(status().isUnauthorized());
        mockMvc.perform(post("/api/v1/chef/plan-requests/" + UUID.randomUUID() + "/meals/" + UUID.randomUUID() + "/accept"))
            .andExpect(status().isUnauthorized());
    }

    @Test
    void acceptPassesTheIdsThrough() throws Exception {
        UUID requestId = UUID.randomUUID();
        UUID mealId = UUID.randomUUID();
        when(service.accept(requestId, mealId, CHEF)).thenReturn(new ChefPlanRequestResponse(requestId, "WAITING_OTHERS",
            "WAITING", "Asha", "Indiranagar", "WEEKLY", 1, new BigDecimal("200.00"), new BigDecimal("200.00"), null,
            List.of(), List.of()));
        mockMvc.perform(post("/api/v1/chef/plan-requests/" + requestId + "/meals/" + mealId + "/accept")
                .header("Authorization", "Bearer " + TOKEN))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.bucket").value("WAITING_OTHERS"));
    }
}
