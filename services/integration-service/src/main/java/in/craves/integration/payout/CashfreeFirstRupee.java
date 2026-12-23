package in.craves.integration.payout;

import in.craves.integration.payout.bank.BankDataCipher;
import in.craves.integration.payout.bank.BankOnboardingModels;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/**
 * Owner, 22 Dec 2026: every bank account a chef or rider saves is sent one rupee, so Cashfree holds it as a beneficiary
 * it has already paid before the first real payout. The rupee is Craves' own and is never taken back, so it touches no
 * balance and no ledger: payment_schema.cashfree_first_rupee is its whole record. Accounts saved before this existed
 * have no row, so the first looks send theirs too. Safe to repeat and to run on several replicas (CashfreeTransfers).
 */
@Service
@ConditionalOnProperty(name="craves.cashfree.payouts.first-rupee-enabled",havingValue="true",matchIfMissing=true)
public class CashfreeFirstRupee {
    private static final Logger LOG=LoggerFactory.getLogger(CashfreeFirstRupee.class);
    static final String AMOUNT="1.00";
    private final JdbcTemplate jdbc;private final CashfreeTransfers transfers;private final BankDataCipher cipher;private final int dailyLimit;
    /** dailyLimit: the most accounts started in one day (IST), so a flood of sign-ups cannot drain the Cashfree balance. */
    public CashfreeFirstRupee(JdbcTemplate jdbc,CashfreeTransfers transfers,BankDataCipher cipher,
                              @Value("${craves.cashfree.payouts.first-rupee-daily-limit:200}") int dailyLimit) {
        this.jdbc=jdbc;this.transfers=transfers;this.cipher=cipher;this.dailyLimit=dailyLimit;
    }
    /** false: Cashfree's balance ran out, so stop for now. */
    public boolean run() {
        if(!cipher.ready()) return true;
        int room=dailyLimit-jdbc.queryForObject("SELECT count(*) FROM payment_schema.cashfree_first_rupee WHERE created_at>=date_trunc('day',now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'",Integer.class);
        // The bank account a chef has on file now, and an approved rider's active one. A UPI ID (no IFSC) is never paid.
        if(room>0) jdbc.update("""
            INSERT INTO payment_schema.cashfree_first_rupee(account_id,kind)
            SELECT id,kind FROM (
                SELECT r.id,'c' AS kind,r.created_at FROM payment_schema.finance_bank_head h JOIN payment_schema.finance_bank_request r ON r.id=h.request_id
                WHERE r.ifsc IS NOT NULL AND r.state NOT IN ('VALIDATION_FAILED','NAME_MISMATCH','APPLICANT_ACTION_REQUIRED','SUPERSEDED')
                UNION ALL
                SELECT a.id,'r',a.set_at FROM fleet_schema.rider_payout_account a WHERE a.state='ACTIVE' AND a.ifsc IS NOT NULL
            ) saved WHERE NOT EXISTS(SELECT 1 FROM payment_schema.cashfree_first_rupee f WHERE f.account_id=saved.id)
            ORDER BY created_at LIMIT ? ON CONFLICT DO NOTHING""",room);
        for(var row:jdbc.queryForList("SELECT account_id,kind,created_at FROM payment_schema.cashfree_first_rupee WHERE state='SENDING' ORDER BY created_at,account_id LIMIT 50")) {
            UUID account=(UUID)row.get("account_id");
            try {
                // 'v': these transfer ids never meet a chef ('c') or rider ('r') payout's.
                var result=transfers.step('v',account,AMOUNT,((java.sql.Timestamp)row.get("created_at")).toInstant(),account,()->payee(account,row.get("kind").toString()));
                switch(result.step()) {
                    case PAID -> jdbc.update("UPDATE payment_schema.cashfree_first_rupee SET state='PAID',utr=?,evidence=?,updated_at=now() WHERE account_id=? AND state='SENDING'",result.utr(),cut(result.evidence()),account);
                    case FAILED -> {
                        jdbc.update("UPDATE payment_schema.cashfree_first_rupee SET state='FAILED',evidence=?,updated_at=now() WHERE account_id=? AND state='SENDING'",cut(result.evidence()),account);
                        LOG.error("CRAVES_ALERT alert=CASHFREE_FIRST_RUPEE_FAILED account={} kind={} {} the one rupee did not reach this saved bank account; its owner has to save a correct one",account,row.get("kind"),result.evidence());
                    }
                    case OUT_OF_FUNDS -> {return false;}
                    case WAIT -> {}
                }
            } catch(RuntimeException e) {LOG.warn("First rupee for account {} left for the next look: {}",account,e.getClass().getSimpleName());}
        }
        return true;
    }
    private BankOnboardingModels.Details payee(UUID account,String kind) {
        Map<String,Object> row="c".equals(kind)
            ?jdbc.queryForMap("SELECT chef_identity_id AS owner,encrypted_details FROM payment_schema.finance_bank_request WHERE id=?",account)
            :jdbc.queryForMap("SELECT rider_id AS owner,encrypted_details FROM fleet_schema.rider_payout_account WHERE id=?",account);
        return cipher.decrypt(account,(UUID)row.get("owner"),row.get("encrypted_details").toString());
    }
    private static String cut(String value) {return value==null?null:value.substring(0,Math.min(value.length(),240));}
}
