package in.craves.advanced.semanticsearch;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import in.craves.advanced.platform.clients.GatewayHttp;
import in.craves.advanced.platform.web.ApiProblem;
import java.net.URI;
import java.time.Duration;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Optional: turns words into vectors, so the index also finds dishes by meaning. Azure OpenAI: CRAVES_ADV_SEARCH_EMBEDDINGS_URL (the
 * full .../openai/v1/embeddings address), CRAVES_ADV_SEARCH_EMBEDDINGS_KEY and CRAVES_ADV_SEARCH_EMBEDDINGS_MODEL (the deployment's
 * name, text-embedding-3-small by default; it must be a model that accepts "dimensions"). Without them, or when it fails, search
 * uses words only. The words are never logged.
 */
@Component
class DishEmbeddings {
    static final int DIMENSIONS = 512;
    /** After a failed search the embeddings are left alone this long, so an outage does not slow every search down. */
    static final long PAUSE_NANOS = 30_000_000_000L;
    private static final Logger log = LoggerFactory.getLogger(DishEmbeddings.class);

    private final String model;
    private final String key;
    private final GatewayHttp forSearch;
    private final GatewayHttp forFill;
    private volatile long pausedUntil = System.nanoTime();

    @Autowired
    DishEmbeddings(ObjectMapper json, @Value("${CRAVES_ADV_SEARCH_EMBEDDINGS_URL:}") String url,
                   @Value("${CRAVES_ADV_SEARCH_EMBEDDINGS_KEY:}") String key,
                   @Value("${CRAVES_ADV_SEARCH_EMBEDDINGS_MODEL:text-embedding-3-small}") String model) {
        URI endpoint = GatewayHttp.endpoint(url);
        this.key = key.strip();
        this.model = model.strip();
        boolean usable = endpoint != null && GatewayHttp.usableKey(this.key) && !this.model.isEmpty();
        if (!usable && !url.isBlank()) log.warn("Search embeddings settings are incomplete or invalid; smart search uses words only");
        this.forSearch = usable ? new GatewayHttp(json, endpoint.toString(), "EMBEDDINGS_UNAVAILABLE", Duration.ofMillis(1500), 256 * 1024) : null;
        this.forFill = usable ? new GatewayHttp(json, endpoint.toString(), "EMBEDDINGS_UNAVAILABLE", Duration.ofSeconds(20), 8 * 1024 * 1024) : null;
    }

    boolean configured() {
        return forSearch != null;
    }

    /** Part of each dish's text hash, so switching the model re-embeds every dish. */
    String model() {
        return model;
    }

    /** The vector of a person's search words; null when not configured or not answered in time. As a wish, one word is understood better. */
    float[] ofQuery(String words) {
        if (!configured() || System.nanoTime() - pausedUntil < 0) return null;
        List<float[]> vectors = embed(forSearch, List.of("I want to eat " + words));
        if (!vectors.isEmpty()) return vectors.getFirst();
        pausedUntil = System.nanoTime() + PAUSE_NANOS;
        return null;
    }

    /** One vector of length 1 per text, in their order; empty when any is missing. */
    List<float[]> ofDishes(List<String> texts) {
        return embed(forFill, texts);
    }

    private List<float[]> embed(GatewayHttp http, List<String> texts) {
        try {
            GatewayHttp.Reply reply = http.call("POST", "", Map.of("api-key", key), Map.of("model", model, "input", texts, "dimensions", DIMENSIONS));
            if (reply.status() != 200 || reply.body() == null) {
                log.warn("Search embeddings answered HTTP {}", reply.status()); // status only: the body may echo the words
                return List.of();
            }
            float[][] vectors = new float[texts.size()][];
            for (JsonNode one : reply.body().path("data")) {
                int index = one.path("index").asInt(-1);
                if (index >= 0 && index < vectors.length) vectors[index] = unit(one.path("embedding"));
            }
            if (Arrays.asList(vectors).contains(null)) {
                log.warn("Search embeddings answered without the {}-number vectors asked for", DIMENSIONS);
                return List.of();
            }
            return List.of(vectors);
        } catch (ApiProblem noAnswer) {
            log.warn("Search embeddings did not answer in time");
            return List.of();
        }
    }

    /** Length 1, so comparing two vectors is one multiplication per number; null when these are not the numbers asked for. */
    private static float[] unit(JsonNode numbers) {
        double squares = 0;
        for (JsonNode number : numbers) squares += number.asDouble() * number.asDouble();
        if (numbers.size() != DIMENSIONS || !(squares > 0)) return null;
        float[] out = new float[DIMENSIONS];
        for (int i = 0; i < DIMENSIONS; i++) out[i] = (float) (numbers.get(i).asDouble() / Math.sqrt(squares));
        return out;
    }
}
