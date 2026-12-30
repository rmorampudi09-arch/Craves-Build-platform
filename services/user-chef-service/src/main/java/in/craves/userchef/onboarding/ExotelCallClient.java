package in.craves.userchef.onboarding;

import com.fasterxml.jackson.databind.JsonNode;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.web.client.RestClient;

/**
 * Asks Exotel to ring a number and connect it to the Craves voice flow (the Voicebot applet that streams the call to
 * voice-support-gateway). Exotel "Outgoing call to connect number to a call flow": POST /v1/Accounts/{sid}/Calls/connect.
 */
@Component
public class ExotelCallClient {
    private final RestClient.Builder builder;
    private final String host, sid, key, token, callerId, appId;

    public ExotelCallClient(RestClient.Builder builder,
                            @Value("${craves.chef-followup-calls.exotel.host:api.exotel.com}") String host,
                            @Value("${craves.chef-followup-calls.exotel.account-sid:}") String sid,
                            @Value("${craves.chef-followup-calls.exotel.api-key:}") String key,
                            @Value("${craves.chef-followup-calls.exotel.api-token:}") String token,
                            @Value("${craves.chef-followup-calls.exotel.caller-id:}") String callerId,
                            @Value("${craves.chef-followup-calls.exotel.app-id:}") String appId) {
        this.builder = builder;
        this.host = host.trim(); this.sid = sid.trim(); this.key = key.trim(); this.token = token.trim();
        this.callerId = callerId.trim(); this.appId = appId.trim();
    }

    public boolean configured() {
        return host.matches("[a-z0-9.-]+") && sid.matches("[A-Za-z0-9_-]+") && !key.isEmpty() && !token.isEmpty()
            && callerId.matches("0?\\d{10,11}") && appId.matches("\\d+");
    }

    /** Rings the 10-digit mobile; returns Exotel's call id. Throws when Exotel does not take the call. */
    public String call(String tenDigits, int maxSeconds) {
        var form = new LinkedMultiValueMap<String, String>();
        form.add("From", "0" + tenDigits);
        form.add("CallerId", callerId);
        form.add("Url", "http://my.exotel.com/" + sid + "/exoml/start_voice/" + appId);
        form.add("CallType", "trans");
        form.add("TimeLimit", Integer.toString(maxSeconds));
        form.add("TimeOut", "30");
        JsonNode body = builder.clone().baseUrl("https://" + host).build().post()
            .uri("/v1/Accounts/{sid}/Calls/connect.json", sid)
            .header("Authorization", "Basic " + Base64.getEncoder().encodeToString((key + ":" + token).getBytes(StandardCharsets.UTF_8)))
            .contentType(MediaType.APPLICATION_FORM_URLENCODED).accept(MediaType.APPLICATION_JSON)
            .body(form).retrieve().body(JsonNode.class);
        String callSid = body == null ? "" : body.path("Call").path("Sid").asText("");
        if (callSid.isEmpty()) throw new IllegalStateException("Exotel answered without a call id");
        return callSid;
    }
}
