package in.craves.integration.payout;

import in.craves.integration.payout.CashfreePayeeVerifier.Outcome;
import in.craves.integration.payout.bank.BankDataCipher;
import in.craves.integration.payout.bank.BankOnboardingModels.Details;
import java.util.Base64;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.ExpectedCount;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.*;
import static org.springframework.test.web.client.response.MockRestResponseCreators.*;

/** The bank's name shown to a payee while they type their payout details, against a real database with Cashfree stood in for. */
@EnabledIfEnvironmentVariable(named="LEDGER_TEST_JDBC_URL",matches=".+")
class CashfreePayeeNameDatabaseTest {
    static final String BASE="https://api.cashfree.com/verification";
    ChefPayoutDatabaseTest f;CashfreePayeeVerifier verifier;MockRestServiceServer server;
    final UUID owner=UUID.randomUUID();
    Details upi(String id) {return new Details(owner,null,"Sita Devi",null,null,id,null);}
    @BeforeEach void setup() throws Exception {
        f=new ChefPayoutDatabaseTest();f.setup();
        var builder=RestClient.builder().baseUrl(BASE);server=MockRestServiceServer.bindTo(builder).build();
        var cipher=new BankDataCipher(f.json,"test","{\"test\":\""+Base64.getEncoder().encodeToString(new byte[32])+"\"}");
        verifier=new CashfreePayeeVerifier(f.jdbc,cipher,builder.build(),"TEST_ONLY_ID","NONSECRET_TEST_VALUE",true);
    }
    @Test void thePayeeSeesTheBanksNameOnceAndAnAccountSavedAfterThatIsTheirs() {
        server.expect(ExpectedCount.once(),requestTo(BASE+"/upi/penny-drop")).andExpect(jsonPath("$.vpa").value("sita@okaxis"))
            .andRespond(withSuccess("{\"reference_id\":9001,\"status\":\"VALID\",\"name_at_bank\":\"SITA D\",\"name_match_score\":\"40\"}",MediaType.APPLICATION_JSON));
        var shown=verifier.show(upi("sita@okaxis"));assertEquals("FOUND",shown.status());assertEquals("SITA D",shown.nameAtBank());
        assertEquals("SITA D",verifier.show(upi("sita@okaxis")).nameAtBank());server.verify();
        assertFalse(f.jdbc.queryForObject("SELECT account_fingerprint FROM payment_schema.cashfree_payee_name_shown",String.class).contains("sita"));
        // Saved afterwards under any id: paid on the payee's own confirmation, with no second question and no score.
        UUID saved=UUID.randomUUID();
        assertEquals(Outcome.MATCH,verifier.check(saved,upi("sita@okaxis")).outcome());assertEquals(Outcome.MATCH,verifier.check(saved,upi("sita@okaxis")).outcome());
        // The same account under someone else's name was never shown to them.
        server.reset();server.expect(requestTo(BASE+"/upi/penny-drop")).andRespond(withSuccess("{\"reference_id\":9002,\"status\":\"VALID\",\"name_at_bank\":\"SITA D\",\"name_match_score\":\"40\"}",MediaType.APPLICATION_JSON));
        assertEquals(Outcome.MISMATCH,verifier.check(UUID.randomUUID(),new Details(UUID.randomUUID(),null,"Ravi Kumar",null,null,"sita@okaxis",null)).outcome());
        // A saved account with an automatic MISMATCH: once its owner has seen the name and saved it again, it is theirs.
        UUID old=UUID.randomUUID();
        f.jdbc.update("INSERT INTO payment_schema.cashfree_payee_verification(account_id,outcome) VALUES (?,'MISMATCH')",old);
        assertTrue(verifier.confirmShown(old,upi("sita@okaxis")));assertEquals(Outcome.MATCH,verifier.kept(old));
        assertFalse(verifier.confirmShown(UUID.randomUUID(),upi("never@okaxis")));assertNull(verifier.kept(UUID.randomUUID()));
    }
    @Test void aDeadAccountAnOutageAndTheDailyLimitNeverConfirmAnything() {
        server.expect(requestTo(BASE+"/upi/penny-drop")).andRespond(withSuccess("{\"reference_id\":9001,\"status\":\"INVALID\"}",MediaType.APPLICATION_JSON));
        assertEquals("INVALID",verifier.show(upi("gone@okaxis")).status());
        server.reset();server.expect(requestTo(BASE+"/upi/penny-drop")).andRespond(withStatus(HttpStatus.BAD_GATEWAY));
        assertEquals("UNAVAILABLE",verifier.show(upi("down@okaxis")).status());
        assertEquals(1,f.count("cashfree_payee_name_shown"));
        server.reset();server.expect(ExpectedCount.times(4),requestTo(BASE+"/upi/penny-drop")).andRespond(withSuccess("{\"reference_id\":9002,\"status\":\"VALID\",\"name_at_bank\":\"SITA DEVI\"}",MediaType.APPLICATION_JSON));
        for(int n=0;n<4;n++) assertEquals("FOUND",verifier.show(upi("sita"+n+"@okaxis")).status());
        assertEquals("LIMIT",verifier.show(upi("sita9@okaxis")).status());server.verify();
        var off=new CashfreePayeeVerifier(f.jdbc,null,RestClient.create(),"","",true);
        assertEquals("UNAVAILABLE",off.show(upi("sita@okaxis")).status());
        // Details Cashfree refuses as not an account (400 with a field code) are an answer, not an outage.
        server.reset();server.expect(requestTo(BASE+"/upi/penny-drop")).andRespond(withStatus(HttpStatus.BAD_REQUEST).contentType(MediaType.APPLICATION_JSON)
            .body("{\"type\":\"validation_error\",\"code\":\"vpa_value_invalid\",\"message\":\"vpa should be valid.\"}"));
        assertEquals("INVALID",verifier.show(new Details(UUID.randomUUID(),null,"Sita Devi",null,null,"bad@nowhere",null)).status());
    }
}
