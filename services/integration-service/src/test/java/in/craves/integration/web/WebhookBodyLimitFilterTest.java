package in.craves.integration.web;

import static org.assertj.core.api.Assertions.assertThat;

import jakarta.servlet.http.HttpServletRequestWrapper;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

class WebhookBodyLimitFilterTest {
    final WebhookBodyLimitFilter filter = new WebhookBodyLimitFilter();

    @Test
    void aWebhookBodyDeclaredOverOneMebibyteIsRefusedBeforeItIsRead() throws Exception {
        for (String path : new String[] {"/api/v1/webhooks/delivery/borzo", "/api/v1/webhooks/delivery/pidge",
            "/api/v1/payments/webhooks/razorpay", "/api/v1/webhooks/delivery/%62orzo"}) {
            assertThat(declared(path, WebhookBodyLimitFilter.MAX_BODY_BYTES + 1L)).as(path).isEqualTo(413);
            assertThat(declared(path, WebhookBodyLimitFilter.MAX_BODY_BYTES)).as(path).isEqualTo(200);
        }
        assertThat(declared("/api/v1/rider/payout-account", WebhookBodyLimitFilter.MAX_BODY_BYTES + 1L)).isEqualTo(200);
    }

    @Test
    void aWebhookWithNoDeclaredLengthIsReadUpToTheCapAndStillReachesTheHandler() throws Exception {
        MockFilterChain chain = new MockFilterChain();
        assertThat(undeclared(new byte[] {'{', '}'}, chain)).isEqualTo(200);
        assertThat(chain.getRequest().getInputStream().readAllBytes()).containsExactly('{', '}');
        assertThat(undeclared(new byte[WebhookBodyLimitFilter.MAX_BODY_BYTES + 1], new MockFilterChain())).isEqualTo(413);
    }

    /** 200 when the request reached the chain; a declared length is all the filter may look at. */
    private int declared(String path, long length) throws Exception {
        MockHttpServletResponse response = new MockHttpServletResponse();
        MockFilterChain chain = new MockFilterChain();
        filter.doFilter(new HttpServletRequestWrapper(new MockHttpServletRequest("POST", path)) {
            @Override
            public long getContentLengthLong() {
                return length;
            }

            @Override
            public jakarta.servlet.ServletInputStream getInputStream() {
                throw new AssertionError("the body must not be read");
            }
        }, response, chain);
        assertThat(chain.getRequest() != null).isEqualTo(response.getStatus() == 200);
        return response.getStatus();
    }

    private int undeclared(byte[] body, MockFilterChain chain) throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest("POST", "/api/v1/webhooks/delivery/borzo");
        request.setContent(body);
        MockHttpServletResponse response = new MockHttpServletResponse();
        filter.doFilter(new HttpServletRequestWrapper(request) {
            @Override
            public long getContentLengthLong() {
                return -1;
            }
        }, response, chain);
        return response.getStatus();
    }
}
