package in.craves.integration.payout;

import in.craves.integration.ledger.LedgerMoney;
import in.craves.integration.payout.ManualChefSettlementService.Action;
import in.craves.integration.payout.ManualChefSettlementService.Change;
import in.craves.integration.payout.bank.BankDataCipher;
import in.craves.integration.security.CravesPrincipal;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Pays chef withdrawals through Cashfree with nobody approving (owner's decision, 3 Dec 2026). Owner, 15 Dec 2026: a
 * withdrawal a chef asks for is sent at the next look (run times are empty unless set), and a chef who did not ask is
 * settled automatically the next morning. A transfer already sent is followed at
 * every look until the bank answers. It does the admin's
 * steps of manual Craves settlement itself: authorises a reserved withdrawal to the chef's saved bank account, sends
 * it, and records it paid with the bank's UTR, or not sent when Cashfree could not pay. Every hold and rule of that
 * channel still applies. A chef with no saved bank account (a UPI ID is not one), or a payout over the limit, is left for an admin.
 */
@Service
@ConditionalOnProperty(name="craves.cashfree.payouts.chefs-enabled",havingValue="true")
public class CashfreeChefPayouts {
    private static final Logger LOG=LoggerFactory.getLogger(CashfreeChefPayouts.class);
    static final CravesPrincipal SYSTEM=new CravesPrincipal(ManualChefSettlementService.AUTOMATIC,null,Set.of("PAYMENTS_ADMIN"));
    private static final String REASON="Automatic Cashfree payout";
    private final JdbcTemplate jdbc;private final ManualChefSettlementService manual;private final CashfreeTransfers transfers;
    private final BankDataCipher cipher;private final TransactionTemplate transaction;
    private final java.util.List<java.time.LocalTime> runTimes;private final java.time.LocalTime settleAt;
    /**
     * runTimes: the times of day (IST, "10:00,18:00") at which waiting withdrawals are sent; empty sends at every look.
     * settleAt: the time of day (IST) from which chefs who did not ask are settled; empty switches that off.
     */
    public CashfreeChefPayouts(JdbcTemplate jdbc,ManualChefSettlementService manual,CashfreeTransfers transfers,BankDataCipher cipher,PlatformTransactionManager manager,
                               @org.springframework.beans.factory.annotation.Value("${craves.cashfree.payouts.chef-run-times:}") String runTimes,
                               @org.springframework.beans.factory.annotation.Value("${craves.cashfree.payouts.chef-settle-time:09:00}") String settleAt) {
        this.jdbc=jdbc;this.manual=manual;this.transfers=transfers;this.cipher=cipher;this.transaction=new TransactionTemplate(manager);
        this.runTimes=java.util.Arrays.stream(runTimes.split(",")).map(String::trim).filter(t->!t.isEmpty()).map(java.time.LocalTime::parse).toList();
        this.settleAt=settleAt.isBlank()?null:java.time.LocalTime.parse(settleAt.trim());
    }
    /**
     * Reserves the morning settlement for chefs who did not ask: earnings that were ready before today (IST) and are
     * still unpaid, for a chef with a saved bank account who has no withdrawal of today. The run that follows sends it
     * like any other. One per chef and day; returns how many it reserved.
     */
    public int settleUnasked(Instant now) {
        var india=now.atZone(java.time.ZoneId.of("Asia/Kolkata"));
        if(settleAt==null || !manual.enabled() || india.toLocalTime().isBefore(settleAt)) return 0;
        var today=java.sql.Timestamp.from(india.toLocalDate().atStartOfDay(india.getZone()).toInstant());int reserved=0;
        for(UUID chef:jdbc.queryForList("SELECT DISTINCT p.chef_identity_id FROM payment_schema.finance_payable p JOIN payment_schema.finance_bank_head h ON h.chef_identity_id=p.chef_identity_id JOIN payment_schema.finance_bank_request r ON r.id=h.request_id WHERE p.manual_available_at<? AND NOT EXISTS(SELECT 1 FROM payment_schema.finance_payout_allocation a WHERE a.payable_id=p.id AND a.active) AND r.ifsc IS NOT NULL AND r.state NOT IN ('VALIDATION_FAILED','NAME_MISMATCH','APPLICANT_ACTION_REQUIRED','SUPERSEDED') AND NOT EXISTS(SELECT 1 FROM payment_schema.finance_payout_instruction i WHERE i.chef_identity_id=p.chef_identity_id AND i.payout_channel='CRAVES_MANUAL' AND i.created_at>=?) LIMIT 25",UUID.class,today,today)) {
            UUID key=UUID.nameUUIDFromBytes(("cashfree-chef-settle/"+chef+"/"+india.toLocalDate()).getBytes(StandardCharsets.UTF_8));
            try {
                if(transaction.execute(s->manual.reserveAutomatic(SYSTEM,chef,key))!=null) reserved++;
            } catch(RuntimeException e) {LOG.warn("Morning settlement for chef {} left for the next look: {}",chef,e.getMessage());}
        }
        return reserved;
    }
    /**
     * The latest run time (IST) that has passed. A withdrawal asked for before it is sent now; one asked for after it
     * waits for the next run. Worked out from the clock alone, so a restart or a missed look sends nothing late or twice.
     */
    static Instant lastRun(java.util.List<java.time.LocalTime> times,Instant now) {
        if(times.isEmpty()) return now;
        var ist=java.time.ZoneId.of("Asia/Kolkata");var today=now.atZone(ist).toLocalDate();
        return java.util.stream.Stream.of(today,today.minusDays(1)).flatMap(day->times.stream().map(time->day.atTime(time).atZone(ist).toInstant()))
            .filter(run->!run.isAfter(now)).max(java.util.Comparator.naturalOrder()).orElseThrow();
    }
    /** false: Cashfree's balance ran out, so stop for now. */
    public boolean run() {
        if(!manual.enabled() || !cipher.ready()) return true;
        settleUnasked(Instant.now());
        for(var row:jdbc.queryForList("SELECT i.id,i.manual_version,h.request_id FROM payment_schema.finance_payout_instruction i JOIN payment_schema.finance_bank_head h ON h.chef_identity_id=i.chef_identity_id JOIN payment_schema.finance_bank_request r ON r.id=h.request_id WHERE i.payout_channel='CRAVES_MANUAL' AND i.status='RESERVED' AND i.amount<=? AND i.created_at<=? AND r.ifsc IS NOT NULL AND r.state NOT IN ('VALIDATION_FAILED','NAME_MISMATCH','APPLICANT_ACTION_REQUIRED','SUPERSEDED') ORDER BY i.created_at,i.id LIMIT 25",transfers.limit(),java.sql.Timestamp.from(lastRun(runTimes,Instant.now()))))
            act(row,"authorize",Action.AUTHORIZE_TRANSFER,"cashfree/"+row.get("request_id"),null,null,null);
        for(var row:jdbc.queryForList("SELECT id,chef_identity_id,manual_version,amount,manual_destination_reference,manual_authorized_at FROM payment_schema.finance_payout_instruction WHERE payout_channel='CRAVES_MANUAL' AND status='SUBMITTING' AND manual_destination_reference LIKE 'cashfree/%' ORDER BY manual_authorized_at,id LIMIT 50")) {
            UUID id=(UUID)row.get("id");
            try {
                String amount=LedgerMoney.text((BigDecimal)row.get("amount"));
                var result=transfers.step('c',id,amount,((java.sql.Timestamp)row.get("manual_authorized_at")).toInstant(),request(row),()->payee(row));
                switch(result.step()) {
                    case PAID -> act(row,"paid",Action.CONFIRM_PAID,null,cut(result.evidence()),result.utr(),amount);
                    case FAILED -> act(row,"failed",Action.CONFIRM_NOT_SENT,null,cut(result.evidence()),null,null);
                    case OUT_OF_FUNDS -> {return false;}
                    case WAIT -> {}
                }
            } catch(RuntimeException e) {LOG.warn("Cashfree chef payout {} left for the next look: {}",id,e.getClass().getSimpleName());}
        }
        return true;
    }
    /** Withdrawals this worker recorded paid in the last week: one the payee's bank has since returned is recorded reversed. */
    public void recheck() {
        if(!cipher.ready()) return;
        for(var row:jdbc.queryForList("SELECT id,manual_version,amount FROM payment_schema.finance_payout_instruction WHERE payout_channel='CRAVES_MANUAL' AND status='PAID' AND manual_destination_reference LIKE 'cashfree/%' AND manual_paid_at>now()-interval '7 days' ORDER BY manual_paid_at,id LIMIT 200")) {
            UUID id=(UUID)row.get("id");
            try {
                String amount=LedgerMoney.text((BigDecimal)row.get("amount"));
                var result=transfers.recheck('c',id,amount);
                if(result.step()==CashfreeTransfers.Step.FAILED) {
                    LOG.error("CRAVES_ALERT alert=CASHFREE_PAYOUT_RETURNED chef payout={} the bank returned a paid withdrawal; the chef is on hold",id);
                    act(row,"reversed",Action.CONFIRM_REVERSED,null,cut(result.evidence()),null,amount);
                }
            } catch(RuntimeException e) {LOG.warn("Cashfree chef payout {} not rechecked: {}",id,e.getClass().getSimpleName());}
        }
    }
    /** The bank account the withdrawal was authorised to, even if the chef has saved another since. */
    private in.craves.integration.payout.bank.BankOnboardingModels.Details payee(Map<String,Object> row) {
        UUID request=request(row),chef=(UUID)row.get("chef_identity_id");
        return cipher.decrypt(request,chef,jdbc.queryForObject("SELECT encrypted_details FROM payment_schema.finance_bank_request WHERE id=? AND chef_identity_id=?",String.class,request,chef));
    }
    private static UUID request(Map<String,Object> row) {return UUID.fromString(row.get("manual_destination_reference").toString().substring("cashfree/".length()));}
    private void act(Map<String,Object> row,String step,Action action,String destination,String evidence,String utr,String amount) {
        UUID id=(UUID)row.get("id");
        // The same key each time: a repeat by this or another replica changes nothing.
        UUID key=UUID.nameUUIDFromBytes(("cashfree-chef/"+step+"/"+id).getBytes(StandardCharsets.UTF_8));
        try {
            transaction.executeWithoutResult(s->manual.change(SYSTEM,id,new Change(key,((Number)row.get("manual_version")).longValue(),action,REASON,destination,evidence,utr,amount,amount==null?null:Instant.now())));
        } catch(RuntimeException e) {LOG.warn("Cashfree chef payout {} not moved to {}: {}",id,action,e.getMessage());}
    }
    private static String cut(String value) {return value.substring(0,Math.min(value.length(),240));}
}
