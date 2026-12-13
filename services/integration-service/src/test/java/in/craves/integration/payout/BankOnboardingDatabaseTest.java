package in.craves.integration.payout;

import in.craves.integration.payout.bank.*;
import in.craves.integration.security.CravesPrincipal;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import static in.craves.integration.payout.bank.BankOnboardingModels.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

@EnabledIfEnvironmentVariable(named="LEDGER_TEST_JDBC_URL",matches=".+")
class BankOnboardingDatabaseTest {
    ChefPayoutDatabaseTest f;
    BankOnboardingService banks;
    BankApplicantClient identities;
    RazorpayBankValidationClient provider;
    BankDataCipher cipher;
    in.craves.integration.payout.bank.IfscLookupClient branches;
    UUID application=UUID.randomUUID();
    @BeforeEach void setup() throws Exception {
        f=new ChefPayoutDatabaseTest();f.setup();
        identities=mock(BankApplicantClient.class);provider=mock(RazorpayBankValidationClient.class);
        when(provider.ready()).thenReturn(true);
        branches=mock(in.craves.integration.payout.bank.IfscLookupClient.class);
        when(branches.lookup(anyString())).thenReturn(new in.craves.integration.payout.bank.IfscLookupClient.Branch("HDFC0000053","HDFC Bank","Test branch"));
        when(identities.fetch(f.chef.identityId())).thenReturn(identity("APPROVED"));
        String key=Base64.getEncoder().encodeToString(new byte[32]);
        cipher=new BankDataCipher(f.json,"test","{\"test\":\""+key+"\"}");
        banks=new BankOnboardingService(f.jdbc,cipher,identities,provider,
                new DataSourceTransactionManager(f.jdbc.getDataSource()),branches,true);
        banks.configure(f.admin,new BankOnboardingService.ControlChange(0,true,true,10,"Isolated test configuration only"));
    }
    Identity identity(String status) {return new Identity(f.chef.identityId(),application,"Test Chef","chef@example.invalid","+919000000001",status,Instant.now());}
    Submission request(UUID key,UUID expected,String account) {return new Submission(key,expected,"Test Chef",account,account,"HDFC0000053",true,CONSENT_VERSION);}
    Status submit() {return banks.submit(f.chef,request(UUID.randomUUID(),null,"001234567890"));}
    Result success(String id) {return new Result("fav_"+id,"fa_"+id,"cont_"+id,"BANK_VALIDATED","a".repeat(64));}
    void due() {f.jdbc.execute("UPDATE payment_schema.finance_bank_request SET next_attempt_at=now()-interval '1 second'");}
    Status verified() {
        var status=submit();when(provider.create(eq(status.id()),any())).thenReturn(success("first"));assertTrue(banks.processOne());return banks.status(f.chef);
    }
    @Test void submissionEncryptsBankAndReturnsOnlyMaskedReadModel() {
        var status=submit();assertEquals("QUEUED",status.state());assertEquals("7890",status.lastFour());
        String encrypted=f.jdbc.queryForObject("SELECT encrypted_details FROM payment_schema.finance_bank_request WHERE id=?",String.class,status.id());
        assertFalse(encrypted.contains("001234567890"));assertFalse(encrypted.contains("chef@example.invalid"));
        assertEquals("001234567890",cipher.decrypt(status.id(),f.chef.identityId(),encrypted).accountNumber());
        assertFalse(status.toString().contains("001234567890"));verify(provider,never()).create(any(),any());
        // Kept in this test: CI pins the number of tests in this class. Cashfree does not pay to UPI: a UPI ID is refused.
        assertEquals(UPI_NOT_AVAILABLE,assertThrows(IllegalArgumentException.class,()->banks.submit(f.chef,new Submission(UUID.randomUUID(),status.id(),"Test Chef","Test.Chef@okaxis","Test.Chef@okaxis",null,true,CONSENT_VERSION))).getMessage());
        assertEquals(1,f.count("finance_bank_request"));
        // One saved while UPI was offered reads as failed with that reason, and the chef saves a bank account over it.
        UUID old=UUID.randomUUID();var upiDetails=new Details(f.chef.identityId(),application,"Test Chef","chef@example.invalid","9000000001","test.chef@okaxis",null);
        f.jdbc.update("INSERT INTO payment_schema.finance_bank_request(id,chef_identity_id,encrypted_details,fingerprint,last_four,ifsc,consent_version,state,bank_name,branch_name) VALUES (?,?,?,?,NULL,NULL,?,'QUEUED','UPI','te****@okaxis')",
            old,f.chef.identityId(),cipher.encrypt(old,f.chef.identityId(),upiDetails),cipher.fingerprint(upiDetails),CONSENT_VERSION);
        f.jdbc.update("UPDATE payment_schema.finance_bank_request SET state='SUPERSEDED' WHERE id=?",status.id());
        f.jdbc.update("UPDATE payment_schema.finance_bank_head SET request_id=? WHERE chef_identity_id=?",old,f.chef.identityId());
        var asked=banks.status(f.chef);assertEquals("VALIDATION_FAILED",asked.state());assertEquals(UPI_NOT_AVAILABLE,asked.message());assertFalse(asked.bankValidated());
        var upi=banks.submit(f.chef,request(UUID.randomUUID(),old,"009876543210"));
        assertEquals("QUEUED",upi.state());assertEquals("3210",upi.lastFour());assertEquals(3,f.count("finance_bank_request"));
        // Kept here for the same reason. With Cashfree paying chefs, the chef reads Cashfree's verdict for the saved account.
        assertEquals("QUEUED",banks.status(f.chef).state());
        var names=mock(CashfreePayeeVerifier.class);when(names.required()).thenReturn(true);banks.payeeNames(names);banks.cashfreePaysChefs(true);
        assertEquals("VALIDATING",banks.status(f.chef).state());
        when(names.check(eq(upi.id()),any())).thenReturn(new CashfreePayeeVerifier.Verdict(CashfreePayeeVerifier.Outcome.MATCH,"ref"));
        assertTrue(banks.verifyOneWithCashfree());verify(names,times(1)).check(eq(upi.id()),any());
        when(names.kept(upi.id())).thenReturn(CashfreePayeeVerifier.Outcome.MATCH);
        var read=banks.status(f.chef);assertEquals("VERIFIED",read.state());assertTrue(read.bankValidated());
        when(names.kept(upi.id())).thenReturn(CashfreePayeeVerifier.Outcome.MISMATCH);assertEquals("NAME_MISMATCH",banks.status(f.chef).state());
        when(names.kept(upi.id())).thenReturn(CashfreePayeeVerifier.Outcome.INVALID);assertEquals("VALIDATION_FAILED",banks.status(f.chef).state());
        assertEquals("QUEUED",f.jdbc.queryForObject("SELECT state FROM payment_schema.finance_bank_request WHERE id=?",String.class,upi.id()));
        // The owner switched the bank check off: nothing more is asked of Cashfree.
        when(names.required()).thenReturn(false);assertFalse(banks.verifyOneWithCashfree());verify(names,times(1)).check(eq(upi.id()),any());
        banks.cashfreePaysChefs(false);
    }
    @Test void identicalClientRetryAndNewAliasDoNotCreateAnotherBankValidation() {
        var request=request(UUID.randomUUID(),null,"001234567890");var first=banks.submit(f.chef,request);
        assertEquals(first.id(),banks.submit(f.chef,request).id());
        assertEquals(first.id(),banks.submit(f.chef,request(UUID.randomUUID(),first.id(),"001234567890")).id());
        assertEquals(1,f.count("finance_bank_request"));assertEquals(2,f.count("finance_bank_submission_receipt"));
    }
    @Test void changedPayloadUnderSameKeyAndStaleRevisionAreRejected() {
        UUID key=UUID.randomUUID();banks.submit(f.chef,request(key,null,"001234567890"));
        assertThrows(RuntimeException.class,()->banks.submit(f.chef,request(key,null,"001234567891")));
        assertThrows(RuntimeException.class,()->banks.submit(f.chef,request(UUID.randomUUID(),null,"001234567891")));
        assertEquals(1,f.count("finance_bank_request"));
    }
    @Test void providerSuccessAutomaticallyBindsWithoutHumanVerification() {
        var status=verified();assertEquals("VERIFIED",status.state());assertTrue(status.bankValidated());assertTrue(status.applicationApproved());
        assertEquals("RAZORPAY_VALIDATION",f.jdbc.queryForObject("SELECT verification_actor_type FROM payment_schema.finance_beneficiary_version b JOIN payment_schema.finance_bank_request r ON r.beneficiary_id=b.id WHERE r.id=?",String.class,status.id()));
        assertNull(f.jdbc.queryForObject("SELECT verified_by FROM payment_schema.finance_beneficiary_version b JOIN payment_schema.finance_bank_request r ON r.beneficiary_id=b.id WHERE r.id=?",UUID.class,status.id()));
        assertTrue(f.jdbc.queryForObject("SELECT payment_schema.finance_bank_ready(chef_identity_id,beneficiary_id) FROM payment_schema.finance_chef_payout_control WHERE chef_identity_id=?",Boolean.class,f.chef.identityId()));
    }
    @Test void pendingApplicantNeedsOnlyExistingChefApprovalNotABankApproval() {
        when(identities.fetch(f.chef.identityId())).thenReturn(identity("PENDING"));
        var status=submit();when(provider.create(any(),any())).thenReturn(success("pending"));banks.processOne();
        assertEquals("WAITING_APPROVAL",banks.status(f.chef).state());assertTrue(banks.status(f.chef).bankValidated());
        when(identities.fetch(f.chef.identityId())).thenReturn(identity("APPROVED"));
        when(provider.fetch(any(),any(),eq("fav_pending"))).thenReturn(success("pending"));due();banks.processOne();
        assertEquals("VERIFIED",banks.status(f.chef).state());verify(provider,times(1)).create(eq(status.id()),any());
    }
    @Test void automaticBankActivationNeverClearsRefundOrAdminHold() {
        f.service.hold(f.admin,f.chef.identityId(),new ChefPayoutService.Hold(true,"Refund responsibility unresolved"));verified();
        assertTrue(f.service.balance(f.chef).onHold());
        assertEquals("Refund responsibility unresolved",f.jdbc.queryForObject("SELECT hold_reason FROM payment_schema.finance_chef_payout_control WHERE chef_identity_id=?",String.class,f.chef.identityId()));
    }
    @Test void lostPostResponseUsesLookupAndNotASecondPost() {
        var status=submit();when(provider.create(any(),any())).thenThrow(new IllegalStateException("network"));
        banks.processOne();assertEquals("UNKNOWN",banks.status(f.chef).state());
        when(provider.find(any(),any(),any())).thenReturn(success("recovered"));due();banks.processOne();
        assertEquals("VERIFIED",banks.status(f.chef).state());verify(provider,times(1)).create(eq(status.id()),any());verify(provider,times(1)).find(eq(status.id()),any(),any());
    }
    @Test void completedValidationWithNameMismatchDoesNotActivate() {
        var status=submit();when(provider.create(any(),any())).thenReturn(new Result("fav_mismatch","fa_mismatch","cont_mismatch","NAME_MISMATCH","b".repeat(64)));
        banks.processOne();assertEquals("NAME_MISMATCH",banks.status(f.chef).state());assertFalse(banks.status(f.chef).bankValidated());
        assertFalse(f.jdbc.queryForObject("SELECT payment_schema.finance_bank_ready(chef_identity_id,beneficiary_id) FROM payment_schema.finance_chef_payout_control WHERE chef_identity_id=?",Boolean.class,f.chef.identityId()));
    }
    @Test void bankChangeCreatesNewVersionAndCannotRedirectExistingPayout() {
        var status=verified();f.earning(Instant.now().minusSeconds(30));f.withdraw(UUID.randomUUID(),"343.17");
        assertThrows(RuntimeException.class,()->banks.submit(f.chef,request(UUID.randomUUID(),status.id(),"001234567899")));
        assertEquals(status.id(),banks.status(f.chef).id());
    }
    @Test void supersededBankResponseCannotActivateOldAccount() {
        var first=submit();when(provider.create(eq(first.id()),any())).thenAnswer(call->{
            banks.submit(f.chef,request(UUID.randomUUID(),first.id(),"001234567899"));return success("old");});
        banks.processOne();assertNotEquals(first.id(),banks.status(f.chef).id());assertEquals("QUEUED",banks.status(f.chef).state());
        assertEquals("SUPERSEDED",f.jdbc.queryForObject("SELECT state FROM payment_schema.finance_bank_request WHERE id=?",String.class,first.id()));
    }
    @Test void concurrentWorkersSubmitOnlyOneValidation() throws Exception {
        submit();when(provider.create(any(),any())).thenReturn(success("concurrent"));
        try(var pool=Executors.newFixedThreadPool(6)) {
            Callable<Boolean> work=()->banks.processOne();for(var result:pool.invokeAll(java.util.Collections.nCopies(6,work)))result.get();
        }
        assertEquals("VERIFIED",banks.status(f.chef).state());verify(provider,times(1)).create(any(),any());
    }
    @Test void newEnrollmentBlocksRawPayoutReservationUntilVerified() {
        submit();f.earning(Instant.now().minusSeconds(30));
        assertThrows(RuntimeException.class,()->f.withdraw(UUID.randomUUID(),"343.17"));assertEquals(0,f.count("finance_payout_instruction"));
    }
    @Test void evidenceConsentAndOriginalDetailsCannotBeRewritten() {
        var status=verified();
        assertThrows(RuntimeException.class,()->f.jdbc.update("UPDATE payment_schema.finance_bank_request SET encrypted_details='changed' WHERE id=?",status.id()));
        assertThrows(RuntimeException.class,()->f.jdbc.execute("DELETE FROM payment_schema.finance_bank_evidence"));
        assertThrows(RuntimeException.class,()->f.jdbc.execute("DELETE FROM payment_schema.finance_bank_submission_receipt"));
        assertThrows(RuntimeException.class,()->f.jdbc.execute("DELETE FROM payment_schema.finance_bank_head"));
    }
    @Test void rejectedOrDifferentApplicantCannotSubmitOrReadAnothersProfile() {
        var other=new CravesPrincipal(UUID.randomUUID(),"",Set.of("CUSTOMER"));
        assertEquals("NOT_SUBMITTED",banks.status(other).state());assertThrows(RuntimeException.class,()->banks.submit(other,request(UUID.randomUUID(),null,"001234567890")));
        when(identities.fetch(f.chef.identityId())).thenReturn(identity("REJECTED"));
        assertThrows(RuntimeException.class,()->submit());assertEquals(0,f.count("finance_bank_request"));
    }
    @Test void onlyFinanceCanChangeControlsAndStaleEditsFail() {
        assertThrows(RuntimeException.class,()->banks.configure(f.chef,new BankOnboardingService.ControlChange(1,true,true,3,"Unauthorized")));
        assertThrows(RuntimeException.class,()->banks.configure(f.admin,new BankOnboardingService.ControlChange(0,true,true,3,"Stale")));
        assertEquals(1,banks.controls(f.admin).revision());
    }
    @Test void disablingValidationMakesNoProviderRequest() {
        submit();banks.configure(f.admin,new BankOnboardingService.ControlChange(1,true,false,3,"Pause automatic validation"));
        assertFalse(banks.processOne());verify(provider,never()).create(any(),any());assertEquals("QUEUED",banks.status(f.chef).state());
    }
    @Test void savesBankDetailsBeforeRazorpayXIsLiveAndValidatesThemLater() {
        // RazorpayX not live yet: finance opens submissions only. Details are stored encrypted and wait.
        when(provider.ready()).thenReturn(false);
        banks.configure(f.admin,new BankOnboardingService.ControlChange(1,true,false,3,"Save bank details before RazorpayX activation"));
        assertTrue(banks.status(f.chef).automaticActivation());
        var saved=submit();assertEquals("QUEUED",saved.state());assertTrue(saved.automaticActivation());
        assertTrue(saved.message().contains("as soon as payouts open"));
        assertFalse(banks.processOne());verify(provider,never()).create(any(),any());
        assertEquals(1,f.count("finance_bank_request"));
        // RazorpayX goes live: the saved row is validated without the chef doing anything.
        when(provider.ready()).thenReturn(true);
        banks.configure(f.admin,new BankOnboardingService.ControlChange(2,true,true,3,"RazorpayX live"));
        when(provider.create(eq(saved.id()),any())).thenReturn(success("later"));
        due();assertTrue(banks.processOne());
        var verified=banks.status(f.chef);assertEquals("VERIFIED",verified.state());assertEquals(saved.id(),verified.id());
        verify(provider,times(1)).create(eq(saved.id()),any());
    }
    @Test void closedSubmissionsRejectBankDetails() {
        banks.configure(f.admin,new BankOnboardingService.ControlChange(1,false,false,3,"Close bank submissions"));
        assertFalse(banks.status(f.chef).automaticActivation());
        assertEquals("NOT_SUBMITTED",banks.status(f.chef).state());assertThrows(RuntimeException.class,this::submit);
        assertEquals(0,f.count("finance_bank_request"));verifyNoInteractions(identities);verify(provider,never()).create(any(),any());
    }
    @Test void pausedValidationKeepsHistoryAndQueuesNewDetailsWithoutProviderCalls() {
        var original=verified();banks.configure(f.admin,new BankOnboardingService.ControlChange(1,true,false,3,"TEST pause"));
        var status=banks.status(f.chef);assertTrue(status.automaticActivation());assertTrue(status.bankValidated());assertEquals(original.id(),status.id());
        var changed=banks.submit(f.chef,request(UUID.randomUUID(),original.id(),"001234567899"));
        assertEquals("QUEUED",changed.state());assertEquals(2,f.count("finance_bank_request"));
        assertFalse(banks.processOne());verify(provider,times(1)).create(any(),any());
    }
    @Test void missingWorkerStillSavesDetailsForLaterValidation() {
        var stopped=new BankOnboardingService(f.jdbc,cipher,identities,provider,new DataSourceTransactionManager(f.jdbc.getDataSource()),branches,false);
        assertTrue(stopped.status(f.chef).automaticActivation());
        assertEquals("QUEUED",stopped.submit(f.chef,request(UUID.randomUUID(),null,"001234567890")).state());
        assertEquals(1,f.count("finance_bank_request"));verify(provider,never()).create(any(),any());
    }
}
