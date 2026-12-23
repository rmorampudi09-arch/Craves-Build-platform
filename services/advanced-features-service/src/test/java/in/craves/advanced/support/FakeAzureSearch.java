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
import java.util.Comparator;
import java.util.List;
import java.util.TreeMap;
import java.util.concurrent.Executors;

/**
 * A local stand-in for Azure AI Search (one index, craves-dishes) and Azure OpenAI embeddings, in Microsoft's request and answer shapes.
 * Search ranks by how many of the words a dish has and ignores filters: tests check the filters as they were sent.
 */
public final class FakeAzureSearch implements AutoCloseable {
    private static final String INDEX = "/indexes('craves-dishes')";
    private static final ObjectMapper JSON = new ObjectMapper();
    public final TreeMap<String, ObjectNode> documents = new TreeMap<>();
    /** "METHOD path?query key" of every request, and each search and embedding body. */
    public final List<String> requests = new ArrayList<>();
    public final List<JsonNode> searches = new ArrayList<>();
    public final List<JsonNode> embeddings = new ArrayList<>();
    public final List<JsonNode> writes = new ArrayList<>();
    public volatile JsonNode index;
    public volatile int searchStatus;
    public volatile int embeddingStatus;
    public volatile long searchDelayMillis;
    /** The dish with this id is refused, as Azure does for a document it cannot take. */
    public volatile String refusedId;
    private final HttpServer server;

    public FakeAzureSearch() {
        try {
            server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        } catch (IOException ex) {
            throw new IllegalStateException(ex);
        }
        server.createContext("/", this::handle);
        server.setExecutor(Executors.newCachedThreadPool(task -> {
            Thread thread = new Thread(task);
            thread.setDaemon(true);
            return thread;
        }));
        server.start();
        reset();
    }

    public synchronized void reset() {
        documents.clear();
        requests.clear();
        searches.clear();
        embeddings.clear();
        writes.clear();
        index = null;
        searchStatus = 200;
        embeddingStatus = 200;
        searchDelayMillis = 0;
        refusedId = null;
    }

    public String url() {
        return "http://127.0.0.1:" + server.getAddress().getPort();
    }

    @Override
    public void close() {
        server.stop(0);
    }

    private void handle(HttpExchange exchange) throws IOException {
        byte[] bytes = exchange.getRequestBody().readAllBytes();
        String path = exchange.getRequestURI().getPath();
        if (path.endsWith("/docs/search.post.search") && searchDelayMillis > 0) {
            try {
                Thread.sleep(searchDelayMillis);
            } catch (InterruptedException ex) {
                Thread.currentThread().interrupt();
            }
        }
        ObjectNode answer = JSON.createObjectNode();
        int status = answer(exchange, path, bytes.length == 0 ? null : JSON.readTree(bytes), answer);
        byte[] out = JSON.writeValueAsBytes(answer);
        try {
            exchange.sendResponseHeaders(status, out.length);
            exchange.getResponseBody().write(out);
        } catch (IOException clientGaveUp) {
            // the test's own timeout
        }
        exchange.close();
    }

    private synchronized int answer(HttpExchange exchange, String path, JsonNode body, ObjectNode answer) {
        requests.add(exchange.getRequestMethod() + " " + exchange.getRequestURI() + " " + exchange.getRequestHeaders().getFirst("api-key"));
        if (path.equals("/openai/v1/embeddings")) {
            embeddings.add(body);
            ArrayNode data = answer.putArray("data");
            for (int i = body.path("input").size() - 1; i >= 0; i--) { // any order is allowed: "index" says which text it is
                ArrayNode vector = data.addObject().put("index", i).putArray("embedding");
                for (int n = 0; n < body.path("dimensions").asInt(); n++) vector.add(body.path("input").path(i).asText().length() / 1000.0);
            }
            return embeddingStatus;
        }
        if (path.equals(INDEX) && "return=representation".equals(exchange.getRequestHeaders().getFirst("Prefer"))) {
            int status = index == null ? 201 : 200;
            index = body;
            return status;
        }
        if (index == null) return 404;
        if (path.equals(INDEX + "/docs/search.index")) return write(body, answer.putArray("value"));
        if (path.equals(INDEX + "/docs/search.post.search")) {
            searches.add(body);
            if (searchStatus == 200) search(body, answer.putArray("value"));
            return searchStatus;
        }
        return 404;
    }

    private int write(JsonNode body, ArrayNode results) {
        int status = 200;
        for (JsonNode action : body.path("value")) {
            writes.add(action);
            String id = action.path("id").asText();
            boolean refused = id.equals(refusedId);
            if (refused) {
                status = 207;
            } else if ("delete".equals(action.path("@search.action").asText())) {
                documents.remove(id);
            } else {
                ObjectNode merged = documents.computeIfAbsent(id, key -> JSON.createObjectNode());
                merged.setAll((ObjectNode) action.deepCopy());
                merged.remove("@search.action");
            }
            results.addObject().put("key", id).put("status", !refused).put("statusCode", refused ? 422 : 200);
        }
        return status;
    }

    private void search(JsonNode body, ArrayNode results) {
        List<ObjectNode> found;
        if ("*".equals(body.path("search").asText())) {
            String after = body.path("filter").asText("id gt ''").replaceAll("^id gt '(.*)'$", "$1");
            found = documents.values().stream().filter(d -> d.path("id").asText().compareTo(after) > 0).toList();
        } else {
            List<String> words = List.of(body.path("search").asText().split(" "));
            found = documents.values().stream().filter(d -> score(d, words) > 0)
                    .sorted(Comparator.comparingLong((ObjectNode d) -> score(d, words)).reversed()).toList();
        }
        List<String> select = List.of(body.path("select").asText().split(","));
        found.stream().limit(body.path("top").asInt()).forEach(d -> results.add(d.deepCopy().retain(select)));
    }

    private static long score(ObjectNode document, List<String> words) {
        String text = (document.path("itemName").asText() + " " + document.path("description").asText()).toLowerCase();
        return words.stream().filter(text::contains).count();
    }
}
