package in.craves.advanced.platform.clients;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import in.craves.advanced.platform.web.ApiProblem;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.slf4j.MDC;

/** Small bounded HTTP client for Craves APIs and Azure: short timeouts, no redirects, capped bodies, bounded concurrency; logs nothing. */
public final class GatewayHttp {
    public record Reply(int status, JsonNode body) { }

    private static final int MAX_BODY = 2 * 1024 * 1024;
    private static final Duration DEADLINE = Duration.ofSeconds(5);
    private final HttpClient client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2))
            .followRedirects(HttpClient.Redirect.NEVER).build();
    private final Semaphore permits = new Semaphore(32);
    private final ObjectMapper json;
    private final String origin;
    private final String unavailableCode;
    private final Duration deadline;
    private final int maxBody;

    GatewayHttp(ObjectMapper json, String origin, String unavailableCode) {
        this(json, origin, unavailableCode, DEADLINE, MAX_BODY);
    }

    public GatewayHttp(ObjectMapper json, String origin, String unavailableCode, Duration deadline, int maxBody) {
        this.json = json;
        this.origin = origin;
        this.unavailableCode = unavailableCode;
        this.deadline = deadline;
        this.maxBody = maxBody;
    }

    /** HTTPS without credentials or fragment; plain http only for a local test server. Null when the address is not usable. */
    public static URI endpoint(String url) {
        if (url == null || url.isBlank()) return null;
        try {
            URI uri = URI.create(url.strip());
            boolean local = "http".equals(uri.getScheme()) && ("localhost".equals(uri.getHost()) || "127.0.0.1".equals(uri.getHost()));
            if (!("https".equals(uri.getScheme()) || local) || uri.getHost() == null || uri.getUserInfo() != null || uri.getFragment() != null) {
                return null;
            }
            return uri;
        } catch (IllegalArgumentException ex) {
            return null;
        }
    }

    /** {@link #endpoint} without a path or query, as "https://host"; null when it has one or is not usable. */
    public static String origin(String url) {
        URI uri = endpoint(url);
        if (uri == null || uri.getRawQuery() != null || !(uri.getRawPath().isEmpty() || "/".equals(uri.getRawPath()))) return null;
        return uri.getScheme() + "://" + uri.getRawAuthority();
    }

    /** Printable ASCII only, so a key pasted with a space or line break cannot break the request. */
    public static boolean usableKey(String key) {
        return key != null && !key.isEmpty() && key.chars().noneMatch(c -> c < 0x21 || c > 0x7e);
    }

    Reply send(String method, String path, String bearer, Object body) {
        return call(method, path, bearer == null ? Map.of() : Map.of("Authorization", "Bearer " + bearer), body);
    }

    public Reply call(String method, String path, Map<String, String> headers, Object body) {
        if (!permits.tryAcquire()) throw unavailable();
        CompletableFuture<HttpResponse<byte[]>> call = null;
        try {
            HttpRequest.Builder request = HttpRequest.newBuilder(URI.create(origin + path)).timeout(deadline)
                    .header("Accept", "application/json");
            String correlation = MDC.get("correlationId");
            if (correlation != null) request.header("X-Correlation-ID", correlation);
            headers.forEach(request::header);
            if (body != null) {
                request.header("Content-Type", "application/json")
                        .method(method, HttpRequest.BodyPublishers.ofByteArray(json.writeValueAsBytes(body)));
            } else {
                request.method(method, HttpRequest.BodyPublishers.noBody());
            }
            // The request timeout covers only the headers; this deadline covers the whole answer, body included.
            call = client.sendAsync(request.build(), CappedBody.handler(maxBody));
            HttpResponse<byte[]> response = call.get(deadline.toMillis(), TimeUnit.MILLISECONDS);
            if (response.body() == null) throw unavailable();
            JsonNode parsed = response.body().length == 0 ? null : json.readTree(response.body());
            return new Reply(response.statusCode(), parsed);
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw unavailable();
        } catch (IOException | ExecutionException | TimeoutException ex) {
            throw unavailable();
        } finally {
            if (call != null) call.cancel(true);
            permits.release();
        }
    }

    ApiProblem unavailable() {
        return ApiProblem.unavailable(unavailableCode, "A Craves service this feature depends on is not answering; retry shortly");
    }
}
