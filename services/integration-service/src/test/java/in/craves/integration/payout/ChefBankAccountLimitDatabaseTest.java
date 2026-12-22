package in.craves.integration.payout;

import static in.craves.integration.payout.bank.BankOnboardingModels.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import in.craves.integration.payout.bank.BankApplicantClient;
import in.craves.integration.payout.bank.BankDataCipher;
import in.craves.integration.payout.bank.BankOnboardingService;
import in.craves.integration.payout.bank.IfscLookupClient;
import in.craves.integration.payout.bank.RazorpayBankValidationClient;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.Base64;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.web.server.ResponseStatusException;

/** Owner, 22 Dec 2026: a chef may use three bank accounts in all, and the one on file is sent one rupee. */
@EnabledIfEnvironmentVariable(named="LEDGER_TEST_JDBC_URL",matches=".+")
class ChefBankAccountLimitDatabaseTest {
    @Test void aChefMayUseThreeBankAccountsAndTheOneOnFileGetsOneRupee() throws Exception {
        var f=new ChefPayoutDatabaseTest();f.setup();
        var identities=mock(BankApplicantClient.class);var provider=mock(RazorpayBankValidationClient.class);when(provider.ready()).thenReturn(true);
        var branches=mock(IfscLookupClient.class);when(branches.lookup(anyString())).thenReturn(new IfscLookupClient.Branch("HDFC0000053","HDFC Bank","Test branch"));
        when(identities.fetch(f.chef.identityId())).thenReturn(new Identity(f.chef.identityId(),UUID.randomUUID(),"Test Chef","chef@example.invalid","+919000000001","APPROVED",Instant.now()));
        var cipher=new BankDataCipher(f.json,"test","{\"test\":\""+Base64.getEncoder().encodeToString(new byte[32])+"\"}");
        var banks=new BankOnboardingService(f.jdbc,cipher,identities,provider,new DataSourceTransactionManager(f.jdbc.getDataSource()),branches,true);
        banks.configure(f.admin,new BankOnboardingService.ControlChange(0,true,true,10,"Isolated test configuration only"));
        UUID current=null;
        for(String account:new String[]{"001234567891","001234567892","001234567893"})
            current=banks.submit(f.chef,new Submission(UUID.randomUUID(),current,"Test Chef",account,account,"HDFC0000053",true,CONSENT_VERSION)).id();
        UUID third=current;
        var refused=assertThrows(ResponseStatusException.class,()->banks.submit(f.chef,new Submission(UUID.randomUUID(),third,"Test Chef","001234567894","001234567894","HDFC0000053",true,CONSENT_VERSION)));
        assertEquals(BankOnboardingService.ACCOUNT_LIMIT,refused.getReason());
        // One of the three again is allowed.
        UUID back=banks.submit(f.chef,new Submission(UUID.randomUUID(),third,"Test Chef","001234567891","001234567891","HDFC0000053",true,CONSENT_VERSION)).id();
        assertNotEquals(third,back);

        var cashfree=mock(CashfreePayoutClient.class);when(cashfree.ready()).thenReturn(true);
        var transfers=new CashfreeTransfers(f.jdbc,cashfree,mock(CashfreePayeeVerifier.class),new BigDecimal("25000"));
        assertTrue(new CashfreeFirstRupee(f.jdbc,transfers,cipher,200).run());
        // Looked for by its own account: the shared test database may hold rider accounts other tests left behind.
        verify(cashfree,times(1)).submit(argThat(t->"1.00".equals(t.amount()) && "001234567891".equals(t.account())));
        assertEquals("c",f.jdbc.queryForObject("SELECT kind FROM payment_schema.cashfree_first_rupee WHERE account_id=?",String.class,back));
    }
}
