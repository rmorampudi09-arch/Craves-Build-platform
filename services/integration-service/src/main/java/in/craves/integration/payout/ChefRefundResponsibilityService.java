package in.craves.integration.payout;

import in.craves.integration.finance.FinancePolicyService;
import in.craves.integration.ledger.LedgerJournal;
import in.craves.integration.ledger.LedgerMoney;
import in.craves.integration.ledger.LedgerPostingService;
import in.craves.integration.security.CravesPrincipal;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/**
 * Who bears a completed refund of a delivered order (owner's rule, 8 Dec 2026): an admin decides, once. The chef's
 * fault: the amount is taken from the chef's balance by a journal against CHEF_PAYABLE and comes out of the chef's
 * next payout, so a chef already paid goes negative until new earnings cover it. Craves' fault: the chef loses nothing.
 * An undecided completed refund keeps that chef's withdrawals held (payment_schema.finance_manual_money_held, V207).
 */
@Service
public class ChefRefundResponsibilityService {
    public record Row(UUID refundId,String refundReference,UUID chefIdentityId,UUID chefOrderId,String refundAmount,Instant refundedAt,
                      String chefEarning,String maximumDeduction,String responsibility,String deducted,String reason,Instant decidedAt,boolean recovered) {}
    public record Decision(UUID requestKey,String responsibility,String amount,String reason) {}
    private final JdbcTemplate jdbc;private final LedgerPostingService ledger;
    public ChefRefundResponsibilityService(JdbcTemplate jdbc,LedgerPostingService ledger) {this.jdbc=jdbc;this.ledger=ledger;}

    private static final String ROWS="""
        SELECT r.id,r.refund_ref,p.chef_identity_id,p.chef_order_id,r.amount AS refund_amount,r.updated_at,p.amount AS earning,
               p.amount-coalesce((SELECT sum(x.amount) FROM payment_schema.finance_refund_responsibility x WHERE x.chef_order_id=p.chef_order_id),0) AS room,
               d.responsibility,d.amount AS deducted,d.reason,d.decided_at,d.instruction_id
        FROM payment_schema.refund r JOIN payment_schema.finance_payable p ON p.chef_order_id=r.chef_sub_order_id
        LEFT JOIN payment_schema.finance_refund_responsibility d ON d.refund_id=r.id
        WHERE r.status='SUCCESS'""";
    /** Completed refunds of delivered orders: the ones still to decide first, then the newest decisions. */
    public List<Row> list(CravesPrincipal actor) {
        FinancePolicyService.reader(actor);
        return jdbc.query(ROWS+" ORDER BY (d.refund_id IS NULL) DESC,coalesce(d.decided_at,r.updated_at) DESC,r.id LIMIT 200",this::row);
    }
    /** What the chef still owes from decided refunds: not yet taken from a payout. The caller holds the chef-payout lock. */
    static BigDecimal owed(JdbcTemplate jdbc,UUID chef) {
        return jdbc.queryForObject("SELECT coalesce(sum(amount),0) FROM payment_schema.finance_refund_responsibility WHERE chef_identity_id=? AND responsibility='CHEF' AND instruction_id IS NULL",BigDecimal.class,chef);
    }
    /** The payout takes every deduction the chef owes. */
    static void take(JdbcTemplate jdbc,UUID instruction,UUID chef) {
        jdbc.update("UPDATE payment_schema.finance_refund_responsibility SET instruction_id=? WHERE chef_identity_id=? AND responsibility='CHEF' AND instruction_id IS NULL",instruction,chef);
    }
    /** A payout that was cancelled, not sent or returned by the bank took nothing: the chef owes its deductions again. */
    static void giveBack(JdbcTemplate jdbc,UUID instruction) {
        jdbc.update("UPDATE payment_schema.finance_refund_responsibility SET instruction_id=NULL WHERE instruction_id=?",instruction);
    }
    public record ChefDeduction(UUID chefOrderId,String amount,Instant decidedAt,boolean taken) {}
    public record ChefDeductions(String total,String owed,List<ChefDeduction> items) {}
    /** What a chef sees of the refunds decided as theirs to bear: the order, the amount, the day, and whether a payout took it. Not the admin's reason. */
    public ChefDeductions mine(CravesPrincipal actor) {
        if(actor==null || actor.identityId()==null || !actor.hasRole("CHEF")) throw new ResponseStatusException(HttpStatus.FORBIDDEN,"Chef role is required");
        UUID chef=actor.identityId();
        var items=jdbc.query("SELECT chef_order_id,amount,decided_at,instruction_id IS NOT NULL AS taken FROM payment_schema.finance_refund_responsibility "
            +"WHERE chef_identity_id=? AND responsibility='CHEF' ORDER BY decided_at DESC,refund_id LIMIT 50",
            (rs,n)->new ChefDeduction(rs.getObject("chef_order_id",UUID.class),LedgerMoney.text(rs.getBigDecimal("amount")),rs.getTimestamp("decided_at").toInstant(),rs.getBoolean("taken")),chef);
        BigDecimal total=jdbc.queryForObject("SELECT coalesce(sum(amount),0) FROM payment_schema.finance_refund_responsibility WHERE chef_identity_id=? AND responsibility='CHEF'",BigDecimal.class,chef);
        return new ChefDeductions(LedgerMoney.text(total),LedgerMoney.text(owed(jdbc,chef)),items);
    }
    @Transactional
    public Row decide(CravesPrincipal actor,UUID refundId,Decision request) {
        FinancePolicyService.operator(actor);
        if(refundId==null || request==null || request.requestKey()==null || request.responsibility()==null) throw bad("A refund, a stable request UUID and a decision are required");
        String reason=FinancePolicyService.reason(request.reason());
        boolean chefFault=switch(request.responsibility()) {case "CHEF" -> true;case "CRAVES" -> false;default -> throw bad("The decision is CHEF or CRAVES");};
        if(!chefFault && request.amount()!=null) throw bad("An amount applies only when the chef bears the refund");
        var found=jdbc.query(ROWS+" AND r.id=?",this::row,refundId);
        if(found.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND,"No completed refund of a delivered order has this id");
        UUID chef=found.getFirst().chefIdentityId();
        // The same lock as a withdrawal: a payout being reserved now either sees this deduction or finished before it.
        jdbc.query("SELECT pg_advisory_xact_lock(hashtextextended(?,0))",rs->{return null;},"chef-payout/"+chef);
        jdbc.query("SELECT chef_identity_id FROM payment_schema.finance_chef_payout_control WHERE chef_identity_id=? FOR UPDATE",rs->{return null;},chef);
        Row current=jdbc.query(ROWS+" AND r.id=?",this::row,refundId).getFirst();
        if(current.responsibility()!=null) {
            boolean same=Boolean.TRUE.equals(jdbc.queryForObject("SELECT request_key=? FROM payment_schema.finance_refund_responsibility WHERE refund_id=?",Boolean.class,request.requestKey(),refundId));
            if(same && current.responsibility().equals(request.responsibility())
                && (!chefFault || request.amount()==null || new BigDecimal(current.deducted()).compareTo(money(request.amount()))==0)) return current;
            throw conflict("This refund is already decided");
        }
        BigDecimal room=new BigDecimal(current.maximumDeduction());
        BigDecimal amount=chefFault?(request.amount()==null?room:money(request.amount())):BigDecimal.ZERO.setScale(2);
        UUID journal=null;
        if(chefFault) {
            if(amount.signum()<=0 || amount.compareTo(room)>0) throw conflict("The deduction must be more than zero and at most what the chef earned on this order, less earlier deductions on it");
            String key="chef-refund-deduction/"+refundId;
            var receipt=ledger.post(new LedgerJournal.Entry(key,UUID.nameUUIDFromBytes(key.getBytes(StandardCharsets.UTF_8)),"craves-manual","CHEF_REFUND_DEDUCTION",
                null,null,"INR",Instant.now().truncatedTo(ChronoUnit.MICROS),"refund/"+current.refundReference(),null,"HUMAN",actor.identityId().toString(),List.of(
                    new LedgerJournal.Line("CHEF_PAYABLE","INR",LedgerMoney.text(amount),"0.00",chef,null,null,null,refundId,null),
                    new LedgerJournal.Line("REFUND_RECOVERY","INR","0.00",LedgerMoney.text(amount),chef,null,null,null,refundId,null))));
            if(receipt.outcome()==LedgerJournal.Outcome.CONFLICT) throw conflict("A different deduction journal already exists for this refund; finance review is required");
            journal=receipt.transactionId();
        }
        jdbc.update("INSERT INTO payment_schema.finance_refund_responsibility(refund_id,chef_identity_id,chef_order_id,responsibility,amount,journal_id,request_key,reason,decided_by) VALUES (?,?,?,?,?,?,?,?,?)",
            refundId,chef,current.chefOrderId(),request.responsibility(),amount,journal,request.requestKey(),reason,actor.identityId());
        // V130 put the chef on hold when the refund was written, until this decision. Lift that hold, and only that one
        // (an operator's hold has another reason), once no other refund of this chef is waiting or in progress.
        jdbc.update("UPDATE payment_schema.finance_chef_payout_control c SET on_hold=false,hold_reason='Refund responsibility decided',updated_at=now() "
            +"WHERE c.chef_identity_id=? AND c.on_hold AND c.hold_reason LIKE 'Refund affects a posted earning;%' AND NOT EXISTS("
            +"SELECT 1 FROM payment_schema.refund r JOIN payment_schema.finance_earning_projection e ON e.chef_order_id=r.chef_sub_order_id "
            +"WHERE e.chef_identity_id=c.chef_identity_id AND r.status NOT IN ('FAILED','CANCELLED') "
            +"AND NOT EXISTS(SELECT 1 FROM payment_schema.finance_refund_responsibility d WHERE d.refund_id=r.id))",chef);
        // The same refund put every chef with a referral reward on this order on hold (V145). The decision ends that
        // hold too, unless another refund on an order they were rewarded for is still open, or an operator holds them.
        jdbc.query("SELECT pg_advisory_xact_lock(hashtextextended('chef-payout/'||b::text,0)) FROM (SELECT DISTINCT beneficiary_id b "
            +"FROM payment_schema.chef_referral_posting WHERE chef_order_id=? AND beneficiary_id<>? ORDER BY 1) x",rs->{return null;},current.chefOrderId(),chef);
        jdbc.update("UPDATE payment_schema.finance_chef_payout_control c SET on_hold=false,hold_reason='Refund responsibility decided',updated_at=now() "
            +"WHERE c.on_hold AND c.hold_reason='Referral refund requires settlement reconciliation' "
            +"AND c.chef_identity_id IN (SELECT beneficiary_id FROM payment_schema.chef_referral_posting WHERE chef_order_id=?) AND NOT EXISTS("
            +"SELECT 1 FROM payment_schema.chef_referral_posting p JOIN payment_schema.refund r ON r.chef_sub_order_id=p.chef_order_id "
            +"WHERE p.beneficiary_id=c.chef_identity_id AND r.status NOT IN ('FAILED','CANCELLED') "
            +"AND NOT EXISTS(SELECT 1 FROM payment_schema.finance_refund_responsibility d WHERE d.refund_id=r.id))",current.chefOrderId());
        return jdbc.query(ROWS+" AND r.id=?",this::row,refundId).getFirst();
    }
    private Row row(java.sql.ResultSet rs,int n) throws java.sql.SQLException {
        BigDecimal deducted=rs.getBigDecimal("deducted");var decided=rs.getTimestamp("decided_at");
        return new Row(rs.getObject("id",UUID.class),rs.getString("refund_ref"),rs.getObject("chef_identity_id",UUID.class),rs.getObject("chef_order_id",UUID.class),
            LedgerMoney.text(rs.getBigDecimal("refund_amount")),rs.getTimestamp("updated_at").toInstant(),LedgerMoney.text(rs.getBigDecimal("earning")),
            LedgerMoney.text(rs.getBigDecimal("room").max(BigDecimal.ZERO)),rs.getString("responsibility"),deducted==null?null:LedgerMoney.text(deducted),rs.getString("reason"),
            decided==null?null:decided.toInstant(),rs.getObject("instruction_id")!=null);
    }
    private static BigDecimal money(String value) {
        // Plain digits only: "1E+999999999" is a valid BigDecimal that takes all memory to scale.
        if(value==null || !value.matches("[0-9]{1,14}(\\.[0-9]{1,2})?")) throw bad("Give the amount in rupees with at most two decimals");
        try {
            BigDecimal amount=new BigDecimal(value);
            if(amount.scale()>2 || amount.signum()<0) throw bad("Give the amount in rupees with at most two decimals");
            return amount.setScale(2);
        } catch(NumberFormatException e) {throw bad("Give the amount in rupees with at most two decimals");}
    }
    private static ResponseStatusException bad(String message) {return new ResponseStatusException(HttpStatus.BAD_REQUEST,message);}
    private static ResponseStatusException conflict(String message) {return new ResponseStatusException(HttpStatus.CONFLICT,message);}
}
