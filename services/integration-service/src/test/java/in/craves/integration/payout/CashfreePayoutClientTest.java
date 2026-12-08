package in.craves.integration.payout;

import in.craves.integration.payout.CashfreePayoutClient.Outcome;
import in.craves.integration.payout.CashfreePayoutClient.Receipt;
import in.craves.integration.payout.CashfreePayoutClient.Transfer;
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

class CashfreePayoutClientTest {
    static final String BASE="https://api.cashfree.com/payout",ID="c0123456789abcdef0123456789abcdef_0";
    CashfreePayoutClient client;MockRestServiceServer server;
    @BeforeEach void setup() {
        var builder=RestClient.builder().baseUrl(BASE);server=MockRestServiceServer.bindTo(builder).build();
        client=new CashfreePayoutClient(builder.build(),"TEST_ONLY_ID","NONSECRET_TEST_VALUE");
    }
    String found(String amount,String status,String code) {
        return "{\"transfer_id\":\""+ID+"\",\"cf_transfer_id\":\"777\",\"status\":\""+status+"\",\"status_code\":\""+code+"\",\"transfer_amount\":"+amount+",\"transfer_utr\":\"123456789012\"}";
    }
    @Test void bankTransferCarriesTheAccountInlineUnderOurTransferId() {
        server.expect(requestTo(BASE+"/transfers")).andExpect(method(HttpMethod.POST))
            .andExpect(header("x-client-id","TEST_ONLY_ID")).andExpect(header("x-client-secret","NONSECRET_TEST_VALUE")).andExpect(header("x-api-version","2024-01-01"))
            .andExpect(jsonPath("$.transfer_id").value(ID)).andExpect(jsonPath("$.transfer_amount").value(338.52)).andExpect(jsonPath("$.transfer_mode").value("banktransfer"))
            .andExpect(jsonPath("$.beneficiary_details.beneficiary_name").value("Sita Devi Jr"))
            .andExpect(jsonPath("$.beneficiary_details.beneficiary_instrument_details.bank_account_number").value("123456789012"))
            .andExpect(jsonPath("$.beneficiary_details.beneficiary_instrument_details.bank_ifsc").value("HDFC0001234"))
            .andRespond(withSuccess("{\"status\":\"RECEIVED\"}",MediaType.APPLICATION_JSON));
        client.submit(new Transfer(ID,"=Sita  Devi-Jr.","123456789012","HDFC0001234","338.52"));server.verify();
    }
    @Test void aUpiIdGoesAsUpi() {
        server.expect(requestTo(BASE+"/transfers")).andExpect(jsonPath("$.transfer_mode").value("upi"))
            .andExpect(jsonPath("$.beneficiary_details.beneficiary_instrument_details.vpa").value("sita@okaxis"))
            .andRespond(withSuccess("{}",MediaType.APPLICATION_JSON));
        client.submit(new Transfer(ID,"Sita","sita@okaxis",null,"50.00"));server.verify();
    }
    @Test void onlyCashfreeSayingItNeverSawTheIdReadsAsNeverSent() {
        server.expect(requestTo(BASE+"/transfers?transfer_id="+ID)).andExpect(method(HttpMethod.GET))
            .andRespond(withStatus(HttpStatus.NOT_FOUND).contentType(MediaType.APPLICATION_JSON).body("{\"type\":\"invalid_request_error\",\"code\":\"transfer_id_not_found\"}"));
        assertNull(client.fetch(ID,"338.52"));
        server.reset();
        server.expect(requestTo(BASE+"/transfers?transfer_id="+ID)).andRespond(withStatus(HttpStatus.NOT_FOUND).body("<html>no such page</html>"));
        assertThrows(RuntimeException.class,()->client.fetch(ID,"338.52"));
    }
    @Test void aTransferForAnotherAmountNeverConfirmsThisPayout() {
        server.expect(requestTo(BASE+"/transfers?transfer_id="+ID)).andRespond(withSuccess(found("338.52","SUCCESS","COMPLETED"),MediaType.APPLICATION_JSON));
        var receipt=client.fetch(ID,"338.52");assertEquals(Outcome.PAID,receipt.outcome());assertEquals("123456789012",receipt.utr());assertEquals("777",receipt.cfTransferId());
        server.reset();
        server.expect(requestTo(BASE+"/transfers?transfer_id="+ID)).andRespond(withSuccess(found("338.53","SUCCESS","COMPLETED"),MediaType.APPLICATION_JSON));
        assertThrows(IllegalStateException.class,()->client.fetch(ID,"338.52"));
    }
    @Test void outcomesNeverCallMoneyPaidOrLostTooEarly() {
        assertEquals(Outcome.PAID,new Receipt("1","SUCCESS","COMPLETED","u").outcome());
        assertEquals(Outcome.WAIT,new Receipt("1","SUCCESS","SENT_TO_BENEFICIARY","u").outcome());
        for(String open:new String[]{"RECEIVED","PENDING","QUEUED","APPROVAL_PENDING","VALIDATION_PENDING","SOMETHING_NEW"}) assertEquals(Outcome.WAIT,new Receipt("1",open,"",null).outcome());
        assertEquals(Outcome.WAIT,new Receipt("1","REJECTED","DUPLICATE_TRANSFER",null).outcome());
        assertEquals(Outcome.FUND_AND_RETRY,new Receipt("1","REJECTED","INSUFFICIENT_BALANCE",null).outcome());
        assertEquals(Outcome.RETRY,new Receipt("1","FAILED","NPCI_UNAVAILABLE",null).outcome());
        assertEquals(Outcome.FAILED,new Receipt("1","FAILED","INVALID_BENE_ACCOUNT_OR_IFSC",null).outcome());
        assertEquals(Outcome.FAILED,new Receipt("1","REVERSED","FAILED",null).outcome());
        assertEquals(Outcome.FAILED,new Receipt("1","MANUALLY_REJECTED","MANUALLY_REJECTED",null).outcome());
    }
    @Test void withoutKeysNothingIsSent() {
        var off=new CashfreePayoutClient(RestClient.create(),"","");
        assertFalse(off.ready());assertThrows(IllegalStateException.class,()->off.submit(new Transfer(ID,"A","123456789012","HDFC0001234","1.00")));
        assertThrows(IllegalArgumentException.class,()->client.submit(new Transfer("has-a-hyphen","A","123456789012","HDFC0001234","1.00")));
    }
}
