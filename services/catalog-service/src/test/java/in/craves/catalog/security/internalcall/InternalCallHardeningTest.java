package in.craves.catalog.security.internalcall;

import static org.assertj.core.api.Assertions.assertThat;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.boot.env.YamlPropertySourceLoader;
import org.springframework.core.io.ClassPathResource;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.mock.http.client.MockClientHttpRequest;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.test.web.client.match.MockRestRequestMatchers;
import org.springframework.test.web.client.response.MockRestResponseCreators;
import org.springframework.web.client.RestClient;

// Default deny under enforcement, and the audience (v2) signature, checked against this service's real application.yml.
class InternalCallHardeningTest {
    private static final String SELF = "catalog";
    private static final String ROUTE = "/api/v1/catalog/internal/menu-items/resolve";
    private static final String CALLER = "order";
    private static final String OUTSIDER = "subscription";
    private static final String UNLISTED = "/internal/v1/not-a-listed-route";
    private static final String ENFORCE_ALL = "/internal/**,/api/v1/catalog/internal/**";
    private static final byte[] CALLER_KEY = "caller-test-key-0123456789abcdef-xyz".getBytes(StandardCharsets.UTF_8);
    private static final byte[] OUTSIDER_KEY = "outsider-test-key-0123456789abcdef-x".getBytes(StandardCharsets.UTF_8);
    private static final byte[] BODY = "{\"id\":\"9f0c\"}".getBytes(StandardCharsets.UTF_8);

    @Test
    void enforcedPathWithoutARuleIsDenied() throws Exception {
        MockHttpServletResponse response = new MockHttpServletResponse();
        MockFilterChain chain = new MockFilterChain();

        filter(ENFORCE_ALL, false).doFilter(signed(UNLISTED, CALLER, CALLER_KEY, SELF), response, chain);

        assertThat(chain.getRequest()).isNull();
        assertThat(response.getStatus()).isEqualTo(403);
    }

    @Test
    void monitoredPathWithoutARuleIsAllowedAndReported() throws Exception {
        Logger logger = (Logger) LoggerFactory.getLogger(InternalCallFilter.class);
        ListAppender<ILoggingEvent> logged = new ListAppender<>();
        logged.start();
        logger.addAppender(logged);
        MockFilterChain chain = new MockFilterChain();
        try {
            filter("", false).doFilter(signed(UNLISTED, CALLER, CALLER_KEY, SELF), new MockHttpServletResponse(), chain);
        } finally {
            logger.detachAppender(logged);
        }

        assertThat(chain.getRequest()).isNotNull();
        assertThat(logged.list).extracting(ILoggingEvent::getFormattedMessage)
            .anyMatch(line -> line.contains("INTERNAL_CALL_NO_RULE mode=monitor") && line.contains("no rule for path"));
    }

    @Test
    void listedRouteAcceptsItsRealCallerAndNobodyElseWhenEnforced() throws Exception {
        InternalCallFilter filter = filter(ENFORCE_ALL, true);
        MockFilterChain allowed = new MockFilterChain();
        MockHttpServletResponse refused = new MockHttpServletResponse();

        filter.doFilter(signed(ROUTE, CALLER, CALLER_KEY, SELF), new MockHttpServletResponse(), allowed);
        filter.doFilter(signed(ROUTE, OUTSIDER, OUTSIDER_KEY, SELF), refused, new MockFilterChain());

        assertThat(allowed.getRequest()).isNotNull();
        assertThat(refused.getStatus()).isEqualTo(403);
    }

    @Test
    void subscriptionMayReadAKitchenButNotResolveMenuItems() throws Exception {
        InternalCallFilter filter = filter(ENFORCE_ALL, false);
        MockFilterChain kitchen = new MockFilterChain();
        MockHttpServletResponse resolve = new MockHttpServletResponse();

        filter.doFilter(signed("/api/v1/catalog/internal/kitchens/8b0e", OUTSIDER, OUTSIDER_KEY, SELF), new MockHttpServletResponse(), kitchen);
        filter.doFilter(signed("/api/v1/catalog/internal/menu-items/resolve", OUTSIDER, OUTSIDER_KEY, SELF), resolve, new MockFilterChain());

        assertThat(kitchen.getRequest()).isNotNull();
        assertThat(resolve.getStatus()).isEqualTo(403);
    }

    // Signer to verifier: this service's real signing interceptor calling integration, checked as integration would check it.
    @Test
    void outboundCallToIntegrationCarriesAnAudienceThatOnlyThatServiceAccepts() throws Exception {
        String base = "https://integration.internal.test:8443";
        String path = "/internal/v1/delivery-pickup-locations/provision";
        RestClient.Builder builder = RestClient.builder();
        new InternalCallSigningConfiguration().internalCallSigning(environment()
            .withProperty("CRAVES_INTERNAL_AUTH_SERVICE_NAME", SELF)
            .withProperty("CRAVES_INTERNAL_AUTH_SIGNING_KEY", base64(CALLER_KEY))
            .withProperty("CRAVES_INTEGRATION_SERVICE_BASE_URL", base)).customize(builder);
        MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
        MockClientHttpRequest[] sent = new MockClientHttpRequest[1];
        server.expect(MockRestRequestMatchers.requestTo(base + path))
            .andExpect(request -> sent[0] = (MockClientHttpRequest) request)
            .andRespond(MockRestResponseCreators.withSuccess());

        builder.build().method(HttpMethod.POST).uri(base + path).contentType(MediaType.APPLICATION_JSON).body(BODY)
            .retrieve().toBodilessEntity();

        assertThat(sent[0].getHeaders().getFirst(InternalCallSignature.AUDIENCE_HEADER)).isEqualTo("integration");
        Map<String, Set<String>> rule = Map.of(path, Set.of(SELF));
        Map<String, byte[]> keys = Map.of(SELF, CALLER_KEY);
        // The target with audience required, the target still on the v1-only verifier, and a different service.
        assertThat(received(sent[0], path, new InternalCallSignature.Verifier(keys, Clock.systemUTC(), "integration", true), rule)).isEqualTo(200);
        assertThat(received(sent[0], path, new InternalCallSignature.Verifier(keys, Clock.systemUTC()), rule)).isEqualTo(200);
        assertThat(received(sent[0], path, new InternalCallSignature.Verifier(keys, Clock.systemUTC(), "another-service", true), rule)).isEqualTo(401);
    }

    private static int received(MockClientHttpRequest sent, String path, InternalCallSignature.Verifier verifier,
                                Map<String, Set<String>> rule) throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest("POST", path);
        request.setContent(sent.getBodyAsBytes());
        sent.getHeaders().forEach((name, values) -> request.addHeader(name, values.get(0)));
        MockHttpServletResponse response = new MockHttpServletResponse();
        new InternalCallFilter(List.of("/internal/**"), verifier, List.of("/internal/**"), rule)
            .doFilter(request, response, new MockFilterChain());
        return response.getStatus();
    }

    @Test
    void wrongAudienceIsRejectedOnceAudienceIsRequired() throws Exception {
        MockHttpServletResponse response = new MockHttpServletResponse();
        MockFilterChain chain = new MockFilterChain();

        filter(ENFORCE_ALL, true).doFilter(signed(ROUTE, CALLER, CALLER_KEY, "some-other-service"), response, chain);

        assertThat(chain.getRequest()).isNull();
        assertThat(response.getStatus()).isEqualTo(401);
    }

    @Test
    void wrongAudienceFallsBackToTheV1SignatureWhileAudienceIsNotRequired() throws Exception {
        MockFilterChain chain = new MockFilterChain();

        filter(ENFORCE_ALL, false).doFilter(signed(ROUTE, CALLER, CALLER_KEY, "some-other-service"), new MockHttpServletResponse(), chain);

        assertThat(chain.getRequest()).isNotNull();
    }

    @Test
    void v1SignatureStillVerifiesUntilAudienceIsRequired() throws Exception {
        MockFilterChain accepted = new MockFilterChain();
        MockHttpServletResponse refused = new MockHttpServletResponse();
        MockFilterChain refusedChain = new MockFilterChain();

        filter(ENFORCE_ALL, false).doFilter(signed(ROUTE, CALLER, CALLER_KEY, null), new MockHttpServletResponse(), accepted);
        filter(ENFORCE_ALL, true).doFilter(signed(ROUTE, CALLER, CALLER_KEY, null), refused, refusedChain);

        assertThat(accepted.getRequest()).isNotNull();
        assertThat(refusedChain.getRequest()).isNull();
        assertThat(refused.getStatus()).isEqualTo(401);
    }

    @Test
    void audienceSignatureCannotBeMovedToAnotherAudienceOrForged() {
        Instant now = Instant.now();
        String nonce = UUID.randomUUID().toString();
        Map<String, String> forOther = InternalCallSignature.sign(CALLER, CALLER_KEY, "some-other-service", "POST", ROUTE, BODY, now, nonce);
        var strict = new InternalCallSignature.Verifier(Map.of(CALLER, CALLER_KEY), Clock.systemUTC(), SELF, true);

        // A call signed for another service, replayed here with the audience header rewritten to this service.
        var replayed = strict.verify(CALLER, Long.toString(now.getEpochSecond()), nonce,
            forOther.get(InternalCallSignature.SIGNATURE_HEADER), SELF, forOther.get(InternalCallSignature.SIGNATURE_V2_HEADER),
            "POST", ROUTE, BODY);
        Map<String, String> forSelf = InternalCallSignature.sign(CALLER, CALLER_KEY, SELF, "POST", ROUTE, BODY, now, nonce);
        var genuine = strict.verify(CALLER, Long.toString(now.getEpochSecond()), nonce,
            forSelf.get(InternalCallSignature.SIGNATURE_HEADER), SELF, forSelf.get(InternalCallSignature.SIGNATURE_V2_HEADER),
            "POST", ROUTE, BODY);

        assertThat(replayed.valid()).isFalse();
        assertThat(replayed.reason()).isEqualTo("BAD_AUDIENCE_SIGNATURE");
        assertThat(genuine.valid()).isTrue();
        assertThat(genuine.audienceVerified()).isTrue();
    }

    /** The filter exactly as production builds it, from this service's application.yml defaults. */
    private static InternalCallFilter filter(String enforcedPaths, boolean requireAudience) throws Exception {
        return InternalCallFilter.fromEnvironment(environment()
            .withProperty("CRAVES_INTERNAL_AUTH_CALLER_KEYS", CALLER + "=" + base64(CALLER_KEY) + "," + OUTSIDER + "=" + base64(OUTSIDER_KEY))
            .withProperty("CRAVES_INTERNAL_AUTH_ENFORCED_PATHS", enforcedPaths)
            .withProperty("CRAVES_INTERNAL_AUTH_REQUIRE_AUDIENCE", Boolean.toString(requireAudience)),
            "/internal/**", "/api/v1/catalog/internal/**");
    }

    private static MockEnvironment environment() throws Exception {
        MockEnvironment environment = new MockEnvironment();
        new YamlPropertySourceLoader().load("application", new ClassPathResource("application.yml"))
            .forEach(environment.getPropertySources()::addLast);
        return environment;
    }

    private static String base64(byte[] key) {
        return Base64.getEncoder().encodeToString(key);
    }

    /** audience null = a caller that still runs the v1-only signer. */
    private static MockHttpServletRequest signed(String path, String caller, byte[] key, String audience) {
        MockHttpServletRequest request = new MockHttpServletRequest("POST", path);
        request.setContent(BODY);
        InternalCallSignature.sign(caller, key, audience, "POST", path, BODY, Instant.now(), UUID.randomUUID().toString())
            .forEach(request::addHeader);
        return request;
    }
}
