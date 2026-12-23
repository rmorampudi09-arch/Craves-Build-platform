package in.craves.integration.payout;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.json.JsonMapper;
import in.craves.integration.fleet.FleetApiException;
import in.craves.integration.fleet.FleetDatabase;
import in.craves.integration.fleet.FleetPolicyStore;
import in.craves.integration.fleet.FleetRoleClient;
import in.craves.integration.fleet.FleetStorage;
import in.craves.integration.fleet.admin.FleetAdminModels.Admin;
import in.craves.integration.fleet.admin.FleetAdminService;
import in.craves.integration.fleet.rider.FleetRiderModels.PayoutAccountInput;
import in.craves.integration.fleet.rider.FleetRiderModels.SignUp;
import in.craves.integration.fleet.rider.FleetRiderService;
import in.craves.integration.fleet.rider.FleetSignupService;
import in.craves.integration.payout.CashfreePayoutClient.Beneficiary;
import in.craves.integration.payout.CashfreePayoutClient.BeneficiaryState;
import in.craves.integration.payout.CashfreePayoutClient.Receipt;
import in.craves.integration.payout.CashfreePayoutClient.Transfer;
import in.craves.integration.payout.bank.BankDataCipher;
import in.craves.integration.security.CravesPrincipal;
import java.math.BigDecimal;
import java.util.Base64;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.mockito.ArgumentCaptor;
import org.springframework.transaction.support.TransactionTemplate;

/** Owner, 22 Dec 2026: one rupee to every saved bank account, and three bank accounts a person at most. Real database, Cashfree stood in for. */
@EnabledIfEnvironmentVariable(named = "LEDGER_TEST_JDBC_URL", matches = ".+")
class CashfreeFirstRupeeDatabaseTest {
    final FleetDatabase fleet = new FleetDatabase();
    final ObjectMapper json = JsonMapper.builder().findAndAddModules().build();
    final BankDataCipher cipher = new BankDataCipher(json, "k1", "{\"k1\":\"" + Base64.getEncoder().encodeToString(new byte[32]) + "\"}");
    final CashfreePayoutClient cashfree = mock(CashfreePayoutClient.class);
    final CashfreePayeeVerifier verifier = mock(CashfreePayeeVerifier.class);
    final FleetAdminService admin = new FleetAdminService(fleet.db, json, mock(FleetStorage.class), mock(FleetRoleClient.class), cipher);
    final Admin person = new Admin(UUID.randomUUID(), "Admin +91 98xxxxx210");

    CashfreeFirstRupee firstRupee(int dailyLimit) {
        return new CashfreeFirstRupee(fleet.db, new CashfreeTransfers(fleet.db, cashfree, verifier, new BigDecimal("25000")), cipher, dailyLimit);
    }

    UUID riderWithAccount(String name, String phone, String account) {
        UUID rider = fleet.rider(name, phone);
        admin.setPayoutAccount(person, UUID.randomUUID(), rider,
            new in.craves.integration.fleet.admin.FleetAdminModels.PayoutAccountInput("BANK", null, account, "HDFC0001234", name, true));
        return rider;
    }

    String state(UUID rider) {
        return fleet.db.queryForList("SELECT f.state FROM payment_schema.cashfree_first_rupee f JOIN fleet_schema.rider_payout_account a "
            + "ON a.id = f.account_id WHERE a.rider_id = ?", String.class, rider).stream().findFirst().orElse(null);
    }

    @Test
    void aSavedBankAccountIsSentOneRupeeOnceAndNoMoreThanTheDaysLimitAreStarted() {
        UUID ravi = riderWithAccount("Ravi Kumar", "+919876543210", "123456789012");
        when(cashfree.ready()).thenReturn(true);
        when(cashfree.beneficiary(anyString(), any(), any(), any(), any(), any())).thenReturn(new Beneficiary("cb_1", BeneficiaryState.READY, "VERIFIED"));
        CashfreeTransfers transfers = new CashfreeTransfers(fleet.db, cashfree, verifier, new BigDecimal("25000"));
        transfers.beneficiaryFirst(true);
        CashfreeFirstRupee first = new CashfreeFirstRupee(fleet.db, transfers, cipher, 1);

        assertThat(first.run()).isTrue();
        ArgumentCaptor<Transfer> sent = ArgumentCaptor.forClass(Transfer.class);
        verify(cashfree).submit(sent.capture());
        assertThat(sent.getValue().amount()).isEqualTo("1.00");
        assertThat(sent.getValue().beneficiaryId()).isEqualTo("cb_1");
        assertThat(sent.getValue().account()).isEqualTo("123456789012");
        assertThat(sent.getValue().transferId()).startsWith("v");
        assertThat(state(ravi)).isEqualTo("SENDING");

        // Cashfree has it now: nothing is sent again, and the bank's confirmation records it paid.
        when(cashfree.fetch(eq(sent.getValue().transferId()), eq("1.00"))).thenReturn(new Receipt("9001", "SUCCESS", "COMPLETED", "UTR0001"));
        assertThat(first.run()).isTrue();
        assertThat(first.run()).isTrue();
        verify(cashfree, times(1)).submit(any());
        assertThat(fleet.db.queryForMap("SELECT state, utr, kind FROM payment_schema.cashfree_first_rupee"))
            .containsEntry("state", "PAID").containsEntry("utr", "UTR0001").containsEntry("kind", "r");
        // Craves' own rupee: no rider payout and no earning is made for it.
        assertThat(fleet.db.queryForObject("SELECT count(*) FROM fleet_schema.rider_payout_instruction", Long.class)).isZero();

        // The day's limit (one here) is used up, so a second rider's account waits for tomorrow.
        UUID sita = riderWithAccount("Sita Devi", "+919876543211", "223456789012");
        assertThat(first.run()).isTrue();
        assertThat(state(sita)).isNull();
        verify(cashfree, times(1)).submit(any());
        // With room, it is started; a refusal that is the account's fault is recorded failed and not sent again.
        CashfreeFirstRupee roomy = new CashfreeFirstRupee(fleet.db, transfers, cipher, 200);
        assertThat(roomy.run()).isTrue();
        verify(cashfree, times(2)).submit(sent.capture());
        when(cashfree.fetch(eq(sent.getValue().transferId()), eq("1.00"))).thenReturn(new Receipt("9002", "FAILED", "INVALID_ACCOUNT_FAIL", null));
        assertThat(roomy.run()).isTrue();
        assertThat(roomy.run()).isTrue();
        assertThat(state(sita)).isEqualTo("FAILED");
        verify(cashfree, times(2)).submit(any());
    }

    @Test
    void aRiderMayUseThreeBankAccountsAndAnApplicantsAccountIsNotPaidYet() {
        FleetRiderService riders = new FleetRiderService(fleet.db, new FleetPolicyStore(fleet.db, json), FleetDatabase.properties(true), mock(FleetStorage.class));
        FleetSignupService signup = new FleetSignupService(fleet.db, riders, cipher);
        TransactionTemplate tx = new TransactionTemplate(fleet.transactions);
        CravesPrincipal asha = new CravesPrincipal(UUID.randomUUID(), "+919812345678", Set.of());
        tx.executeWithoutResult(s -> signup.signUp(asha, new SignUp("Asha Rao", "te", "PETROL", "TS09EA1234", true, "Honda Activa")));
        for (String account : new String[] {"111111111111", "222222222222", "333333333333"}) {
            tx.executeWithoutResult(s -> signup.submitPayoutAccount(asha.identityId(), new PayoutAccountInput("BANK", "Asha Rao", null, account, "HDFC0001234")));
        }
        // One of her three again is allowed; a fourth is not.
        tx.executeWithoutResult(s -> signup.submitPayoutAccount(asha.identityId(), new PayoutAccountInput("BANK", "Asha Rao", null, "111111111111", "HDFC0001234")));
        assertThatThrownBy(() -> tx.executeWithoutResult(s -> signup.submitPayoutAccount(asha.identityId(),
            new PayoutAccountInput("BANK", "Asha Rao", null, "444444444444", "HDFC0001234"))))
            .isInstanceOfSatisfying(FleetApiException.class, error -> {
                assertThat(error.status()).isEqualTo(422);
                assertThat(error.code()).isEqualTo("PAYOUT_ACCOUNT_LIMIT");
            });
        // She is still applying, so her account is not ACTIVE and gets no rupee yet.
        when(cashfree.ready()).thenReturn(true);
        assertThat(firstRupee(200).run()).isTrue();
        verify(cashfree, never()).submit(any());
        assertThat(fleet.db.queryForObject("SELECT count(*) FROM payment_schema.cashfree_first_rupee", Long.class)).isZero();
    }
}
