package in.craves.integration.fleet.money;

import static org.assertj.core.api.Assertions.assertThat;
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
import in.craves.integration.fleet.FleetDatabase;
import in.craves.integration.fleet.FleetPolicyStore;
import in.craves.integration.fleet.FleetRoleClient;
import in.craves.integration.fleet.FleetStorage;
import in.craves.integration.fleet.admin.FleetAdminModels.Admin;
import in.craves.integration.fleet.admin.FleetAdminModels.PayoutAccountInput;
import in.craves.integration.fleet.admin.FleetAdminService;
import in.craves.integration.fleet.money.FleetMoneyModels.BatchInput;
import in.craves.integration.fleet.pay.FleetPay.Ending;
import in.craves.integration.fleet.trip.FleetTripPay;
import in.craves.integration.fleet.trip.FleetTripPayFinalized;
import in.craves.integration.ledger.LedgerPostingService;
import in.craves.integration.payout.CashfreePayeeVerifier;
import in.craves.integration.payout.CashfreePayeeVerifier.Outcome;
import in.craves.integration.payout.CashfreePayeeVerifier.Verdict;
import in.craves.integration.payout.CashfreePayoutClient;
import in.craves.integration.payout.CashfreePayoutClient.Receipt;
import in.craves.integration.payout.CashfreePayoutClient.Transfer;
import in.craves.integration.payout.CashfreeTransfers;
import in.craves.integration.payout.bank.BankDataCipher;
import java.math.BigDecimal;
import java.time.ZonedDateTime;
import java.util.Base64;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.mockito.ArgumentCaptor;
import org.springframework.transaction.support.TransactionTemplate;

/** Automatic rider payouts against a real database, with Cashfree stood in for: the same files, UTRs and journal as by hand. */
@EnabledIfEnvironmentVariable(named = "LEDGER_TEST_JDBC_URL", matches = ".+")
class FleetCashfreePayoutsDatabaseTest {
    final FleetDatabase fleet = new FleetDatabase();
    final ObjectMapper json = JsonMapper.builder().findAndAddModules().build();
    final BankDataCipher cipher = new BankDataCipher(json, "k1", "{\"k1\":\"" + Base64.getEncoder().encodeToString(new byte[32]) + "\"}");
    final Admin person = new Admin(UUID.randomUUID(), "Admin +91 98xxxxx210");
    final CashfreePayoutClient cashfree = mock(CashfreePayoutClient.class);
    final CashfreePayeeVerifier verifier = mock(CashfreePayeeVerifier.class);
    // Ten in the morning on a day that is not a Monday (yesterday, on a Monday), so only the withdrawal file is made.
    final ZonedDateTime ten = ZonedDateTime.now(FleetPayouts.IST).withHour(10)
        .minusDays(ZonedDateTime.now(FleetPayouts.IST).getDayOfWeek() == java.time.DayOfWeek.MONDAY ? 1 : 0);
    FleetPayouts payouts;
    FleetCashfreePayouts automatic;
    UUID ravi;

    @BeforeEach
    void setUp() {
        FleetAdminService admin = new FleetAdminService(fleet.db, json, mock(FleetStorage.class), mock(FleetRoleClient.class), cipher);
        LedgerPostingService ledger = new LedgerPostingService(fleet.db, json, true);
        FleetEarnings earnings = new FleetEarnings(fleet.db, json, ledger, admin, fleet.transactions, Runnable::run, false, "", 0, 0, true);
        payouts = new FleetPayouts(fleet.db, ledger, admin, earnings, cipher, FleetDatabase.properties(true), 500, true);
        automatic = new FleetCashfreePayouts(fleet.db, payouts, new CashfreeTransfers(fleet.db, cashfree, verifier, new BigDecimal("25000")), cipher,
            fleet.transactions);
        FleetTripPay pay = new FleetTripPay(fleet.db, new FleetPolicyStore(fleet.db, json), json,
            event -> earnings.onTripPayFinalized((FleetTripPayFinalized) event));
        ravi = fleet.rider("Ravi Kumar", "+919876543210");
        admin.setPayoutAccount(person, UUID.randomUUID(), ravi, new PayoutAccountInput("BANK", null, "123456789012", "HDFC0001234", "Ravi Kumar", true));
        // One ₹67 trip whose pay is withdrawable now (as FleetPayoutsDatabaseTest.earned), and a ₹50 withdrawal due today.
        UUID trip = fleet.trip(UUID.randomUUID());
        fleet.db.update("UPDATE fleet_schema.trip SET state = 'DELIVERED', rider_id = ?, rate_card_version = '2026-10-v1', "
            + "pickup_distance_m = 1800, drop_distance_m = 4200, picked_up_at = now(), finished_at = now() WHERE id = ?", ravi, trip);
        pay.finalizePay(trip, Ending.DELIVERED, false, null);
        fleet.db.update("UPDATE fleet_schema.trip SET pay_finalized_at = now() - interval '2 days' WHERE id = ?", trip);
        fleet.db.update("UPDATE fleet_schema.rider_earning SET withdrawable_at = now() - interval '1 day' WHERE trip_id = ?", trip);
        payouts.withdraw(ravi, "rider-withdraw-1", 5000L);
        fleet.db.update("UPDATE fleet_schema.rider_payout_instruction SET payout_date = ?", ten.toLocalDate());
        when(cashfree.ready()).thenReturn(true);
        when(verifier.required()).thenReturn(true);
        when(verifier.check(any(), any())).thenReturn(new Verdict(Outcome.MATCH, "9001"));
    }

    String state() {
        return fleet.db.queryForObject("SELECT state FROM fleet_schema.rider_payout_instruction", String.class);
    }

    @Test
    void aWithdrawalIsSentOnceAndMarkedPaidWithTheBanksUtr() {
        assertThat(automatic.run(ten.withHour(8))).isTrue();
        assertThat(fleet.db.queryForObject("SELECT count(*) FROM fleet_schema.rider_payout_batch", Long.class)).isZero();

        assertThat(automatic.run(ten)).isTrue(); // makes, approves and sends the file; Cashfree has never seen the transfer
        ArgumentCaptor<Transfer> sent = ArgumentCaptor.forClass(Transfer.class);
        verify(cashfree).submit(sent.capture());
        assertThat(sent.getValue().transferId()).matches("r[0-9a-f]{32}_0");
        assertThat(sent.getValue().amount()).isEqualTo("50.00");
        assertThat(sent.getValue().account()).isEqualTo("123456789012");
        assertThat(sent.getValue().ifsc()).isEqualTo("HDFC0001234");
        assertThat(state()).isEqualTo("PENDING");

        when(cashfree.fetch(sent.getValue().transferId(), "50.00")).thenReturn(new Receipt("777", "PENDING", "SENT_TO_BANK", null));
        automatic.run(ten);
        assertThat(state()).isEqualTo("PENDING");

        when(cashfree.fetch(sent.getValue().transferId(), "50.00")).thenReturn(new Receipt("777", "SUCCESS", "COMPLETED", "123456789012"));
        automatic.run(ten);
        automatic.run(ten);
        verify(cashfree, times(1)).submit(any());
        assertThat(fleet.db.queryForMap("SELECT state, utr, marked_by_name FROM fleet_schema.rider_payout_instruction"))
            .containsEntry("state", "PAID").containsEntry("utr", "123456789012").containsEntry("marked_by_name", "Craves automatic payouts");
        assertThat(fleet.db.queryForMap("SELECT status, created_by_name, approved_by_name FROM fleet_schema.rider_payout_batch"))
            .containsEntry("status", "CLOSED").containsEntry("created_by_name", "Craves automatic payouts")
            .containsEntry("approved_by_name", "Craves automatic approval");
        assertThat(fleet.db.queryForObject("SELECT count(*) FROM payment_schema.ledger_transaction WHERE event_type = 'RIDER_PAYOUT_PAID' "
            + "AND actor_type = 'SERVICE'", Long.class)).isEqualTo(1);

        // Days later the rider's bank returns the money: the hourly recheck records the reversal once.
        automatic.recheck();
        assertThat(state()).isEqualTo("PAID");
        when(cashfree.fetch(sent.getValue().transferId(), "50.00")).thenReturn(new Receipt("777", "REVERSED", "RETURNED_FROM_BENEFICIARY", "123456789012"));
        automatic.recheck();
        automatic.recheck();
        assertThat(state()).isEqualTo("FAILED");
        assertThat(fleet.db.queryForObject("SELECT count(*) FROM payment_schema.ledger_transaction WHERE event_type = 'RIDER_PAYOUT_REVERSED' "
            + "AND actor_type = 'SERVICE'", Long.class)).isEqualTo(1);
        assertThat(payouts.balance(ravi).withdrawable()).isGreaterThanOrEqualTo(5000L);
    }

    @Test
    void moneySentButNeverConfirmedIsPaidAfterThreeDays() {
        automatic.run(ten);
        when(cashfree.fetch(anyString(), eq("50.00"))).thenReturn(new Receipt("777", "SUCCESS", "SENT_TO_BENEFICIARY", "123456789012"));
        automatic.run(ten);
        assertThat(state()).isEqualTo("PENDING");
        fleet.db.update("UPDATE fleet_schema.rider_payout_batch SET sent_at = now() - interval '73 hours'");
        automatic.run(ten);
        assertThat(state()).isEqualTo("PAID");
    }

    @Test
    void anEmptyCashfreeBalanceStopsTheRunAndTheNextOneSendsUnderANewId() {
        automatic.run(ten);
        when(cashfree.fetch(anyString(), eq("50.00"))).thenReturn(new Receipt("777", "REJECTED", "INSUFFICIENT_BALANCE", null));
        assertThat(automatic.run(ten)).isFalse();
        assertThat(state()).isEqualTo("PENDING");

        when(cashfree.fetch(anyString(), eq("50.00"))).thenReturn(null);
        assertThat(automatic.run(ten)).isTrue();
        ArgumentCaptor<Transfer> sent = ArgumentCaptor.forClass(Transfer.class);
        verify(cashfree, times(2)).submit(sent.capture());
        assertThat(sent.getAllValues().get(1).transferId()).endsWith("_1").startsWith(sent.getAllValues().get(0).transferId().substring(0, 33));
    }

    @Test
    void aWrongAccountFailsThePayoutAndTheMoneyIsBackInTheBalance() {
        automatic.run(ten);
        when(cashfree.fetch(anyString(), eq("50.00"))).thenReturn(new Receipt("777", "FAILED", "INVALID_BENE_ACCOUNT_OR_IFSC", null));
        assertThat(automatic.run(ten)).isTrue();
        assertThat(fleet.db.queryForMap("SELECT state, failure_reason FROM fleet_schema.rider_payout_instruction")).containsEntry("state", "FAILED")
            .containsEntry("failure_reason", "Cashfree could not pay this: cashfree/777/FAILED/INVALID_BENE_ACCOUNT_OR_IFSC");
        assertThat(fleet.db.queryForObject("SELECT payouts_paused_at IS NOT NULL FROM fleet_schema.rider_payout_account", Boolean.class)).isTrue();
        assertThat(payouts.balance(ravi).withdrawable()).isGreaterThanOrEqualTo(5000L);
    }

    @Test
    void aRefusalThatIsNotTheRidersFaultKeepsThePayoutWaitingAndNeverPausesTheAccount() {
        automatic.run(ten);
        when(cashfree.fetch(anyString(), eq("50.00"))).thenReturn(new Receipt("777", "REJECTED", "ACCOUNT_CONFIGURATION_ISSUE", null));
        for (int look = 0; look < 5; look++) {
            assertThat(automatic.run(ten)).isTrue();
        }
        // Two more tries at once, then it rests: the rider is not told to fix an account that is fine.
        String tries = "SELECT attempt FROM payment_schema.cashfree_transfer_attempt";
        assertThat(state()).isEqualTo("PENDING");
        assertThat(fleet.db.queryForObject(tries, Integer.class)).isEqualTo(2);
        assertThat(fleet.db.queryForObject("SELECT payouts_paused_at IS NULL FROM fleet_schema.rider_payout_account", Boolean.class)).isTrue();

        fleet.db.update("UPDATE payment_schema.cashfree_transfer_attempt SET updated_at = now() - interval '7 hours'");
        automatic.run(ten);
        automatic.run(ten);
        assertThat(fleet.db.queryForObject(tries, Integer.class)).as("once more after resting").isEqualTo(3);
        assertThat(state()).isEqualTo("PENDING");
    }

    @Test
    void nothingIsSentUntilTheBankConfirmsTheAccountIsTheRiders() {
        when(verifier.check(any(), any())).thenReturn(new Verdict(Outcome.UNKNOWN, null));
        assertThat(automatic.run(ten)).isTrue();
        assertThat(state()).isEqualTo("PENDING");

        when(verifier.check(any(), any())).thenReturn(new Verdict(Outcome.MISMATCH, "9002"));
        assertThat(automatic.run(ten)).isTrue();
        verify(cashfree, never()).submit(any());
        assertThat(fleet.db.queryForMap("SELECT state, failure_reason FROM fleet_schema.rider_payout_instruction")).containsEntry("state", "FAILED")
            .containsEntry("failure_reason", "Cashfree could not pay this: the bank's name for this account is not the payee's name "
                + "(Cashfree verification 9002)");
        assertThat(fleet.db.queryForObject("SELECT payouts_paused_at IS NOT NULL FROM fleet_schema.rider_payout_account", Boolean.class)).isTrue();
        assertThat(payouts.balance(ravi).withdrawable()).isGreaterThanOrEqualTo(5000L);
    }

    @Test
    void aWaitingWithdrawalFollowsTheRiderToTheAccountTheyChangedTo() {
        when(verifier.check(any(), any())).thenReturn(new Verdict(Outcome.UNKNOWN, null));
        assertThat(automatic.run(ten)).isTrue(); // filed and sent, waiting for the first account to be confirmed
        verify(cashfree, never()).submit(any());

        new FleetAdminService(fleet.db, json, mock(FleetStorage.class), mock(FleetRoleClient.class), cipher).setPayoutAccount(person,
            UUID.randomUUID(), ravi, new PayoutAccountInput("BANK", null, "987654321098", "ICIC0005678", "Ravi Kumar", true));
        when(verifier.check(any(), any())).thenReturn(new Verdict(Outcome.MATCH, "9003"));
        assertThat(automatic.run(ten)).isTrue();
        ArgumentCaptor<Transfer> sent = ArgumentCaptor.forClass(Transfer.class);
        verify(cashfree).submit(sent.capture());
        assertThat(sent.getValue().account()).isEqualTo("987654321098");
        assertThat(sent.getValue().ifsc()).isEqualTo("ICIC0005678");
        assertThat(fleet.db.queryForObject("SELECT a.state FROM fleet_schema.rider_payout_instruction i JOIN fleet_schema.rider_payout_account a "
            + "ON a.id = i.payout_account_id", String.class)).isEqualTo("ACTIVE");
    }

    @Test
    void aFileAnAdminMadeIsNeverSentAutomatically() {
        new TransactionTemplate(fleet.transactions).execute(status -> payouts.createBatch(person, UUID.randomUUID(),
            new BatchInput("DAILY_WITHDRAWAL", ten.toLocalDate())));
        assertThat(automatic.run(ten)).isTrue();
        assertThat(fleet.db.queryForObject("SELECT status FROM fleet_schema.rider_payout_batch", String.class)).isEqualTo("CREATED");
        verify(cashfree, never()).fetch(anyString(), anyString());
        verify(cashfree, never()).submit(any());
    }

    @Test
    void withWithdrawNowAWithdrawalIsFiledAndSentAtAnyHourAndADayHasAFileForEachLook() {
        payouts.withdrawNow(true);
        String files = "SELECT count(*) FROM fleet_schema.rider_payout_batch WHERE kind = 'DAILY_WITHDRAWAL' AND status = 'SENT'";

        assertThat(automatic.run(ten.withHour(8))).isTrue(); // before nine: no waiting for the morning file
        assertThat(fleet.db.queryForObject(files, Long.class)).isEqualTo(1L);
        verify(cashfree).submit(any());

        automatic.run(ten.withHour(8));
        assertThat(fleet.db.queryForObject(files, Long.class)).as("nothing new is waiting").isEqualTo(1L);

        // A second withdrawal the same day gets a file of its own at the next look.
        fleet.db.update("INSERT INTO fleet_schema.rider_payout_instruction (id, rider_id, kind, payout_date, amount_paise, payout_account_id) "
            + "SELECT ?, rider_id, kind, payout_date, 1000, payout_account_id FROM fleet_schema.rider_payout_instruction", UUID.randomUUID());
        automatic.run(ten.withHour(8));
        assertThat(fleet.db.queryForObject(files, Long.class)).isEqualTo(2L);
        assertThat(fleet.db.queryForObject("SELECT count(*) FROM fleet_schema.rider_payout_instruction WHERE batch_id IS NULL", Long.class)).isZero();
    }
}
