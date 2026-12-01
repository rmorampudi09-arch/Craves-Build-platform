package in.craves.auth.centralotp;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.fail;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

class CentralOtpRequestLimitTest {
    @Test
    void percentEncodedPathKeepsTheBodySizeCap() throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest("POST", "/api/v1/auth/%6Ftp/send");
        request.setContent(new byte[2000]);
        MockHttpServletResponse response = new MockHttpServletResponse();
        new CentralOtpRequestLimit().doFilter(request, response, (req, res) -> fail("Oversized OTP request reached the handler"));
        assertEquals(413, response.getStatus());
    }
}
