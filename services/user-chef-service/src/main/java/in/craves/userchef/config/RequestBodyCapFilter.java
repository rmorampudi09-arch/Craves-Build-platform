package in.craves.userchef.config;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.Map;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.web.util.UrlPathHelper;

/** Routes anyone can call that read their whole body into memory: an oversized body is refused before it is read. */
@Component
public class RequestBodyCapFilter extends OncePerRequestFilter {
    static final Map<String, Integer> CAPS = Map.of(
        // SupportChatController allows 20 messages of 2000 chars; a char is at most 6 bytes as a JSON \\uXXXX escape.
        "/api/v1/support/chat/guest", 256 * 1024,
        // InternalBankApplicantController accepts at most 2048 signed bytes.
        "/internal/v1/chef-bank/identity", 2048);

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
        throws ServletException, IOException {
        // The decoded path, as Spring MVC matches it: an encoded character must not step around the cap.
        Integer cap = CAPS.get(UrlPathHelper.defaultInstance.getPathWithinApplication(request));
        long length = request.getContentLengthLong();
        // No Content-Length is a chunked body of unknown size: refused too.
        if (cap != null && "POST".equals(request.getMethod()) && (length < 0 || length > cap)) {
            response.setStatus(HttpServletResponse.SC_REQUEST_ENTITY_TOO_LARGE);
            response.setContentType("application/json");
            response.getWriter().write("{\"code\":\"REQUEST_TOO_LARGE\"}");
            return;
        }
        chain.doFilter(request, response);
    }
}
