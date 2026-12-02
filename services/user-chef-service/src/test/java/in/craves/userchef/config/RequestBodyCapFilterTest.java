package in.craves.userchef.config;

import static org.junit.jupiter.api.Assertions.assertEquals;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

class RequestBodyCapFilterTest {
    private static final String GUEST = "/api/v1/support/chat/guest";
    private static final String BANK = "/internal/v1/chef-bank/identity";

    /** The status, or 0 when the request reached the controller. */
    private static int post(String uri, Integer bytes) throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest("POST", uri);
        if (bytes != null) {
            request.setContent(new byte[bytes]);
        }
        MockHttpServletResponse response = new MockHttpServletResponse();
        MockFilterChain chain = new MockFilterChain();
        new RequestBodyCapFilter().doFilter(request, response, chain);
        return chain.getRequest() == null ? response.getStatus() : 0;
    }

    @Test
    void refusesAnOversizedBody() throws Exception {
        assertEquals(413, post(GUEST, 256 * 1024 + 1));
        assertEquals(413, post("/api/v1/support/chat/%67uest", 256 * 1024 + 1), "an encoded path is the same route");
        assertEquals(413, post(BANK, 2049));
    }

    @Test
    void passesBodiesWithinTheCapAndOtherRoutes() throws Exception {
        assertEquals(0, post(GUEST, 256 * 1024));
        assertEquals(0, post(BANK, 2048));
        assertEquals(0, post("/api/v1/support/chat", 1024 * 1024));
    }

    @Test
    void aBodyWithNoDeclaredLengthIsReadUpToTheCap() throws Exception {
        assertEquals(0, unsized(new byte[] {'{', '}'}), "a small chunked body still reaches the controller");
        assertEquals(413, unsized(new byte[256 * 1024 + 1]));
    }

    private static int unsized(byte[] body) throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest("POST", GUEST);
        request.setContent(body);
        MockHttpServletResponse response = new MockHttpServletResponse();
        MockFilterChain chain = new MockFilterChain();
        new RequestBodyCapFilter().doFilter(new jakarta.servlet.http.HttpServletRequestWrapper(request) {
            @Override
            public long getContentLengthLong() {
                return -1;
            }
        }, response, chain);
        if (chain.getRequest() == null) return response.getStatus();
        assertEquals(body.length, chain.getRequest().getInputStream().readAllBytes().length);
        return 0;
    }
}
