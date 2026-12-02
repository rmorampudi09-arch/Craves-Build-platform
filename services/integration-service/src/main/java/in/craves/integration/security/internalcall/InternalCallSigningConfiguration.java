package in.craves.integration.security.internalcall;

import java.io.IOException;
import java.net.URI;
import java.time.Clock;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.web.client.RestClientCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import org.springframework.http.HttpRequest;
import org.springframework.http.client.ClientHttpRequestExecution;
import org.springframework.http.client.ClientHttpRequestInterceptor;
import org.springframework.http.client.ClientHttpResponse;

/**
 * CH-03: signs this service's calls to other services' internal routes with its own key, alongside the
 * existing shared-secret header. Off until CRAVES_INTERNAL_AUTH_SERVICE_NAME and CRAVES_INTERNAL_AUTH_SIGNING_KEY are set.
 * A call whose URL matches {@code craves.internal-auth.audience-urls} also carries the audience (v2) signature.
 */
@Configuration(proxyBeanMethods = false)
public class InternalCallSigningConfiguration {
    private static final Logger LOGGER = LoggerFactory.getLogger(InternalCallSigningConfiguration.class);

    @Bean
    RestClientCustomizer internalCallSigning(Environment environment) {
        String caller = environment.getProperty("craves.internal-auth.service-name", "").trim();
        String key = environment.getProperty("craves.internal-auth.signing-key", "").trim();
        if (caller.isEmpty() || key.isEmpty()) {
            return builder -> { };
        }
        try {
            SigningInterceptor interceptor = new SigningInterceptor(caller, InternalCallSignature.decodeKey(key), Clock.systemUTC(),
                parseAudienceUrls(environment.getProperty("craves.internal-auth.audience-urls", "")));
            return builder -> builder.requestInterceptor(interceptor);
        } catch (IllegalArgumentException exception) {
            // A bad key must not stop the service: calls go out unsigned, as before, and the alert says why.
            LOGGER.error("CRAVES_ALERT alert=INTERNAL_CALL_CONFIG_INVALID setting=signing-key reason={}", exception.getMessage());
            return builder -> { };
        }
    }

    /** One base URL of another service: calls under it are for that service (the audience). */
    record AudienceUrl(String audience, String authority, String pathPrefix) {
    }

    /** {@code notification=https://host:8443,catalog=https://api.craves.in/api/v1/catalog}; blank URLs and bad entries are skipped. */
    static List<AudienceUrl> parseAudienceUrls(String spec) {
        List<AudienceUrl> urls = new ArrayList<>();
        for (String entry : spec == null ? new String[0] : spec.split(",")) {
            int separator = entry.indexOf('=');
            String url = separator < 0 ? "" : entry.substring(separator + 1).trim();
            if (url.isEmpty()) {
                continue;
            }
            try {
                URI uri = URI.create(url);
                String path = uri.getRawPath() == null ? "" : uri.getRawPath().replaceAll("/+$", "");
                urls.add(new AudienceUrl(entry.substring(0, separator).trim(), authority(uri), path));
            } catch (RuntimeException exception) {
                // A bad entry must not stop the service: those calls go out with the v1 signature only.
                LOGGER.error("CRAVES_ALERT alert=INTERNAL_CALL_CONFIG_INVALID setting=audience-urls audience={}",
                    entry.substring(0, separator).replaceAll("[^A-Za-z0-9-]", "?"));
            }
        }
        return urls;
    }

    private static String authority(URI uri) {
        int port = uri.getPort() >= 0 ? uri.getPort() : "http".equalsIgnoreCase(uri.getScheme()) ? 80 : 443;
        return uri.getHost().toLowerCase(Locale.ROOT) + ":" + port;
    }

    static final class SigningInterceptor implements ClientHttpRequestInterceptor {
        private final String caller;
        private final byte[] key;
        private final Clock clock;
        private final List<AudienceUrl> audienceUrls;

        SigningInterceptor(String caller, byte[] key, Clock clock, List<AudienceUrl> audienceUrls) {
            this.caller = caller;
            this.key = key;
            this.clock = clock;
            this.audienceUrls = List.copyOf(audienceUrls);
        }

        /** The service behind the longest matching base URL; null (v1 signature only) when unknown or ambiguous. */
        String audienceFor(URI uri) {
            if (uri.getHost() == null) {
                return null;
            }
            String authority = authority(uri);
            String path = uri.getRawPath() == null ? "" : uri.getRawPath();
            String best = null;
            int bestLength = -1;
            for (AudienceUrl candidate : audienceUrls) {
                String prefix = candidate.pathPrefix();
                if (!candidate.authority().equals(authority) || !(path.equals(prefix) || path.startsWith(prefix + "/"))) {
                    continue;
                }
                if (prefix.length() > bestLength) {
                    best = candidate.audience();
                    bestLength = prefix.length();
                } else if (prefix.length() == bestLength && !candidate.audience().equals(best)) {
                    best = null;
                }
            }
            return best;
        }

        @Override
        public ClientHttpResponse intercept(HttpRequest request, byte[] body, ClientHttpRequestExecution execution)
            throws IOException {
            URI uri = request.getURI();
            String path = uri.getRawPath();
            if (path != null && path.contains("/internal/")) {
                String pathAndQuery = uri.getRawQuery() == null ? path : path + "?" + uri.getRawQuery();
                InternalCallSignature.sign(
                    caller, key, audienceFor(uri), request.getMethod().name(), pathAndQuery, body, clock.instant(), UUID.randomUUID().toString()
                ).forEach(request.getHeaders()::set);
            }
            return execution.execute(request, body);
        }
    }
}
