package in.craves.order.advanced;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import in.craves.order.security.CravesJwtAuthenticationFilter;
import in.craves.order.security.CravesPrincipal;
import in.craves.order.security.JwtVerifier;
import in.craves.order.security.SecurityConfig;
import in.craves.order.web.OrderApiExceptionHandler;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockServletContext;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.support.AnnotationConfigWebApplicationContext;
import org.springframework.web.servlet.config.annotation.EnableWebMvc;

/** The party-order route behind the real security chain: signed-in people only, and refused while the switch is off. */
class PartyOrderCheckoutControllerSecurityTest {
    @Configuration
    @EnableWebMvc
    @EnableWebSecurity
    static class Web { }

    private final CravesPrincipal customer = new CravesPrincipal(UUID.randomUUID(), "", Set.of("CUSTOMER"));
    private final UUID party = UUID.randomUUID();
    private final UUID address = UUID.randomUUID();
    private final PartyOrderCheckout service = mock(PartyOrderCheckout.class);
    private AnnotationConfigWebApplicationContext context;

    private MockMvc mvc(boolean switchedOn) {
        JwtVerifier verifier = mock(JwtVerifier.class);
        when(verifier.verify("good")).thenReturn(customer);
        when(verifier.verify("bad")).thenThrow(new IllegalArgumentException("bad token"));
        context = new AnnotationConfigWebApplicationContext();
        context.setServletContext(new MockServletContext());
        context.register(Web.class, SecurityConfig.class, PartyOrderCheckoutController.class, OrderApiExceptionHandler.class);
        context.addBeanFactoryPostProcessor(beans -> {
            beans.registerSingleton("jwtFilter", new CravesJwtAuthenticationFilter(verifier));
            if (switchedOn) beans.registerSingleton("partyOrders", service);
        });
        context.refresh();
        return MockMvcBuilders.webAppContextSetup(context).apply(springSecurity()).build();
    }

    @AfterEach
    void close() {
        if (context != null) context.close();
    }

    @Test
    void onlyASignedInPersonReachesItAndTheirIdentityComesFromTheToken() throws Exception {
        MockMvc mvc = mvc(true);
        String body = "{\"deliveryAddressId\":\"" + address + "\",\"chefNote\":\"Less salt\",\"totalPaise\":1}";
        mvc.perform(post("/api/v1/checkout/party-orders/" + party).contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/v1/checkout/party-orders/" + party).header("Authorization", "Bearer bad").contentType(MediaType.APPLICATION_JSON).content(body))
            .andExpect(status().isUnauthorized());
        verifyNoInteractions(service);
        mvc.perform(post("/api/v1/checkout/party-orders/" + party).header("Authorization", "Bearer good").contentType(MediaType.APPLICATION_JSON)
            .content("{\"chefNote\":\"no address\"}")).andExpect(status().isBadRequest());
        verifyNoInteractions(service);
        mvc.perform(post("/api/v1/checkout/party-orders/" + party).header("Authorization", "Bearer good").contentType(MediaType.APPLICATION_JSON).content(body))
            .andExpect(status().isOk());
        verify(service).place(any(CravesPrincipal.class), eq(party), eq(address), eq("Less salt"));
    }

    @Test
    void switchedOffItIsRefusedNotIgnored() throws Exception {
        mvc(false).perform(post("/api/v1/checkout/party-orders/" + party).header("Authorization", "Bearer good").contentType(MediaType.APPLICATION_JSON)
                .content("{\"deliveryAddressId\":\"" + address + "\"}"))
            .andExpect(status().isConflict()).andExpect(jsonPath("$.error").value("PARTY_ORDERS_NOT_ENABLED"));
    }
}
