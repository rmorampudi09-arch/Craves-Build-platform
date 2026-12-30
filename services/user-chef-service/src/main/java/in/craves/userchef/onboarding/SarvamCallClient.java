package in.craves.userchef.onboarding;

import com.fasterxml.jackson.databind.JsonNode;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

/**
 * Follow-up calls through a Sarvam voice agent (the same kind as the Craves support numbers): Sarvam rings the person,
 * its agent holds the conversation, and the result is read back from Sarvam afterwards. Nothing of Sarvam's calls in
 * here, so no public address is needed. API: "Instant outbound: create outbound call" and "Analytics: get attempts".
 */
@Component
public class SarvamCallClient {
    private static final Map<String, String> LANGUAGE_NAMES = Map.of("te", "Telugu", "hi", "Hindi", "kn", "Kannada", "en", "English");

    /** One call as Sarvam reports it; outcome and feedback are the agent's output variables, null until it has them. */
    public record Result(String attemptId, boolean answered, boolean over, String outcome, String feedback, String language) {}

    private final RestClient.Builder builder;
    private final String host, key, org, workspace, app, connection, number;
    private final int version;

    public SarvamCallClient(RestClient.Builder builder,
                            @Value("${craves.chef-followup-calls.sarvam.host:apps.sarvam.ai}") String host,
                            @Value("${craves.chef-followup-calls.sarvam.api-key:}") String key,
                            @Value("${craves.chef-followup-calls.sarvam.org-id:}") String org,
                            @Value("${craves.chef-followup-calls.sarvam.workspace-id:}") String workspace,
                            @Value("${craves.chef-followup-calls.sarvam.app-id:}") String app,
                            @Value("${craves.chef-followup-calls.sarvam.app-version:0}") int version,
                            @Value("${craves.chef-followup-calls.sarvam.connection-id:}") String connection,
                            @Value("${craves.chef-followup-calls.sarvam.agent-number:}") String number) {
        this.builder = builder;
        this.host = host.trim(); this.key = key.trim(); this.org = org.trim(); this.workspace = workspace.trim();
        this.app = app.trim(); this.version = version; this.connection = connection.trim(); this.number = number.trim();
    }

    public boolean configured() {
        String id = "[A-Za-z0-9._-]+";
        return host.matches("[a-z0-9.-]+") && !key.isEmpty() && org.matches(id) && workspace.matches(id) && app.matches(id)
            && version > 0 && connection.matches(id) && number.matches("\\+91\\d{10}");
    }

    private RestClient client() {
        return builder.clone().baseUrl("https://" + host).defaultHeader("X-API-Key", key).build();
    }

    /** Rings the 10-digit mobile with the follow-up agent; returns Sarvam's attempt id. Throws when Sarvam does not take the call. */
    public String call(String tenDigits, String name, String stoppedAt, String language) {
        Map<String, Object> variables = new LinkedHashMap<>();
        variables.put("chef_name", name == null ? "" : name);
        variables.put("stopped_at", stoppedAt);
        Map<String, Object> appConfig = new LinkedHashMap<>();
        appConfig.put("app_id", app);
        appConfig.put("app_version", version);
        appConfig.put("connection_config", Map.of("connection_id", connection, "agent_phone_number", number));
        appConfig.put("agent_variables", variables);
        appConfig.put("app_overrides", Map.of("initial_language_name", LANGUAGE_NAMES.getOrDefault(language, "Telugu")));
        JsonNode body = client().post()
            .uri("/api/outbounds/v1/orgs/{org}/workspaces/{workspace}/outbounds", org, workspace)
            .contentType(MediaType.APPLICATION_JSON).accept(MediaType.APPLICATION_JSON)
            .body(Map.of("app_config", appConfig, "user_config", Map.of("user_phone_number", "+91" + tenDigits)))
            .retrieve().body(JsonNode.class);
        String attempt = body == null ? "" : body.path("attempt_id").asText("");
        if (attempt.isEmpty()) throw new IllegalStateException("Sarvam answered without an attempt id");
        return attempt;
    }

    /** Every attempt of the follow-up agent since the given time, as far as Sarvam has them (its answers lag by about a minute). */
    public List<Result> results(Instant since, Instant now) {
        JsonNode body = client().get().uri(uri -> uri.path("/api/analytics/v1/{org}/{workspace}/{app}/attempts")
                .queryParam("start_datetime", since).queryParam("end_datetime", now).queryParam("limit", 200)
                .build(org, workspace, app))
            .accept(MediaType.APPLICATION_JSON).retrieve().body(JsonNode.class);
        List<Result> results = new ArrayList<>();
        for (JsonNode item : body == null ? List.<JsonNode>of() : body.path("items")) {
            String attempt = item.path("attempt_id").asText("");
            if (attempt.isEmpty()) continue;
            String status = item.path("connectivity_status").asText("").toLowerCase();
            JsonNode variables = item.path("agent_variables");
            String language = LANGUAGE_NAMES.entrySet().stream().filter(e -> e.getValue().equalsIgnoreCase(item.path("language_name").asText("")))
                .map(Map.Entry::getKey).findFirst().orElse(null);
            // Over = Sarvam has an end time or a final not-connected status; until then the call may still be on.
            boolean over = !item.path("end_datetime").asText("").isEmpty() || (!status.isEmpty() && !status.equals("connected"));
            results.add(new Result(attempt, status.equals("connected"), over, text(variables.path("outcome")), text(variables.path("feedback")), language));
        }
        return results;
    }

    private static String text(JsonNode node) {
        String value = node.isTextual() ? node.asText().trim() : "";
        return value.isEmpty() ? null : value;
    }
}
