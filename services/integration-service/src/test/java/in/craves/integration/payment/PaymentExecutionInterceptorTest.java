package in.craves.integration.payment;

import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;

import in.craves.integration.config.PaymentProviderProperties;
import in.craves.integration.config.PaymentRoutingProperties;
import in.craves.integration.config.RazorpayProviderProperties;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.server.ResponseStatusException;

class PaymentExecutionInterceptorTest {
    // Mocks answer false: Cashfree routing, production execution switched off.
    private final PaymentExecutionInterceptor interceptor = new PaymentExecutionInterceptor(
        mock(PaymentProviderProperties.class), mock(PaymentRoutingProperties.class), mock(RazorpayProviderProperties.class));

    private boolean handle(String method, String uri) {
        return interceptor.preHandle(new MockHttpServletRequest(method, uri), new MockHttpServletResponse(), mock(HandlerMethod.class));
    }

    @Test
    void percentEncodedPathDoesNotSkipTheSwitch() {
        assertThrows(ResponseStatusException.class, () -> handle("POST", "/api/v1/payments/orders"));
        assertThrows(ResponseStatusException.class, () -> handle("POST", "/api/v1/payments/%6Frders"));
        assertTrue(handle("GET", "/api/v1/payments/orders"));
    }
}
