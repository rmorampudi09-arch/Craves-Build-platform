package in.craves.userchef.onboarding;

import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.*;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

class SarvamCallClientTest {
    private final RestClient.Builder builder = RestClient.builder();
    private final MockRestServiceServer sarvam = MockRestServiceServer.bindTo(builder).build();

    private SarvamCallClient client(String key) {
        return new SarvamCallClient(builder, "apps.sarvam.ai", key, "org1", "ws1", "Craves-Chef-Follow", 2, "Vobiz-Sarv-1", "+918064264507");
    }

    @Test
    void placesTheCallWithTheChefsNameWhereTheyStoppedAndTheOpeningLanguage() {
        sarvam.expect(requestTo("https://apps.sarvam.ai/api/outbounds/v1/orgs/org1/workspaces/ws1/outbounds"))
            .andExpect(method(HttpMethod.POST)).andExpect(header("X-API-Key", "k"))
            .andExpect(jsonPath("$.app_config.app_id").value("Craves-Chef-Follow"))
            .andExpect(jsonPath("$.app_config.app_version").value(2))
            .andExpect(jsonPath("$.app_config.connection_config.connection_id").value("Vobiz-Sarv-1"))
            .andExpect(jsonPath("$.app_config.connection_config.agent_phone_number").value("+918064264507"))
            .andExpect(jsonPath("$.app_config.agent_variables.chef_name").value("Lakshmi"))
            .andExpect(jsonPath("$.app_config.agent_variables.stopped_at").value("the two kitchen photos"))
            .andExpect(jsonPath("$.app_config.app_overrides.initial_language_name").value("Hindi"))
            .andExpect(jsonPath("$.user_config.user_phone_number").value("+919848012345"))
            .andRespond(withSuccess("{\"attempt_id\":\"att-1\"}", MediaType.APPLICATION_JSON));
        assertEquals("att-1", client("k").call("9848012345", "Lakshmi", "the two kitchen photos", "hi"));
        sarvam.verify();
    }

    @Test
    void anAnswerWithoutAnAttemptIdIsNotACall() {
        sarvam.expect(anything()).andRespond(withSuccess("{}", MediaType.APPLICATION_JSON));
        assertThrows(IllegalStateException.class, () -> client("k").call("9848012345", null, "x", "te"));
    }

    @Test
    void readsBackWhoPickedUpWhatTheySaidAndWhichCallsAreStillOn() {
        sarvam.expect(requestTo(org.hamcrest.Matchers.startsWith("https://apps.sarvam.ai/api/analytics/v1/org1/ws1/Craves-Chef-Follow/attempts?start_datetime=2026-12-30T08:00:00Z&end_datetime=2026-12-30T09:00:00Z")))
            .andExpect(method(HttpMethod.GET)).andExpect(header("X-API-Key", "k"))
            .andRespond(withSuccess("""
                {"items":[
                  {"attempt_id":"a1","connectivity_status":"connected","end_datetime":"2026-12-30T08:10:00Z","language_name":"Telugu",
                   "agent_variables":{"chef_name":"Lakshmi","outcome":"NEEDS_HELP","feedback":" Email code never came "}},
                  {"attempt_id":"a2","connectivity_status":"no_answer","agent_variables":null},
                  {"attempt_id":"a3","connectivity_status":"connected","end_datetime":null,"agent_variables":{"outcome":""}},
                  {"connectivity_status":"failed"}
                ],"total":4}""", MediaType.APPLICATION_JSON));
        List<SarvamCallClient.Result> results = client("k").results(Instant.parse("2026-12-30T08:00:00Z"), Instant.parse("2026-12-30T09:00:00Z"));
        assertEquals(List.of(
            new SarvamCallClient.Result("a1", true, true, "NEEDS_HELP", "Email code never came", "te"),
            new SarvamCallClient.Result("a2", false, true, null, null, null),
            new SarvamCallClient.Result("a3", true, false, null, null, null)), results);
    }

    @Test
    void isOffUntilEverySettingIsThere() {
        assertTrue(client("k").configured());
        assertFalse(client("").configured());
        assertFalse(new SarvamCallClient(builder, "apps.sarvam.ai", "k", "org1", "ws1", "app", 0, "conn", "+918064264507").configured());
        assertFalse(new SarvamCallClient(builder, "apps.sarvam.ai", "k", "org1", "ws1", "app", 1, "conn", "08064264507").configured());
    }
}
