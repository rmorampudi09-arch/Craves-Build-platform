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
    void aWebhookBodyOverOneMebibyteOrChunkedWithoutALengthIsRefusedBeforeItIsRead() throws Exception {
        for (String path : new String[] {"/api/v1/webhooks/delivery/borzo", "/api/v1/webhooks/delivery/pidge",
            "/api/v1/payments/webhooks/razorpay", "/api/v1/webhooks/delivery/%62orzo"}) {
            assertThat(status(path, WebhookBodyLimitFilter.MAX_BODY_BYTES + 1L, false)).as(path).isEqualTo(413);
            assertThat(status(path, -1, true)).as(path + " chunked").isEqualTo(413);
            assertThat(status(path, WebhookBodyLimitFilter.MAX_BODY_BYTES, false)).as(path).isEqualTo(200);
        }
        assertThat(status("/api/v1/payments/webhooks/cashfree", -1, true)).as("Cashfree caps its own payload").isEqualTo(200);
        assertThat(status("/api/v1/rider/payout-account", WebhookBodyLimitFilter.MAX_BODY_BYTES + 1L, false)).isEqualTo(200);
    }

    /** 200 when the request reached the chain; the declared length is all the filter may look at. */
    private int status(String path, long length, boolean chunked) throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest("POST", path);
        if (chunked) {
            request.addHeader("Transfer-Encoding", "chunked");
        }
        MockHttpServletResponse response = new MockHttpServletResponse();
        MockFilterChain chain = new MockFilterChain();
        filter.doFilter(new HttpServletRequestWrapper(request) {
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
}
