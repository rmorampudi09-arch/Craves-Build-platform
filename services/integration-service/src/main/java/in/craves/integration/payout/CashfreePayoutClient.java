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
    /**
     * transferId: at most 40 letters, digits and underscores. ifsc null: account is a UPI ID.
     * beneficiaryId: a beneficiary already added at Cashfree, which the transfer then names instead of carrying the account.
     */
    public record Transfer(String transferId,String name,String account,String ifsc,String amount,String beneficiaryId) {
        public Transfer(String transferId,String name,String account,String ifsc,String amount) {this(transferId,name,account,ifsc,amount,null);}
        @Override public String toString() {return "Transfer["+transferId+"]";}
    }
    /** A payee as Cashfree holds it. READY: it can be paid by id. WAIT: Cashfree is still verifying it. INVALID: Cashfree will not pay it. */
    public enum BeneficiaryState {READY,WAIT,INVALID}
    public record Beneficiary(String id,BeneficiaryState state,String status) {}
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
    private String fundSource="";
    /** The Cashfree fund source transfers are paid from (a connected bank account's id); empty: Cashfree's default, the wallet. */
    @Autowired
    public void fundSource(@Value("${craves.cashfree.payouts.fundsource-id:}") String id) {this.fundSource=id==null?"":id.trim();}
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
        Map<String,Object> instrument=upi?Map.of("vpa",t.account()):Map.of("bank_account_number",t.account(),"bank_ifsc",t.ifsc());
        Map<String,Object> payee=t.beneficiaryId()!=null?Map.of("beneficiary_id",t.beneficiaryId())
            :Map.of("beneficiary_name",name(t.name()),"beneficiary_instrument_details",instrument);
        var body=new java.util.LinkedHashMap<String,Object>();
        body.put("transfer_id",t.transferId());body.put("transfer_amount",LedgerMoney.parse(t.amount()));body.put("transfer_currency","INR");
        body.put("transfer_mode",upi?"upi":"banktransfer");body.put("transfer_remarks","Craves payout");body.put("beneficiary_details",payee);
        // Cashfree spells it fundsource_id.
        if(!fundSource.isEmpty()) body.put("fundsource_id",fundSource);
        client.post().uri("/transfers").headers(this::keys).body(body).retrieve().toBodilessEntity();
    }
    /**
     * Cashfree's documented order is: add the beneficiary, see it verified, then pay it by its id. This adds the payee's
     * bank account under our id (one per saved account) with the phone and email we hold, or finds it when it is there.
     * An account Cashfree already holds under another id (it makes one itself for a transfer that carried the account
     * inline, without phone or email) is removed and added again under ours; if it cannot be removed it is used as it is.
     * Safe to repeat.
     */
    public Beneficiary beneficiary(String id,String name,String account,String ifsc,String email,String phone) {
        requireReady();
        if(id==null || !id.matches("[A-Za-z0-9_]{1,50}")) throw new IllegalArgumentException("Invalid beneficiary id");
        if(account==null || account.isBlank() || ifsc==null || ifsc.isBlank()) throw new IllegalArgumentException("A bank account and IFSC are required");
        var held=find("/beneficiary?beneficiary_id={id}",id);
        if(held!=null) return held;
        for(int attempt=0;attempt<2;attempt++) {
            try {
                var contact=new java.util.LinkedHashMap<String,Object>();
                if(email!=null && email.matches("[^@\\s]{1,100}@[^@\\s]{1,90}")) contact.put("beneficiary_email",email);
                String digits=phone==null?"":phone.replaceAll("\\D","");
                if(digits.length()>=10) {contact.put("beneficiary_phone",digits.substring(digits.length()-10));contact.put("beneficiary_country_code","+91");}
                var body=new java.util.LinkedHashMap<String,Object>();
                body.put("beneficiary_id",id);body.put("beneficiary_name",name(name));
                body.put("beneficiary_instrument_details",Map.of("bank_account_number",account,"bank_ifsc",ifsc));
                if(!contact.isEmpty()) body.put("beneficiary_contact_details",contact);
                return state(client.post().uri("/beneficiary").headers(this::keys).body(body).retrieve().body(JsonNode.class));
            } catch(HttpClientErrorException.Conflict exists) {
                // Someone added our id between the look and the add.
                var other=exists.getResponseBodyAsString().contains("beneficiary_id_already_exists")?find("/beneficiary?beneficiary_id={id}",id):null;
                if(other!=null) return other;
                other=find("/beneficiary?bank_account_number={account}&bank_ifsc={ifsc}",account,ifsc);
                if(other==null) throw exists;
                if(attempt>0) return other;
                try {client.delete().uri("/beneficiary?beneficiary_id={id}",other.id()).headers(this::keys).retrieve().toBodilessEntity();}
                catch(HttpClientErrorException kept) {return other;}
            }
        }
        throw new IllegalStateException("PAYOUT_PROVIDER_BENEFICIARY_NOT_ADDED");
    }
    /** The beneficiary Cashfree holds for this lookup, or null when it has none. */
    private Beneficiary find(String uri,Object... values) {
        try {
            return state(client.get().uri(uri,values).headers(this::keys).retrieve().body(JsonNode.class));
        } catch(HttpClientErrorException.NotFound missing) {
            if(missing.getResponseBodyAsString().contains("beneficiary_not_found")) return null;
            throw missing;
        }
    }
    private static Beneficiary state(JsonNode body) {
        String id=body==null?"":body.path("beneficiary_id").asText(),status=body==null?"":body.path("beneficiary_status").asText();
        if(id.isEmpty() || status.isEmpty()) throw new IllegalStateException("PAYOUT_PROVIDER_CONTEXT_MISMATCH");
        // VERIFIED is the only status Cashfree calls available for payouts; INITIATED is its verification still running.
        return new Beneficiary(id,"VERIFIED".equals(status)?BeneficiaryState.READY:"INITIATED".equals(status)?BeneficiaryState.WAIT:BeneficiaryState.INVALID,status);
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
