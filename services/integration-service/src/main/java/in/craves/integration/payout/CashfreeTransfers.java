package in.craves.integration.payout;

import in.craves.integration.payout.bank.BankOnboardingModels;
import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * One look at one payout: reads its transfer from Cashfree, sends it if Cashfree has never seen it, and says what to
 * record. Safe to repeat and to run on several replicas: Cashfree refuses a transfer id it has seen, and nothing is
 * decided from the answer to a send.
 */
@Component
public class CashfreeTransfers {
    private static final Logger LOG=LoggerFactory.getLogger(CashfreeTransfers.class);
    public enum Step {PAID,FAILED,WAIT,OUT_OF_FUNDS}
    public record Result(Step step,String utr,String evidence) {}
    private static final Result WAIT=new Result(Step.WAIT,null,null);
    private final JdbcTemplate jdbc;private final CashfreePayoutClient client;private final CashfreePayeeVerifier verifier;private final BigDecimal limit;
    private int retryHours=6;private boolean beneficiaryFirst;
    /**
     * Cashfree's documented flow (owner, 16 Dec 2026: follow it exactly): the payee is added as a beneficiary and seen
     * verified before a transfer, and the transfer names the beneficiary. Off: the transfer carries the account inline.
     */
    @org.springframework.beans.factory.annotation.Autowired
    public void beneficiaryFirst(@Value("${craves.cashfree.payouts.beneficiary-first:true}") boolean on) {this.beneficiaryFirst=on;}
    /** How long a payout Cashfree keeps refusing rests between tries. */
    @org.springframework.beans.factory.annotation.Autowired
    public void retryHours(@Value("${craves.cashfree.payouts.refused-retry-hours:6}") int hours) {this.retryHours=hours;}
    public CashfreeTransfers(JdbcTemplate jdbc,CashfreePayoutClient client,CashfreePayeeVerifier verifier,@Value("${craves.cashfree.payouts.max-transfer-rupees:25000}") BigDecimal limit) {
        this.jdbc=jdbc;this.client=client;this.verifier=verifier;this.limit=limit;
    }
    public boolean ready() {return client.ready();}
    /** The most one automatic transfer may carry; a larger payout is left for an admin to pay by hand. */
    public BigDecimal limit() {return limit;}
    /**
     * kind: 'c' chef, 'r' rider. sentAt: when the payout was released. account: the id of the saved payout details.
     * payee is read only when the transfer has to be sent, and nothing is sent until the payee's bank has confirmed the
     * account is theirs (CashfreePayeeVerifier): a wrong name or a dead account is a failure, no answer yet is a wait.
     */
    public Result step(char kind,UUID payout,String amount,Instant sentAt,UUID account,Supplier<BankOnboardingModels.Details> payee) {
        if(new BigDecimal(amount).compareTo(limit)>0) throw new IllegalArgumentException("Payout is over the automatic transfer limit");
        int attempt=attempt(payout);String id=id(kind,payout,attempt);
        var receipt=client.fetch(id,amount);
        if(receipt==null) {
            var to=payee.get();
            // A UPI ID saved while UPI was offered: Cashfree's wallet does not pay to one, so nothing is sent.
            if(to.ifsc()==null) return new Result(Step.FAILED,null,"UPI payouts are not available: the payee has to save a bank account");
            if(verifier.required()) {
                var verdict=verifier.check(account,to);
                switch(verdict.outcome()) {
                    case MATCH -> {}
                    case UNKNOWN -> {return WAIT;}
                    case MISMATCH -> {return new Result(Step.FAILED,null,"the bank's name for this account is not the payee's name (Cashfree verification "+verdict.reference()+")");}
                    case INVALID -> {return new Result(Step.FAILED,null,"the bank says this account cannot receive money (Cashfree verification "+verdict.reference()+")");}
                }
            }
            String beneficiary=null;
            if(beneficiaryFirst) {
                // One beneficiary per saved account. Every new try comes back here, so after Cashfree refuses a transfer
                // for its beneficiary (BENE_NOT_REGISTERED and the like) the beneficiary is looked at, and added again if
                // it is gone, before the transfer is reinitiated: Cashfree's own next step for those codes.
                var held=client.beneficiary("cb_"+account.toString().replace("-",""),to.name(),to.accountNumber(),to.ifsc(),to.email(),to.phone());
                switch(held.state()) {
                    case READY -> beneficiary=held.id();
                    case WAIT -> {return WAIT;}
                    case INVALID -> {return new Result(Step.FAILED,null,"Cashfree does not accept this bank account as a beneficiary ("+held.status()+")");}
                }
            }
            client.submit(new CashfreePayoutClient.Transfer(id,to.name(),to.accountNumber(),to.ifsc(),amount,beneficiary));return WAIT;
        }
        String evidence="cashfree/"+receipt.cfTransferId()+"/"+receipt.status()+"/"+receipt.statusCode();
        // Cashfree's own status and code for a transfer it did not pay, so a refusal can be read in the log (no payee details).
        if(receipt.outcome()!=CashfreePayoutClient.Outcome.PAID && receipt.outcome()!=CashfreePayoutClient.Outcome.WAIT)
            LOG.warn("Cashfree did not pay transfer {}: {}",id,evidence);
        return switch(receipt.outcome()) {
            case PAID -> new Result(Step.PAID,receipt.utr(),evidence);
            // Money that left with a UTR and was never confirmed or returned in three days (Cashfree's own limit for a
            // final answer) is paid; recheck still catches a return in the week after.
            case WAIT -> "SUCCESS".equals(receipt.status()) && receipt.utr()!=null && sentAt!=null && sentAt.isBefore(Instant.now().minus(Duration.ofHours(72)))
                ?new Result(Step.PAID,receipt.utr(),evidence):WAIT;
            case FAILED -> new Result(Step.FAILED,null,evidence);
            // A refusal that moved no money and is not the payee's fault (Cashfree's own limits, settings or bank): never a
            // failure, or the payee would be told to fix an account that is fine. Twice more at once with a new id, then
            // once every retryHours until Cashfree pays it or an admin pays it by hand and records that.
            case RETRY -> {
                if(attempt>=2 && !rested(payout)) yield WAIT;
                if(attempt>=1) LOG.error("CRAVES_ALERT alert=CASHFREE_PAYOUT_REFUSED payout={} tries={} {} Cashfree refuses this payout and the payee's account is not the reason; "
                    +"it is tried again every {} hours. Ask Cashfree why, or pay it by hand and mark it paid in admin.",payout,attempt+1,evidence,retryHours);
                next(payout,attempt);yield WAIT;
            }
            case FUND_AND_RETRY -> {
                next(payout,attempt);
                LOG.error("CRAVES_ALERT alert=CASHFREE_PAYOUT_BALANCE_LOW payout={} add money to the Cashfree Payouts account; payouts try again in an hour",payout);
                yield new Result(Step.OUT_OF_FUNDS,null,evidence);
            }
        };
    }
    /** For a payout already recorded paid: FAILED when the payee's bank has since returned the money, else WAIT. */
    public Result recheck(char kind,UUID payout,String amount) {
        var receipt=client.fetch(id(kind,payout,attempt(payout)),amount);
        return receipt!=null && "REVERSED".equals(receipt.status())?new Result(Step.FAILED,receipt.utr(),"cashfree/"+receipt.cfTransferId()+"/REVERSED/"+receipt.statusCode()):WAIT;
    }
    private int attempt(UUID payout) {
        return jdbc.query("SELECT attempt FROM payment_schema.cashfree_transfer_attempt WHERE payout_id=?",(rs,n)->rs.getInt(1),payout).stream().findFirst().orElse(0);
    }
    /** The last try was at least retryHours ago. */
    private boolean rested(UUID payout) {
        return Boolean.TRUE.equals(jdbc.queryForObject("SELECT updated_at<now()-(? * interval '1 hour') FROM payment_schema.cashfree_transfer_attempt WHERE payout_id=?",Boolean.class,retryHours,payout));
    }
    private static String id(char kind,UUID payout,int attempt) {return kind+payout.toString().replace("-","")+"_"+attempt;}
    private void next(UUID payout,int attempt) {
        jdbc.update("INSERT INTO payment_schema.cashfree_transfer_attempt(payout_id,attempt) VALUES (?,1) ON CONFLICT(payout_id) DO UPDATE SET attempt=cashfree_transfer_attempt.attempt+1,updated_at=now() WHERE cashfree_transfer_attempt.attempt=?",payout,attempt);
    }
}
