package in.craves.integration.finance.source;

import in.craves.integration.ledger.LedgerPostingService;
import in.craves.integration.payout.CashfreeChefPayouts;
import in.craves.integration.payout.CashfreePayoutClient;
import in.craves.integration.payout.CashfreePayoutClient.Receipt;
import in.craves.integration.payout.CashfreePayoutClient.Transfer;
import in.craves.integration.payout.CashfreeTransfers;
import in.craves.integration.payout.ChefPayoutService;
import in.craves.integration.payout.ManualChefSettlementService;
import in.craves.integration.payout.RazorpayXPayoutClient;
import in.craves.integration.payout.bank.BankDataCipher;
import in.craves.integration.payout.bank.BankOnboardingModels;
import in.craves.integration.security.CravesPrincipal;
import java.math.BigDecimal;
import java.util.Base64;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.mockito.ArgumentCaptor;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

/** Automatic chef payouts against a real database, with Cashfree stood in for: the manual channel's own rules and journal. */
@EnabledIfEnvironmentVariable(named="LEDGER_TEST_JDBC_URL",matches=".+")
class CashfreeChefPayoutDatabaseTest {
    OrderFinancialFinalizationDatabaseTest f;
    ChefPayoutService balances;CashfreeChefPayouts automatic;BankDataCipher cipher;ManualChefSettlementService manual;
    final CashfreePayoutClient cashfree=mock(CashfreePayoutClient.class);
    final in.craves.integration.payout.CashfreePayeeVerifier verifier=mock(in.craves.integration.payout.CashfreePayeeVerifier.class);
    @BeforeEach void setup() {
        assertEquals("true",System.getenv("CRAVES_DISPOSABLE_TEST_DATABASE"),"Disposable CI database acknowledgement is required before schema reset");
        f=new OrderFinancialFinalizationDatabaseTest();f.setup();
        f.payment(f.quote.total(),"PAID",f.customer);assertEquals("POSTED",f.accept(f.event(f.snapshot,"DELIVERED")).result());
        var ledger=new LedgerPostingService(f.jdbc,f.json,true);
        manual=new ManualChefSettlementService(f.jdbc,f.json,f.policies,ledger,true);
        balances=new ChefPayoutService(f.jdbc,f.json,f.policies,ledger,mock(RazorpayXPayoutClient.class),manual);
        cipher=new BankDataCipher(f.json,"k1","{\"k1\":\""+Base64.getEncoder().encodeToString(new byte[32])+"\"}");
        when(verifier.required()).thenReturn(true);when(verifier.check(any(),any())).thenReturn(verdict("MATCH"));
        automatic=new CashfreeChefPayouts(f.jdbc,manual,new CashfreeTransfers(f.jdbc,cashfree,verifier,new BigDecimal("25000")),cipher,f.tx.getTransactionManager(),"","09:00");
    }
    void withdraw() {f.tx.execute(s->balances.withdraw(new CravesPrincipal(f.chef,"",Set.of("CHEF")),new ChefPayoutService.Withdrawal(UUID.randomUUID(),"338.52")));}
    void savedBankAccount() {saved("123456789012","HDFC0001234");}
    void saved(String account,String ifsc) {
        UUID id=UUID.randomUUID();var details=new BankOnboardingModels.Details(f.chef,UUID.randomUUID(),"Test Chef","chef@example.test","9876543210",account,ifsc);
        f.jdbc.update("INSERT INTO payment_schema.finance_bank_request(id,chef_identity_id,encrypted_details,fingerprint,last_four,ifsc,consent_version,state) VALUES (?,?,?,?,?,?,'TEST','QUEUED')",id,f.chef,cipher.encrypt(id,f.chef,details),cipher.fingerprint(details),ifsc==null?null:"9012",ifsc);
        f.jdbc.update("INSERT INTO payment_schema.finance_bank_head(chef_identity_id,request_id) VALUES (?,?)",f.chef,id);
    }
    in.craves.integration.payout.CashfreePayeeVerifier.Verdict verdict(String outcome) {return new in.craves.integration.payout.CashfreePayeeVerifier.Verdict(in.craves.integration.payout.CashfreePayeeVerifier.Outcome.valueOf(outcome),"9001");}
    String status() {return f.jdbc.queryForObject("SELECT status FROM payment_schema.finance_payout_instruction",String.class);}
    @Test void aWithdrawalIsSentToTheSavedAccountOnceAndRecordedPaidWithTheUtr() {
        savedBankAccount();withdraw();
        assertTrue(automatic.run());
        var sent=ArgumentCaptor.forClass(Transfer.class);verify(cashfree).submit(sent.capture());
        assertTrue(sent.getValue().transferId().matches("c[0-9a-f]{32}_0"));assertEquals("338.52",sent.getValue().amount());
        assertEquals("123456789012",sent.getValue().account());assertEquals("HDFC0001234",sent.getValue().ifsc());assertEquals("SUBMITTING",status());
        when(cashfree.fetch(sent.getValue().transferId(),"338.52")).thenReturn(new Receipt("777","SUCCESS","SENT_TO_BENEFICIARY","123456789012"));
        automatic.run();assertEquals("SUBMITTING",status());
        when(cashfree.fetch(sent.getValue().transferId(),"338.52")).thenReturn(new Receipt("777","SUCCESS","COMPLETED","123456789012"));
        automatic.run();automatic.run();
        verify(cashfree,times(1)).submit(any());assertEquals("PAID",status());
        assertEquals("123456789012",f.jdbc.queryForObject("SELECT transfer_reference FROM payment_schema.finance_payout_instruction",String.class));
        assertEquals(1,f.count("ledger_transaction WHERE event_type='CHEF_MANUAL_PAYOUT_CONFIRMED' AND actor_type='SERVICE'"));
        // Days later the chef's bank returns the money: the hourly recheck records the reversal once and holds the chef.
        automatic.recheck();assertEquals("PAID",status());
        when(cashfree.fetch(sent.getValue().transferId(),"338.52")).thenReturn(new Receipt("777","REVERSED","RETURNED_FROM_BENEFICIARY","123456789012"));
        automatic.recheck();automatic.recheck();assertEquals("REVERSED",status());
        assertEquals(1,f.count("ledger_transaction WHERE event_type='CHEF_MANUAL_PAYOUT_REVERSED' AND actor_type='SERVICE'"));
        assertEquals(0,f.count("finance_payout_allocation WHERE active"));
        assertTrue(f.jdbc.queryForObject("SELECT on_hold FROM payment_schema.finance_chef_payout_control WHERE chef_identity_id=?",Boolean.class,f.chef));
    }
    @Test void aSavedUpiIdIsNeverPaid() {
        // Cashfree's wallet does not pay to UPI: the withdrawal waits until the chef saves a bank account.
        saved("test.chef@okaxis",null);withdraw();assertTrue(automatic.run());
        assertEquals("RESERVED",status());verify(cashfree,never()).fetch(anyString(),anyString());verify(cashfree,never()).submit(any());
    }
    @Test void aRefusalThatIsNotTheChefsFaultIsTriedAgainAndNeverFailsTheWithdrawal() {
        savedBankAccount();withdraw();automatic.run();
        when(cashfree.fetch(anyString(),anyString())).thenReturn(new Receipt("777","REJECTED","ACCOUNT_CONFIGURATION_ISSUE",null));
        for(int look=0;look<5;look++) assertTrue(automatic.run());
        // Two more tries at once, then it rests: still in flight, and the chef is neither held nor asked to fix anything.
        assertEquals("SUBMITTING",status());assertEquals(2,f.jdbc.queryForObject("SELECT attempt FROM payment_schema.cashfree_transfer_attempt",Integer.class));
        assertEquals(0,f.count("finance_chef_payout_control WHERE hold_reason='Manual bank payment requires operational review'"));assertEquals(1,f.count("finance_payout_allocation WHERE active"));
        // Hours later it is tried once more, and paid when Cashfree pays.
        f.jdbc.update("UPDATE payment_schema.cashfree_transfer_attempt SET updated_at=now()-interval '7 hours'");
        automatic.run();automatic.run();
        assertEquals(3,f.jdbc.queryForObject("SELECT attempt FROM payment_schema.cashfree_transfer_attempt",Integer.class));assertEquals("SUBMITTING",status());
        when(cashfree.fetch(anyString(),anyString())).thenReturn(new Receipt("778","SUCCESS","COMPLETED","123456789012"));
        automatic.run();assertEquals("PAID",status());
    }
    @Test void nothingIsSentUntilTheBankConfirmsTheAccountIsTheChefs() {
        savedBankAccount();withdraw();
        when(verifier.check(any(),any())).thenReturn(verdict("UNKNOWN"));
        assertTrue(automatic.run());assertEquals("SUBMITTING",status());
        when(verifier.check(any(),any())).thenReturn(verdict("MISMATCH"));
        assertTrue(automatic.run());verify(cashfree,never()).submit(any());assertEquals("FAILED",status());
        assertEquals(0,f.count("finance_payout_allocation WHERE active"));
        assertTrue(f.jdbc.queryForObject("SELECT on_hold FROM payment_schema.finance_chef_payout_control WHERE chef_identity_id=?",Boolean.class,f.chef));
    }
    @Test void aWithdrawalAskedForAfterTheLastRunWaitsForTheNextOne() {
        // "00:00": the last run was midnight (IST), before this withdrawal was asked for.
        var twiceADay=new CashfreeChefPayouts(f.jdbc,manual,new CashfreeTransfers(f.jdbc,cashfree,verifier,new BigDecimal("25000")),cipher,f.tx.getTransactionManager(),"00:00","");
        savedBankAccount();withdraw();
        assertTrue(twiceADay.run());assertTrue(twiceADay.run());
        assertEquals("RESERVED",status());verify(cashfree,never()).submit(any());
        assertTrue(automatic.run());
        verify(cashfree,times(1)).submit(any());assertEquals("SUBMITTING",status());
        // Once sent, every look follows it, whatever the run times.
        when(cashfree.fetch(anyString(),anyString())).thenReturn(new Receipt("777","SUCCESS","COMPLETED","123456789012"));
        twiceADay.run();twiceADay.run();
        assertEquals("PAID",status());verify(cashfree,times(1)).submit(any());
    }
    /** That time of day in India, on the day the test order's earnings became available plus the given days. */
    java.time.Instant india(int plusDays,int hour) {
        var zone=java.time.ZoneId.of("Asia/Kolkata");
        return f.jdbc.queryForObject("SELECT manual_available_at FROM payment_schema.finance_payable",java.sql.Timestamp.class).toInstant().atZone(zone).toLocalDate().plusDays(plusDays).atTime(hour,0).atZone(zone).toInstant();
    }
    @Test void aChefWhoDidNotAskIsSettledTheNextMorningOnceWithoutUsingTheDaysWithdrawal() {
        savedBankAccount();
        // The day the money was earned nothing is settled, and the next day not before 09:00 India time.
        assertEquals(0,automatic.settleUnasked(india(0,23)));assertEquals(0,automatic.settleUnasked(india(1,8)));
        assertEquals(0,f.count("finance_payout_instruction"));
        // From 09:00 the next day: the whole balance, once.
        assertEquals(1,automatic.settleUnasked(india(1,12)));assertEquals(0,automatic.settleUnasked(india(1,12)));
        assertEquals("RESERVED",status());
        assertEquals(0,new BigDecimal("338.52").compareTo(f.jdbc.queryForObject("SELECT amount FROM payment_schema.finance_payout_instruction",BigDecimal.class)));
        // It did not use the chef's one withdrawal of the day, and the next look sends it like one the chef asked for.
        assertEquals(0,f.count("finance_manual_withdrawal_day"));
        assertTrue(automatic.run());verify(cashfree,times(1)).submit(any());assertEquals("SUBMITTING",status());
    }
    @Test void aChefWithNoBankAccountOrWhoAlreadyAskedIsNotSettledInTheMorning() {
        // No saved bank account: left for an admin.
        assertEquals(0,automatic.settleUnasked(india(1,12)));
        // The chef asked: that withdrawal holds the money, so the morning adds nothing.
        savedBankAccount();withdraw();
        assertEquals(0,automatic.settleUnasked(india(1,12)));assertEquals(1,f.count("finance_payout_instruction"));
        // Switched off: nothing, whatever the time.
        var off=new CashfreeChefPayouts(f.jdbc,manual,new CashfreeTransfers(f.jdbc,cashfree,verifier,new BigDecimal("25000")),cipher,f.tx.getTransactionManager(),"","");
        assertEquals(0,off.settleUnasked(india(1,12)));
    }
    @Test void withBeneficiaryFirstThePayeeIsAddedAndSeenVerifiedBeforeAnythingIsSentAndIsLookedAtAgainAfterARefusal() {
        var transfers=new CashfreeTransfers(f.jdbc,cashfree,verifier,new BigDecimal("25000"));transfers.beneficiaryFirst(true);
        var documented=new CashfreeChefPayouts(f.jdbc,manual,transfers,cipher,f.tx.getTransactionManager(),"","");
        savedBankAccount();withdraw();
        // Cashfree is still verifying the beneficiary: nothing is sent, nothing fails.
        when(cashfree.beneficiary(anyString(),anyString(),anyString(),anyString(),any(),any())).thenReturn(new CashfreePayoutClient.Beneficiary("cb_x",CashfreePayoutClient.BeneficiaryState.WAIT,"INITIATED"));
        assertTrue(documented.run());assertTrue(documented.run());
        assertEquals("SUBMITTING",status());verify(cashfree,never()).submit(any());
        // Verified: the transfer names the beneficiary, with the chef's phone and email having gone with it.
        when(cashfree.beneficiary(anyString(),anyString(),anyString(),anyString(),any(),any())).thenReturn(new CashfreePayoutClient.Beneficiary("cb_x",CashfreePayoutClient.BeneficiaryState.READY,"VERIFIED"));
        assertTrue(documented.run());
        var sent=ArgumentCaptor.forClass(Transfer.class);verify(cashfree).submit(sent.capture());
        assertEquals("cb_x",sent.getValue().beneficiaryId());
        verify(cashfree,atLeastOnce()).beneficiary(org.mockito.ArgumentMatchers.matches("cb_[0-9a-f]{32}"),eq("Test Chef"),eq("123456789012"),eq("HDFC0001234"),eq("chef@example.test"),eq("9876543210"));
        // Cashfree's partner bank does not know the beneficiary: the next try looks at the beneficiary again before sending.
        when(cashfree.fetch(anyString(),anyString())).thenReturn(new Receipt("777","FAILED","BENE_NOT_REGISTERED",null));
        assertTrue(documented.run());
        when(cashfree.fetch(anyString(),anyString())).thenReturn(null);
        clearInvocations(cashfree);assertTrue(documented.run());
        verify(cashfree).beneficiary(anyString(),anyString(),anyString(),anyString(),any(),any());verify(cashfree).submit(any());assertEquals("SUBMITTING",status());
    }
    @Test void aBankAccountCashfreeWillNotTakeAsABeneficiaryFailsTheWithdrawalLikeAWrongAccount() {
        var transfers=new CashfreeTransfers(f.jdbc,cashfree,verifier,new BigDecimal("25000"));transfers.beneficiaryFirst(true);
        var documented=new CashfreeChefPayouts(f.jdbc,manual,transfers,cipher,f.tx.getTransactionManager(),"","");
        savedBankAccount();withdraw();
        when(cashfree.beneficiary(anyString(),anyString(),anyString(),anyString(),any(),any())).thenReturn(new CashfreePayoutClient.Beneficiary("cb_x",CashfreePayoutClient.BeneficiaryState.INVALID,"INVALID"));
        assertTrue(documented.run());assertTrue(documented.run());
        verify(cashfree,never()).submit(any());assertEquals("FAILED",status());assertEquals(0,f.count("finance_payout_allocation WHERE active"));
    }
    @Test void aChefWithNoSavedBankAccountIsLeftForAnAdmin() {
        withdraw();assertTrue(automatic.run());
        assertEquals("RESERVED",status());verify(cashfree,never()).fetch(anyString(),anyString());verify(cashfree,never()).submit(any());
    }
    @Test void aRefusalByThePayeesBankReleasesTheMoneyAndHoldsTheChef() {
        savedBankAccount();withdraw();automatic.run();
        when(cashfree.fetch(anyString(),anyString())).thenReturn(new Receipt("777","FAILED","INVALID_BENE_ACCOUNT_OR_IFSC",null));
        assertTrue(automatic.run());assertEquals("FAILED",status());
        assertEquals(0,f.count("finance_payout_allocation WHERE active"));
        assertTrue(f.jdbc.queryForObject("SELECT on_hold FROM payment_schema.finance_chef_payout_control WHERE chef_identity_id=?",Boolean.class,f.chef));
    }
    @Test void anEmptyCashfreeBalanceStopsTheRunAndKeepsTheWithdrawalInFlight() {
        savedBankAccount();withdraw();automatic.run();
        when(cashfree.fetch(anyString(),anyString())).thenReturn(new Receipt("777","REJECTED","INSUFFICIENT_BALANCE",null));
        assertFalse(automatic.run());assertEquals("SUBMITTING",status());
        when(cashfree.fetch(anyString(),anyString())).thenReturn(null);
        assertTrue(automatic.run());
        var sent=ArgumentCaptor.forClass(Transfer.class);verify(cashfree,times(2)).submit(sent.capture());
        assertTrue(sent.getAllValues().get(1).transferId().endsWith("_1"));
    }
}
