package in.craves.advanced.platform.clients;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import in.craves.advanced.platform.AdvancedSettings;
import in.craves.advanced.platform.data.Money;
import in.craves.advanced.platform.web.ApiProblem;
import java.math.BigDecimal;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public class HttpMenuSearchGateway implements MenuSearchGateway {
    private final GatewayHttp http;
    private final GatewayHttp internal;
    private final String internalKey;

    /**
     * CRAVES_ADV_CATALOG_INTERNAL_ORIGIN is Catalog's address inside the network, for its private feed (the public address by default):
     * https, or http to a bare app name ("http://catalog"), which only resolves inside the same Container Apps environment. The key is
     * the shared internal service secret.
     */
    public HttpMenuSearchGateway(ObjectMapper json, AdvancedSettings settings, @Value("${CRAVES_ADV_CATALOG_INTERNAL_ORIGIN:}") String internalOrigin,
                                 @Value("${craves.internal.service-secret:}") String internalKey) {
        this.http = new GatewayHttp(json, settings.apiOrigin(), "CATALOG_UNAVAILABLE");
        String origin = internalOrigin.strip().matches("http://[a-z0-9-]+(:\\d{1,5})?") ? internalOrigin.strip() : GatewayHttp.origin(internalOrigin);
        this.internal = internalOrigin.isBlank() ? http : origin == null ? null : new GatewayHttp(json, origin, "CATALOG_UNAVAILABLE");
        this.internalKey = internalKey;
    }

    @Override
    public List<FoundDish> nearbyDishes(MenuSearch search) {
        StringBuilder path = new StringBuilder("/api/v1/discovery/menu-items?latitude=").append(search.latitude().toPlainString())
                .append("&longitude=").append(search.longitude().toPlainString()).append("&radiusMeters=").append(search.radiusMeters())
                .append("&size=").append(search.size());
        param(path, "query", search.text());
        param(path, "foodType", search.foodType());
        param(path, "spiceLevel", search.spiceLevel());
        param(path, "category", search.category());
        if (search.maxPricePaise() != null) param(path, "maxPrice", BigDecimal.valueOf(search.maxPricePaise(), 2).toPlainString());
        if (search.menuItemIds() != null) {
            param(path, "menuItemIds", search.menuItemIds().stream().map(UUID::toString).collect(Collectors.joining(",")));
        }
        GatewayHttp.Reply reply = http.send("GET", path.toString(), null, null);
        if (reply.status() == 400) {
            String code = reply.body() != null && reply.body().path("code").isTextual() ? reply.body().get("code").asText() : "INVALID_SEARCH";
            throw ApiProblem.badRequest(code, "Catalog refused this search");
        }
        if (reply.status() != 200 || reply.body() == null) throw http.unavailable();
        return dishes(reply.body());
    }

    @Override
    public List<SellableDish> sellableDishes(UUID after) {
        if (internal == null || !GatewayHttp.usableKey(internalKey)) {
            throw feedFailed("CRAVES_ADV_CATALOG_INTERNAL_ORIGIN or CRAVES_INTERNAL_SERVICE_SECRET is missing or not usable");
        }
        GatewayHttp.Reply reply = internal.call("GET", "/api/v1/catalog/internal/menu-items" + (after == null ? "" : "?after=" + after),
                Map.of("X-Craves-Internal-Key", internalKey), null);
        if (reply.status() != 200 || reply.body() == null || !reply.body().isArray()) {
            throw feedFailed("Catalog's dish feed answered HTTP " + reply.status());
        }
        List<SellableDish> out = new ArrayList<>();
        try {
            for (JsonNode node : reply.body()) {
                out.add(new SellableDish(dish(node), new BigDecimal(node.path("kitchenLatitude").asText()),
                        new BigDecimal(node.path("kitchenLongitude").asText())));
            }
        } catch (RuntimeException malformed) {
            // Never a short list: a dish missing here would be taken out of the search index.
            throw feedFailed("Catalog's dish feed has a dish this version cannot read");
        }
        return List.copyOf(out);
    }

    /** Read by the index job's log only; no caller sees it. */
    private static ApiProblem feedFailed(String why) {
        return ApiProblem.unavailable("CATALOG_UNAVAILABLE", why);
    }

    private static void param(StringBuilder path, String name, String value) {
        if (value != null) path.append('&').append(name).append('=').append(URLEncoder.encode(value, StandardCharsets.UTF_8));
    }

    /** Catalog's NearbyMenuItemDiscoveryResponse; an entry without an id is skipped. */
    static List<FoundDish> dishes(JsonNode body) {
        List<FoundDish> out = new ArrayList<>();
        for (JsonNode node : body.path("menuItems")) {
            try {
                out.add(dish(node));
            } catch (RuntimeException skipped) {
                // shortcut: a malformed entry is dropped; log it if search results ever go missing unexplained.
            }
        }
        return List.copyOf(out);
    }

    private static FoundDish dish(JsonNode node) {
        UUID kitchen = node.hasNonNull("kitchenId") ? UUID.fromString(node.get("kitchenId").asText()) : null;
        String kitchenName = text(node, "kitchenDisplayName") != null ? text(node, "kitchenDisplayName") : text(node, "kitchenName");
        Long paise = node.hasNonNull("price") ? Money.paise(new BigDecimal(node.get("price").asText())) : null;
        return new FoundDish(UUID.fromString(node.get("id").asText()), kitchen, kitchenName, text(node, "itemName"),
                text(node, "description"), text(node, "category"), text(node, "foodType"), text(node, "spiceLevel"), paise,
                node.path("distanceMeters").asLong(0), text(node, "primaryImageUrl"));
    }

    private static String text(JsonNode node, String field) {
        return node.hasNonNull(field) ? node.get(field).asText() : null;
    }
}
