package in.craves.integration.payout;

import com.fasterxml.jackson.databind.JsonNode;
import in.craves.integration.ledger.LedgerMoney;
import java.net.http.HttpClient;
import java.time.Duration;
import java.util.Map;
import java.util.Set;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.RestClient;

/**
 * Cashfree Payouts V2 transfers (https://www.cashfree.com/docs/api-reference/payouts/v2). The keys are the Payouts keys,
 * not the payment gateway's, and Cashfree only answers the server address whitelisted in its dashboard.
 */
@Component
public class CashfreePayoutClient {
    /** transferId: at most 40 letters, digits and underscores. ifsc null: account is a UPI ID. */
    public record Transfer(String transferId,String name,String account,String ifsc,String amount) {
        @Override public String toString() {return "Transfer["+transferId+"]";}
    }
    public enum Outcome {PAID,WAIT,RETRY,FUND_AND_RETRY,FAILED}
    public record Receipt(String cfTransferId,String status,String statusCode,String utr) {
        /** PAID only once the payee's bank confirmed the credit, which is what Cashfree says to reconcile on. */
        public Outcome outcome() {
            if("SUCCESS".equals(status)) return "COMPLETED".equals(statusCode)?Outcome.PAID:Outcome.WAIT;
            // A refused repeat of a transfer id says nothing about the first one.
            if(!FINAL.contains(status) || statusCode.contains("DUPLICATE")) return Outcome.WAIT;
            if("INSUFFICIENT_BALANCE".equals(statusCode)) return Outcome.FUND_AND_RETRY;
            return "REVERSED".equals(status) || "MANUALLY_REJECTED".equals(status) || PAYEE_FAULTS.contains(statusCode)?Outcome.FAILED:Outcome.RETRY;
        }
    }
    private static final Set<String> FINAL=Set.of("FAILED","REJECTED","REVERSED","MANUALLY_REJECTED");
    // Sending again cannot help: the account or UPI ID is wrong, closed or refuses the money.
    private static final Set<String> PAYEE_FAULTS=Set.of("INVALID_BENE_ACCOUNT_OR_IFSC","INVALID_BENE_VPA","INVALID_IFSC_FAIL","INVALID_ACCOUNT_FAIL",
        "ACCOUNT_BLOCKED","NRE_ACCOUNT_FAIL","ACCOUNT_DOES_NOT_EXIST","BENE_BANK_DECLINED","RETURNED_FROM_BENEFICIARY","DEST_LIMIT_REACHED",
        "BANK_ACCOUNT_INVALID","BANK_IFSC_INVALID","VPA_INVALID","NAME_INVALID","BENE_BLACKLISTED","INVALID_PAYMENT_INSTRUMENT");
    private final RestClient client;private final String clientId,clientSecret;
    @Autowired
    public CashfreePayoutClient(RestClient.Builder builder,
        @Value("${craves.cashfree.payouts.base-url:https://api.cashfree.com/payout}") String baseUrl,
        @Value("${craves.cashfree.payouts.client-id:}") String clientId,@Value("${craves.cashfree.payouts.client-secret:}") String clientSecret) {
        this.clientId=clientId;this.clientSecret=clientSecret;
        var http=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).followRedirects(HttpClient.Redirect.NEVER).build();
        var factory=new JdkClientHttpRequestFactory(http);factory.setReadTimeout(Duration.ofSeconds(20));
        this.client=builder.clone().baseUrl(baseUrl).requestFactory(factory).build();
    }
    CashfreePayoutClient(RestClient client,String clientId,String clientSecret) {this.client=client;this.clientId=clientId;this.clientSecret=clientSecret;}
    public boolean ready() {return !clientId.isBlank() && !clientSecret.isBlank();}
    /** Asks Cashfree to pay. The answer decides nothing: what happened to a transfer is only ever read with fetch. */
    public void submit(Transfer t) {
        requireReady();validate(t.transferId(),t.amount());
        boolean upi=t.ifsc()==null;
        if(t.account()==null || t.account().isBlank()) throw new IllegalArgumentException("Payee account is required");
        client.post().uri("/transfers").headers(this::keys)
            .body(Map.of("transfer_id",t.transferId(),"transfer_amount",LedgerMoney.parse(t.amount()),"transfer_currency","INR",
                "transfer_mode",upi?"upi":"banktransfer","transfer_remarks","Craves payout",
                "beneficiary_details",Map.of("beneficiary_name",name(t.name()),"beneficiary_instrument_details",
                    upi?Map.of("vpa",t.account()):Map.of("bank_account_number",t.account(),"bank_ifsc",t.ifsc()))))
            .retrieve().toBodilessEntity();
    }
    /** The transfer as Cashfree has it, or null when it has never seen this id. */
    public Receipt fetch(String transferId,String amount) {
        requireReady();validate(transferId,amount);
        JsonNode body;
        try {
            body=client.get().uri("/transfers?transfer_id={id}",transferId).headers(this::keys).retrieve().body(JsonNode.class);
        } catch(HttpClientErrorException.NotFound missing) {
            // Any other 404 (a wrong address, say) must not read as "never sent".
            if(missing.getResponseBodyAsString().contains("transfer_id_not_found")) return null;
            throw missing;
        }
        if(body==null || !transferId.equals(body.path("transfer_id").asText()) || !body.path("transfer_amount").isNumber()
            || body.path("transfer_amount").decimalValue().compareTo(LedgerMoney.parse(amount))!=0
            || body.path("status").asText().isEmpty()) throw new IllegalStateException("PAYOUT_PROVIDER_CONTEXT_MISMATCH");
        return new Receipt(body.path("cf_transfer_id").asText(),body.path("status").asText(),body.path("status_code").asText(),
            body.path("transfer_utr").isTextual() && !body.path("transfer_utr").asText().isBlank()?body.path("transfer_utr").asText():null);
    }
    private void keys(org.springframework.http.HttpHeaders h) {h.set("x-client-id",clientId);h.set("x-client-secret",clientSecret);h.set("x-api-version","2024-01-01");}
    private void requireReady() {if(!ready()) throw new IllegalStateException("CASHFREE_PAYOUT_ACCOUNT_NOT_READY");}
    private static void validate(String transferId,String amount) {
        if(transferId==null || !transferId.matches("[A-Za-z0-9_]{1,40}") || LedgerMoney.parse(amount).signum()<=0) throw new IllegalArgumentException("Invalid payout transfer");
    }
    /** Cashfree accepts letters and spaces only in a payee name. */
    static String name(String value) {
        String clean=value==null?"":value.replaceAll("[^A-Za-z ]"," ").replaceAll(" +"," ").trim();
        return clean.isEmpty()?"Craves payee":clean.substring(0,Math.min(clean.length(),100));
    }
}
