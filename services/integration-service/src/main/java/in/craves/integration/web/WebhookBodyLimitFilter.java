package in.craves.integration.web;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.web.util.UrlPathHelper;

/**
 * Courier and payment webhooks are read whole before their signature is checked, so anyone could make the service buffer
 * any amount. A body declared over 1 MiB, or sent chunked with no declared length, is refused (413) before it is read.
 * Cashfree's webhook caps its own payload and is left alone.
 */
@Component
public class WebhookBodyLimitFilter extends OncePerRequestFilter {
    static final int MAX_BODY_BYTES = 1024 * 1024;

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        // Decoded, as MVC routes it, so an encoded path cannot dodge the limit.
        String path = UrlPathHelper.defaultInstance.getPathWithinApplication(request);
        return !path.startsWith("/api/v1/webhooks/") && !path.equals("/api/v1/payments/webhooks/razorpay");
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
        throws ServletException, IOException {
        long length = request.getContentLengthLong();
        if (length > MAX_BODY_BYTES || (length < 0 && request.getHeader("Transfer-Encoding") != null)) {
            response.setStatus(413);
            response.setContentType("application/json");
            response.getWriter().write("{\"code\":\"PAYLOAD_TOO_LARGE\",\"message\":\"Webhook body is too large\"}");
            return;
        }
        chain.doFilter(request, response);
    }
}
