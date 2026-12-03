package in.craves.integration.payout;

import com.fasterxml.jackson.databind.JsonNode;
import in.craves.integration.payout.bank.BankOnboardingModels;
import java.math.BigDecimal;
import java.net.http.HttpClient;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

/**
 * Asks the payee's bank, once per saved account, whose account it is (Cashfree Secure ID: a one-rupee penny drop to a
 * bank account or a UPI ID) and compares the bank's name with the payee's. The answer is kept, so an account is paid
 * for once. Its keys are the Verification Suite keys, not the Payouts keys. The bank's name is never stored.
 */
@Component
public class CashfreePayeeVerifier {
    private static final Logger LOG=LoggerFactory.getLogger(CashfreePayeeVerifier.class);
    /** UNKNOWN: no answer yet (keys missing, Cashfree or the bank did not answer, another replica is asking). */
    public enum Outcome {MATCH,MISMATCH,INVALID,UNKNOWN}
    public record Verdict(Outcome outcome,String reference) {}
    private final JdbcTemplate jdbc;private final RestClient client;private final String clientId,clientSecret;
    private final boolean required;private final BigDecimal minimumScore;
    @Autowired
    public CashfreePayeeVerifier(JdbcTemplate jdbc,RestClient.Builder builder,
        @Value("${craves.cashfree.verification.base-url:https://api.cashfree.com/verification}") String baseUrl,
        @Value("${craves.cashfree.verification.client-id:}") String clientId,@Value("${craves.cashfree.verification.client-secret:}") String clientSecret,
        @Value("${craves.cashfree.verification.required:true}") boolean required,
        @Value("${craves.cashfree.verification.minimum-name-score:85}") BigDecimal minimumScore) {
        this.jdbc=jdbc;this.clientId=clientId;this.clientSecret=clientSecret;this.required=required;this.minimumScore=minimumScore;
        var http=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).followRedirects(HttpClient.Redirect.NEVER).build();
        var factory=new JdkClientHttpRequestFactory(http);factory.setReadTimeout(Duration.ofSeconds(40));
        this.client=builder.clone().baseUrl(baseUrl).requestFactory(factory).build();
    }
    CashfreePayeeVerifier(JdbcTemplate jdbc,RestClient client,String clientId,String clientSecret,boolean required) {
        this.jdbc=jdbc;this.client=client;this.clientId=clientId;this.clientSecret=clientSecret;this.required=required;this.minimumScore=new BigDecimal("85");
    }
    /** false: the owner switched the check off (CRAVES_CASHFREE_VERIFICATION_REQUIRED=false) and payouts go out unchecked. */
    public boolean required() {return required;}
    /** account: the saved payout details' own id (a chef's bank request, a rider's payout account). */
    public Verdict check(UUID account,BankOnboardingModels.Details payee) {
        var kept=jdbc.query("SELECT outcome,reference FROM payment_schema.cashfree_payee_verification WHERE account_id=?",(rs,n)->new Verdict(Outcome.valueOf(rs.getString(1)),rs.getString(2)),account);
        if(!kept.isEmpty() && kept.getFirst().outcome()!=Outcome.UNKNOWN) return kept.getFirst();
        if(clientId.isBlank() || clientSecret.isBlank()) return new Verdict(Outcome.UNKNOWN,null);
        // One replica asks; a claim left by a crash is taken over after ten minutes. Each ask costs money.
        if(jdbc.update("INSERT INTO payment_schema.cashfree_payee_verification(account_id,outcome) VALUES (?,'UNKNOWN') ON CONFLICT(account_id) DO UPDATE SET checked_at=now() WHERE cashfree_payee_verification.outcome='UNKNOWN' AND cashfree_payee_verification.checked_at<now()-interval '10 minutes'",account)==0)
            return new Verdict(Outcome.UNKNOWN,null);
        try {
            var verdict=ask(account.toString().replace("-","")+"_"+System.currentTimeMillis(),payee);
            jdbc.update("UPDATE payment_schema.cashfree_payee_verification SET outcome=?,reference=?,checked_at=now() WHERE account_id=?",verdict.outcome().name(),verdict.reference(),account);
            if(verdict.outcome()!=Outcome.MATCH) LOG.error("CRAVES_ALERT alert=CASHFREE_PAYEE_NOT_VERIFIED account={} outcome={} reference={} nothing is paid to this account",account,verdict.outcome(),verdict.reference());
            return verdict;
        } catch(RuntimeException e) {
            // No answer is not a refusal: free the claim so the next look asks again.
            jdbc.update("DELETE FROM payment_schema.cashfree_payee_verification WHERE account_id=? AND outcome='UNKNOWN'",account);
            LOG.error("CRAVES_ALERT alert=CASHFREE_PAYEE_VERIFICATION_UNAVAILABLE account={} {} (is Secure ID enabled, funded and this server whitelisted?)",account,e.getClass().getSimpleName());
            return new Verdict(Outcome.UNKNOWN,null);
        }
    }
    /** One paid question to Cashfree. id: at most 50 letters, digits and underscores, new for every ask. */
    Verdict ask(String id,BankOnboardingModels.Details payee) {
        boolean upi=payee.ifsc()==null;String name=name(payee.name());
        JsonNode body=upi
            ?client.post().uri("/upi/penny-drop").headers(this::keys).body(Map.of("verification_id",id,"vpa",payee.accountNumber(),"name",name,
                "user_consent",Map.of("obtained",true,"type","EXPLICIT","timestamp",Instant.now().truncatedTo(ChronoUnit.SECONDS).toString(),"purpose","Payout_account_verification_for_Craves")))
                .retrieve().body(JsonNode.class)
            :client.post().uri("/bank-account/sync").headers(this::keys).body(Map.of("bank_account",payee.accountNumber(),"ifsc",payee.ifsc(),"name",name))
                .retrieve().body(JsonNode.class);
        if(body==null) throw new IllegalStateException("PAYEE_VERIFICATION_EMPTY");
        String status=body.path(upi?"status":"account_status").asText(),reference=body.path("reference_id").asText(null);
        if(!"VALID".equals(status)) {
            if(status.isEmpty()) throw new IllegalStateException("PAYEE_VERIFICATION_UNREADABLE");
            return new Verdict(Outcome.INVALID,reference);
        }
        String score=body.path("name_match_score").asText(""),atBank=body.path("name_at_bank").asText("");
        // Cashfree's score (0 to 100) when it gives one; otherwise the bank's name must be the payee's name exactly.
        boolean same=score.matches("[0-9]{1,3}(\\.[0-9]+)?")?new BigDecimal(score).compareTo(minimumScore)>=0
            :!atBank.isBlank() && BankOnboardingModels.normalizeName(atBank).equals(BankOnboardingModels.normalizeName(payee.name()));
        return new Verdict(same?Outcome.MATCH:Outcome.MISMATCH,reference);
    }
    private void keys(org.springframework.http.HttpHeaders h) {h.set("x-client-id",clientId);h.set("x-client-secret",clientSecret);h.set("x-api-version","2024-12-01");}
    /** Cashfree accepts letters, digits, spaces and . - / & in a name, 100 characters at most. */
    private static String name(String value) {
        String clean=value==null?"":value.replaceAll("[^A-Za-z0-9 .&/-]"," ").replaceAll(" +"," ").trim();
        return clean.substring(0,Math.min(clean.length(),100));
    }
}
