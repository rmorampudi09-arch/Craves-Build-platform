package in.craves.integration.payout;

import in.craves.integration.payout.CashfreePayeeVerifier.Outcome;
import in.craves.integration.payout.bank.BankOnboardingModels.Details;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.*;
import static org.springframework.test.web.client.response.MockRestResponseCreators.*;

class CashfreePayeeVerifierTest {
    static final String BASE="https://api.cashfree.com/verification";
    CashfreePayeeVerifier verifier;MockRestServiceServer server;
    final Details bank=new Details(UUID.randomUUID(),null,"Sita Devi",null,null,"123456789012","HDFC0001234");
    final Details upi=new Details(UUID.randomUUID(),null,"Sita Devi",null,null,"sita@okaxis",null);
    @BeforeEach void setup() {
        var builder=RestClient.builder().baseUrl(BASE);server=MockRestServiceServer.bindTo(builder).build();
        verifier=new CashfreePayeeVerifier(null,null,builder.build(),"TEST_ONLY_ID","NONSECRET_TEST_VALUE",true);
    }
    void answers(String path,String json) {server.reset();server.expect(requestTo(BASE+path)).andRespond(withSuccess(json,MediaType.APPLICATION_JSON));}
    @Test void aBankAccountIsAskedWithThePayeesNameAndJudgedOnTheBanksScore() {
        server.expect(requestTo(BASE+"/bank-account/sync")).andExpect(method(HttpMethod.POST))
            .andExpect(header("x-client-id","TEST_ONLY_ID")).andExpect(header("x-client-secret","NONSECRET_TEST_VALUE"))
            .andExpect(jsonPath("$.bank_account").value("123456789012")).andExpect(jsonPath("$.ifsc").value("HDFC0001234")).andExpect(jsonPath("$.name").value("Sita Devi"))
            .andRespond(withSuccess("{\"reference_id\":9001,\"account_status\":\"VALID\",\"name_at_bank\":\"SITA DEVI\",\"name_match_score\":\"100.00\",\"name_match_result\":\"DIRECT_MATCH\"}",MediaType.APPLICATION_JSON));
        var verdict=verifier.verdict("a_1",bank);assertEquals(Outcome.MATCH,verdict.outcome());assertEquals("9001",verdict.reference());server.verify();
        answers("/bank-account/sync","{\"reference_id\":9002,\"account_status\":\"VALID\",\"name_at_bank\":\"S DEVI\",\"name_match_score\":\"85.00\"}");
        assertEquals(Outcome.MATCH,verifier.verdict("a_2",bank).outcome());
        answers("/bank-account/sync","{\"reference_id\":9003,\"account_status\":\"VALID\",\"name_at_bank\":\"RAVI KUMAR\",\"name_match_score\":\"84.99\"}");
        assertEquals(Outcome.MISMATCH,verifier.verdict("a_3",bank).outcome());
        answers("/bank-account/sync","{\"reference_id\":9004,\"account_status\":\"INVALID\",\"account_status_code\":\"INVALID_ACCOUNT_FAIL\"}");
        assertEquals(Outcome.INVALID,verifier.verdict("a_4",bank).outcome());
    }
    @Test void theConsentWordingIsPlainWordsUnlessASettingOfTheRightLengthReplacesIt() {
        assertEquals("Payout account verification for Craves",CashfreePayeeVerifier.purpose(null));
        assertEquals("Payout account verification for Craves",CashfreePayeeVerifier.purpose("too short"));
        assertEquals("Payout account verification for Craves",CashfreePayeeVerifier.purpose("x".repeat(101)));
        assertEquals("Verifying a payout account for Craves",CashfreePayeeVerifier.purpose(" Verifying a payout account for Craves "));
    }
    @Test void withTheCheckSwitchedOffEveryAccountPassesAndCashfreeIsNeverAsked() {
        var off=new CashfreePayeeVerifier(null,null,RestClient.builder().baseUrl(BASE).build(),"TEST_ONLY_ID","NONSECRET_TEST_VALUE",false);
        assertFalse(off.required());
        assertEquals(Outcome.MATCH,off.check(UUID.randomUUID(),upi).outcome());
        assertEquals(Outcome.MATCH,off.kept(UUID.randomUUID()));
        assertEquals("UNAVAILABLE",off.show(bank).status());
        server.verify();
    }
    @Test void aUpiIdIsAskedByPennyDropWithConsent() {
        server.expect(requestTo(BASE+"/upi/penny-drop")).andExpect(method(HttpMethod.POST))
            .andExpect(jsonPath("$.verification_id").value("a_1")).andExpect(jsonPath("$.vpa").value("sita@okaxis")).andExpect(jsonPath("$.name").value("Sita Devi"))
            .andExpect(jsonPath("$.user_consent.obtained").value(true)).andExpect(jsonPath("$.user_consent.type").value("EXPLICIT"))
            .andExpect(jsonPath("$.user_consent.purpose").value("Payout account verification for Craves"))
            .andRespond(withSuccess("{\"reference_id\":9001,\"status\":\"VALID\",\"name_at_bank\":\"SITA DEVI\",\"name_match_score\":\"95\",\"name_match_result\":\"MATCH\"}",MediaType.APPLICATION_JSON));
        assertEquals(Outcome.MATCH,verifier.verdict("a_1",upi).outcome());server.verify();
        answers("/upi/penny-drop","{\"reference_id\":9002,\"status\":\"ACCOUNT_BLOCKED\"}");
        assertEquals(Outcome.INVALID,verifier.verdict("a_2",upi).outcome());
    }
    @Test void withoutAScoreTheBanksNameMustBeThePayeesExactly() {
        answers("/upi/penny-drop","{\"reference_id\":9001,\"status\":\"VALID\",\"name_at_bank\":\"sita  DEVI\"}");
        assertEquals(Outcome.MATCH,verifier.verdict("a_1",upi).outcome());
        answers("/upi/penny-drop","{\"reference_id\":9002,\"status\":\"VALID\",\"name_at_bank\":\"Sita D\"}");
        assertEquals(Outcome.MISMATCH,verifier.verdict("a_2",upi).outcome());
        answers("/upi/penny-drop","{\"reference_id\":9003,\"status\":\"VALID\"}");
        assertEquals(Outcome.MISMATCH,verifier.verdict("a_3",upi).outcome());
    }
    @Test void noAnswerIsNeverAVerdict() {
        server.expect(requestTo(BASE+"/bank-account/sync")).andRespond(withStatus(HttpStatus.BAD_REQUEST).contentType(MediaType.APPLICATION_JSON)
            .body("{\"type\":\"validation_error\",\"code\":\"invalid_request\",\"message\":\"service not enabled for this account.\"}"));
        var refused=assertThrows(RuntimeException.class,()->verifier.verdict("a_1",bank));
        assertEquals("400 invalid_request \"service not enabled for this account.\"",CashfreePayeeVerifier.said(refused));
        var echo=new org.springframework.web.client.HttpClientErrorException(HttpStatus.BAD_REQUEST,"Bad Request",
            "{\"code\":\"vpa_value_invalid\",\"message\":\"vpa sita@okaxis for 123456789012 should be valid.\"}".getBytes(java.nio.charset.StandardCharsets.UTF_8),java.nio.charset.StandardCharsets.UTF_8);
        assertEquals("400 vpa_value_invalid \"vpa *** for *** should be valid.\"",CashfreePayeeVerifier.said(echo));
        assertEquals("IllegalStateException",CashfreePayeeVerifier.said(new IllegalStateException("x")));
        answers("/bank-account/sync","{}");
        assertThrows(IllegalStateException.class,()->verifier.verdict("a_2",bank));
    }
}
