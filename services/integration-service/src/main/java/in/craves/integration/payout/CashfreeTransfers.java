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
    private final JdbcTemplate jdbc;private final CashfreePayoutClient client;private final BigDecimal limit;
    public CashfreeTransfers(JdbcTemplate jdbc,CashfreePayoutClient client,@Value("${craves.cashfree.payouts.max-transfer-rupees:25000}") BigDecimal limit) {
        this.jdbc=jdbc;this.client=client;this.limit=limit;
    }
    public boolean ready() {return client.ready();}
    /** The most one automatic transfer may carry; a larger payout is left for an admin to pay by hand. */
    public BigDecimal limit() {return limit;}
    /** kind: 'c' chef, 'r' rider. sentAt: when the payout was released. payee is read only when the transfer has to be sent. */
    public Result step(char kind,UUID payout,String amount,Instant sentAt,Supplier<BankOnboardingModels.Details> payee) {
        if(new BigDecimal(amount).compareTo(limit)>0) throw new IllegalArgumentException("Payout is over the automatic transfer limit");
        int attempt=attempt(payout);String id=id(kind,payout,attempt);
        var receipt=client.fetch(id,amount);
        if(receipt==null) {
            var to=payee.get();client.submit(new CashfreePayoutClient.Transfer(id,to.name(),to.accountNumber(),to.ifsc(),amount));return WAIT;
        }
        String evidence="cashfree/"+receipt.cfTransferId()+"/"+receipt.status()+"/"+receipt.statusCode();
        return switch(receipt.outcome()) {
            case PAID -> new Result(Step.PAID,receipt.utr(),evidence);
            // Money that left with a UTR and was never confirmed or returned in three days (Cashfree's own limit for a
            // final answer) is paid; recheck still catches a return in the week after.
            case WAIT -> "SUCCESS".equals(receipt.status()) && receipt.utr()!=null && sentAt!=null && sentAt.isBefore(Instant.now().minus(Duration.ofHours(72)))
                ?new Result(Step.PAID,receipt.utr(),evidence):WAIT;
            case FAILED -> new Result(Step.FAILED,null,evidence);
            // A refusal that moved no money and is not the payee's fault: twice more with a new id, then it is a failure.
            case RETRY -> {if(attempt>=2) yield new Result(Step.FAILED,null,evidence);next(payout,attempt);yield WAIT;}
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
    private static String id(char kind,UUID payout,int attempt) {return kind+payout.toString().replace("-","")+"_"+attempt;}
    private void next(UUID payout,int attempt) {
        jdbc.update("INSERT INTO payment_schema.cashfree_transfer_attempt(payout_id,attempt) VALUES (?,1) ON CONFLICT(payout_id) DO UPDATE SET attempt=cashfree_transfer_attempt.attempt+1,updated_at=now() WHERE cashfree_transfer_attempt.attempt=?",payout,attempt);
    }
}
