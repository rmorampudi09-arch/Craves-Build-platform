package in.craves.subscription.custom;

import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import in.craves.subscription.config.SecurityConfig;
import in.craves.subscription.security.CravesJwtAuthenticationFilter;
import in.craves.subscription.security.CurrentUser;
import in.craves.subscription.security.JwtVerifier;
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

    @BeforeEach
    void signedInCustomer() {
        when(jwtVerifier.verify(TOKEN)).thenReturn(CUSTOMER);
    }

    @Test
    void configIsServedWhenSwitchIsOff() throws Exception {
        mockMvc.perform(get(PATH).header("Authorization", "Bearer " + TOKEN))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.enabled").value(false))
            .andExpect(jsonPath("$.chefAnswerHours").value(24))
            .andExpect(jsonPath("$.customerAnswerHours").value(24))
            .andExpect(jsonPath("$.payHours").value(24));
    }

    @Test
    void configNeedsASignedInUser() throws Exception {
        mockMvc.perform(get(PATH)).andExpect(status().isUnauthorized());
    }
}
