package in.craves.advanced.support;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/** A local stand-in for Azure OpenAI embeddings, in Microsoft's request and answer shapes. Texts of one topic mean the same, all others nothing to each other. */
public final class FakeEmbeddings {
    private static final ObjectMapper JSON = new ObjectMapper();
    /** Every request body, and the key it came with. */
    public final List<JsonNode> requests = new ArrayList<>();
    public final List<String> keys = new ArrayList<>();
    /** A word and the topic (0 to 9) of every text that has it. */
    public final Map<String, Integer> topics = new ConcurrentHashMap<>();
    public volatile int status = 200;
    private final HttpServer server;

    public FakeEmbeddings() {
        try {
            server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        } catch (IOException ex) {
            throw new IllegalStateException(ex);
        }
        server.createContext("/openai/v1/embeddings", this::handle);
        server.start();
    }

    public String url() {
        return "http://127.0.0.1:" + server.getAddress().getPort() + "/openai/v1/embeddings";
    }

    public synchronized void reset() {
        requests.clear();
        keys.clear();
        topics.clear();
        status = 200;
    }

    private synchronized void handle(HttpExchange exchange) throws IOException {
        JsonNode body = JSON.readTree(exchange.getRequestBody().readAllBytes());
        requests.add(body);
        keys.add(exchange.getRequestHeaders().getFirst("api-key"));
        ObjectNode answer = JSON.createObjectNode();
        ArrayNode data = answer.putArray("data");
        for (int i = body.path("input").size() - 1; i >= 0; i--) { // any order is allowed: "index" says which text it is
            int axis = axis(body.path("input").path(i).asText());
            ArrayNode vector = data.addObject().put("index", i).putArray("embedding");
            for (int n = 0; n < body.path("dimensions").asInt(); n++) vector.add(n == axis ? 2.0 : 0.0); // not of length 1 on purpose
        }
        byte[] out = JSON.writeValueAsBytes(answer);
        exchange.sendResponseHeaders(status, out.length);
        exchange.getResponseBody().write(out);
        exchange.close();
    }

    private int axis(String text) {
        for (Map.Entry<String, Integer> topic : topics.entrySet()) if (text.toLowerCase().contains(topic.getKey())) return topic.getValue();
        return 10 + Math.floorMod(text.hashCode(), 500);
    }
}
