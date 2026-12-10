package in.craves.integration.payout;

import com.fasterxml.jackson.databind.JsonNode;
import in.craves.integration.payout.bank.BankDataCipher;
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
 * for once. Its keys are the Verification Suite keys, not the Payouts keys.
 * show() is the same question asked while a chef or rider types their payout details: they are shown the bank's name
 * and decide themselves whether it is their account. An account saved after that needs no score.
 */
@Component
public class CashfreePayeeVerifier {
    private static final Logger LOG=LoggerFactory.getLogger(CashfreePayeeVerifier.class);
    /** Cashfree refused the underscored wording (400 purpose_value_invalid); its own example is plain words, 20 to 100 characters. */
    static final String PURPOSE=purpose(System.getenv("CRAVES_CASHFREE_CONSENT_PURPOSE"));
    static String purpose(String setting) {
        return setting!=null && setting.strip().length()>=20 && setting.strip().length()<=100 ? setting.strip() : "Payout account verification for Craves";
    }
    /** UNKNOWN: no answer yet (keys missing, Cashfree or the bank did not answer, another replica is asking). */
    public enum Outcome {MATCH,MISMATCH,INVALID,UNKNOWN}
    public record Verdict(Outcome outcome,String reference) {}
    /** status: FOUND (nameAtBank is the bank's name), INVALID (no such account), LIMIT (five a day), UNAVAILABLE. */
    public record Shown(String status,String nameAtBank) {
        @Override public String toString() {return "Shown["+status+"]";}
    }
    record Answer(boolean valid,String nameAtBank,String score,String reference) {}
    private final BankDataCipher cipher;
    private final JdbcTemplate jdbc;private final RestClient client;private final String clientId,clientSecret;
    private final boolean required;private final BigDecimal minimumScore;
    @Autowired
    public CashfreePayeeVerifier(JdbcTemplate jdbc,BankDataCipher cipher,RestClient.Builder builder,
        @Value("${craves.cashfree.verification.base-url:https://api.cashfree.com/verification}") String baseUrl,
        @Value("${craves.cashfree.verification.client-id:}") String clientId,@Value("${craves.cashfree.verification.client-secret:}") String clientSecret,
        @Value("${craves.cashfree.verification.required:true}") boolean required,
        @Value("${craves.cashfree.verification.minimum-name-score:85}") BigDecimal minimumScore) {
        this.jdbc=jdbc;this.cipher=cipher;this.clientId=clientId;this.clientSecret=clientSecret;this.required=required;this.minimumScore=minimumScore;
        var http=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).followRedirects(HttpClient.Redirect.NEVER).build();
        var factory=new JdkClientHttpRequestFactory(http);factory.setReadTimeout(Duration.ofSeconds(40));
        this.client=builder.clone().baseUrl(baseUrl).requestFactory(factory).build();
    }
    CashfreePayeeVerifier(JdbcTemplate jdbc,BankDataCipher cipher,RestClient client,String clientId,String clientSecret,boolean required) {
        this.jdbc=jdbc;this.cipher=cipher;this.client=client;this.clientId=clientId;this.clientSecret=clientSecret;this.required=required;this.minimumScore=new BigDecimal("85");
    }
    /** false: the owner switched the check off (CRAVES_CASHFREE_VERIFICATION_REQUIRED=false) and payouts go out unchecked. */
    public boolean required() {return required;}
    /** The verdict already kept for a saved account, without asking Cashfree. Null: not checked yet. */
    public Outcome kept(UUID account) {
        if(!required) return Outcome.MATCH;
        var kept=jdbc.query("SELECT outcome FROM payment_schema.cashfree_payee_verification WHERE account_id=?",(rs,n)->Outcome.valueOf(rs.getString(1)),account);
        return kept.isEmpty()?null:kept.getFirst();
    }
    /** True when this payee was shown the bank's name for exactly these details: check() then answers without asking again. */
    public boolean shown(BankOnboardingModels.Details payee) {
        return cipher.ready() && Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM payment_schema.cashfree_payee_name_shown WHERE owner_id=? AND account_fingerprint=? AND valid)",Boolean.class,payee.chefId(),fingerprint(payee)));
    }
    /**
     * The payee was shown the bank's name for exactly these details and saved them: that is their own confirmation, and it
     * also settles an earlier automatic MISMATCH for this saved account (owner's rule: show the name, the payee decides).
     * An account the bank could not find stays INVALID. False when the name was never shown for these details.
     */
    public boolean confirmShown(UUID account,BankOnboardingModels.Details payee) {
        if(!cipher.ready()) return false;
        var shown=jdbc.query("SELECT reference FROM payment_schema.cashfree_payee_name_shown WHERE owner_id=? AND account_fingerprint=? AND valid",(rs,n)->rs.getString(1),payee.chefId(),fingerprint(payee));
        if(shown.isEmpty()) return false;
        jdbc.update("INSERT INTO payment_schema.cashfree_payee_verification(account_id,outcome,reference) VALUES (?,'MATCH',?) ON CONFLICT(account_id) DO UPDATE SET outcome='MATCH',reference=EXCLUDED.reference,checked_at=now() WHERE cashfree_payee_verification.outcome<>'INVALID'",account,"shown/"+shown.getFirst());
        return true;
    }
    /** account: the saved payout details' own id (a chef's bank request, a rider's payout account). */
    public Verdict check(UUID account,BankOnboardingModels.Details payee) {
        // Owner, 11 Dec 2026: no bank check; the payee types the account twice and is paid to it as typed.
        if(!required) return new Verdict(Outcome.MATCH,"unchecked");
        var kept=jdbc.query("SELECT outcome,reference FROM payment_schema.cashfree_payee_verification WHERE account_id=?",(rs,n)->new Verdict(Outcome.valueOf(rs.getString(1)),rs.getString(2)),account);
        if(!kept.isEmpty() && kept.getFirst().outcome()!=Outcome.UNKNOWN) return kept.getFirst();
        // The payee was shown the bank's name for exactly these details and kept them: that is their own confirmation.
        var shown=jdbc.query("SELECT reference FROM payment_schema.cashfree_payee_name_shown WHERE owner_id=? AND account_fingerprint=? AND valid",(rs,n)->rs.getString(1),payee.chefId(),fingerprint(payee));
        if(!shown.isEmpty()) {
            var verdict=new Verdict(Outcome.MATCH,"shown/"+shown.getFirst());
            jdbc.update("INSERT INTO payment_schema.cashfree_payee_verification(account_id,outcome,reference) VALUES (?,'MATCH',?) ON CONFLICT(account_id) DO UPDATE SET outcome='MATCH',reference=EXCLUDED.reference,checked_at=now()",account,verdict.reference());
            return verdict;
        }
        if(clientId.isBlank() || clientSecret.isBlank()) return new Verdict(Outcome.UNKNOWN,null);
        // One replica asks; a claim left by a crash is taken over after ten minutes. Each ask costs money.
        if(jdbc.update("INSERT INTO payment_schema.cashfree_payee_verification(account_id,outcome) VALUES (?,'UNKNOWN') ON CONFLICT(account_id) DO UPDATE SET checked_at=now() WHERE cashfree_payee_verification.outcome='UNKNOWN' AND cashfree_payee_verification.checked_at<now()-interval '10 minutes'",account)==0)
            return new Verdict(Outcome.UNKNOWN,null);
        try {
            var verdict=verdict(account.toString().replace("-","")+"_"+System.currentTimeMillis(),payee);
            jdbc.update("UPDATE payment_schema.cashfree_payee_verification SET outcome=?,reference=?,checked_at=now() WHERE account_id=?",verdict.outcome().name(),verdict.reference(),account);
            if(verdict.outcome()!=Outcome.MATCH) LOG.error("CRAVES_ALERT alert=CASHFREE_PAYEE_NOT_VERIFIED account={} outcome={} reference={} nothing is paid to this account",account,verdict.outcome(),verdict.reference());
            return verdict;
        } catch(RuntimeException e) {
            // No answer is not a refusal: free the claim so the next look asks again.
            jdbc.update("DELETE FROM payment_schema.cashfree_payee_verification WHERE account_id=? AND outcome='UNKNOWN'",account);
            LOG.error("CRAVES_ALERT alert=CASHFREE_PAYEE_VERIFICATION_UNAVAILABLE account={} {} (is Secure ID enabled, funded and this server whitelisted?)",account,said(e));
            return new Verdict(Outcome.UNKNOWN,null);
        }
    }
    /**
     * The bank's name for payout details someone is typing (payee.chefId() is that chef or rider), kept so that saving
     * the same details afterwards counts as their confirmation. The same details are asked once a day, and one person
     * may ask about five accounts a day: every ask costs money and names an account holder.
     */
    public Shown show(BankOnboardingModels.Details payee) {
        if(!required || clientId.isBlank() || clientSecret.isBlank() || !cipher.ready()) return new Shown("UNAVAILABLE",null);
        UUID owner=payee.chefId();String fingerprint=fingerprint(payee);
        var kept=jdbc.query("SELECT valid,name_at_bank FROM payment_schema.cashfree_payee_name_shown WHERE owner_id=? AND account_fingerprint=? AND shown_at>now()-interval '24 hours'",
            (rs,n)->new Shown(rs.getBoolean(1)?"FOUND":"INVALID",rs.getString(2)),owner,fingerprint);
        if(!kept.isEmpty()) return kept.getFirst();
        if(jdbc.queryForObject("SELECT count(*) FROM payment_schema.cashfree_payee_name_shown WHERE owner_id=? AND shown_at>now()-interval '24 hours'",Integer.class,owner)>=5) return new Shown("LIMIT",null);
        Answer answer;
        try {answer=ask(owner.toString().replace("-","")+"_"+System.currentTimeMillis(),payee);}
        catch(RuntimeException e) {
            LOG.error("CRAVES_ALERT alert=CASHFREE_PAYEE_VERIFICATION_UNAVAILABLE owner={} {} (is Secure ID enabled, funded and this server whitelisted?)",owner,said(e));
            return new Shown("UNAVAILABLE",null);
        }
        boolean found=answer.valid() && !answer.nameAtBank().isBlank();
        String name=found?answer.nameAtBank().substring(0,Math.min(answer.nameAtBank().length(),200)):null;
        jdbc.update("INSERT INTO payment_schema.cashfree_payee_name_shown(owner_id,account_fingerprint,valid,name_at_bank,reference) VALUES (?,?,?,?,?) ON CONFLICT(owner_id,account_fingerprint) DO UPDATE SET valid=EXCLUDED.valid,name_at_bank=EXCLUDED.name_at_bank,reference=EXCLUDED.reference,shown_at=now()",
            owner,fingerprint,found,name,answer.reference());
        return new Shown(found?"FOUND":"INVALID",name);
    }
    /** The same account is the same fingerprint whoever types it (as FleetRules.payoutAccountKey): keyed, so it cannot be reversed. */
    private String fingerprint(BankOnboardingModels.Details payee) {
        return cipher.accountFingerprint(payee.ifsc()==null?"UPI:"+payee.accountNumber():"BANK:"+payee.ifsc().substring(0,4)+":"+payee.accountNumber());
    }
    Verdict verdict(String id,BankOnboardingModels.Details payee) {
        var answer=ask(id,payee);
        if(!answer.valid()) return new Verdict(Outcome.INVALID,answer.reference());
        // Cashfree's score (0 to 100) when it gives one; otherwise the bank's name must be the payee's name exactly.
        boolean same=answer.score().matches("[0-9]{1,3}(\\.[0-9]+)?")?new BigDecimal(answer.score()).compareTo(minimumScore)>=0
            :!answer.nameAtBank().isBlank() && BankOnboardingModels.normalizeName(answer.nameAtBank()).equals(BankOnboardingModels.normalizeName(payee.name()));
        return new Verdict(same?Outcome.MATCH:Outcome.MISMATCH,answer.reference());
    }
    /** One paid question to Cashfree. id: at most 50 letters, digits and underscores, new for every ask. */
    Answer ask(String id,BankOnboardingModels.Details payee) {
        boolean upi=payee.ifsc()==null;String name=name(payee.name());
        JsonNode body;
        try {body=send(id,payee,upi,name);}
        catch(org.springframework.web.client.RestClientResponseException e) {
            // Cashfree refuses details that cannot be an account (a UPI ID or number it calls invalid) with 400 and a field code:
            // that is an answer about the account, not Cashfree being down.
            if(e.getStatusCode().value()==400 && why(e).matches("400 (vpa|bank_account|ifsc)_[a-z_]+")) return new Answer(false,"","",null);
            throw e;
        }
        if(body==null) throw new IllegalStateException("PAYEE_VERIFICATION_EMPTY");
        String status=body.path(upi?"status":"account_status").asText();
        if(status.isEmpty()) throw new IllegalStateException("PAYEE_VERIFICATION_UNREADABLE");
        return new Answer("VALID".equals(status),body.path("name_at_bank").asText(""),body.path("name_match_score").asText(""),body.path("reference_id").asText(null));
    }
    private JsonNode send(String id,BankOnboardingModels.Details payee,boolean upi,String name) {
        return upi
            ?client.post().uri("/upi/penny-drop").headers(this::keys).body(Map.of("verification_id",id,"vpa",payee.accountNumber(),"name",name,
                "user_consent",Map.of("obtained",true,"type","EXPLICIT","timestamp",Instant.now().truncatedTo(ChronoUnit.SECONDS).toString(),"purpose",PURPOSE)))
                .retrieve().body(JsonNode.class)
            :client.post().uri("/bank-account/sync").headers(this::keys).body(Map.of("bank_account",payee.accountNumber(),"ifsc",payee.ifsc(),"name",name))
                .retrieve().body(JsonNode.class);
    }
    /** Cashfree's own status and error code (never the request, which holds the account), so the alert says what to fix. */
    /** why(e) plus Cashfree's own sentence, with anything that could be a UPI ID or an account number struck out. */
    static String said(RuntimeException e) {
        if(!(e instanceof org.springframework.web.client.RestClientResponseException r)) return why(e);
        var message=java.util.regex.Pattern.compile("\"message\"\\s*:\\s*\"([^\"]{1,200})\"").matcher(r.getResponseBodyAsString());
        return why(e)+(message.find()?" \""+message.group(1).replaceAll("\\S*@\\S*|[0-9]{6,}","***")+"\"":"");
    }
    static String why(RuntimeException e) {
        if(e instanceof org.springframework.web.client.RestClientResponseException r) {
            var code=java.util.regex.Pattern.compile("\"code\"\\s*:\\s*\"([a-zA-Z0-9_.-]{1,60})\"").matcher(r.getResponseBodyAsString());
            return r.getStatusCode().value()+(code.find()?" "+code.group(1):"");
        }
        return e.getClass().getSimpleName();
    }
    private void keys(org.springframework.http.HttpHeaders h) {h.set("x-client-id",clientId);h.set("x-client-secret",clientSecret);h.set("x-api-version","2024-12-01");}
    /** Cashfree accepts letters, digits, spaces and . - / & in a name, 100 characters at most. */
    private static String name(String value) {
        String clean=value==null?"":value.replaceAll("[^A-Za-z0-9 .&/-]"," ").replaceAll(" +"," ").trim();
        return clean.substring(0,Math.min(clean.length(),100));
    }
}
