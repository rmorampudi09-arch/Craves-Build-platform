package in.craves.integration.fleet.money;

import in.craves.integration.fleet.FleetApiException;
import in.craves.integration.fleet.admin.FleetAdminModels.Admin;
import in.craves.integration.fleet.money.FleetMoneyModels.BatchInput;
import in.craves.integration.payout.CashfreeTransfers;
import in.craves.integration.payout.bank.BankDataCipher;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.ZonedDateTime;
import java.util.Map;
import java.util.UUID;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Pays riders through Cashfree with nobody approving (owner's decision, 3 Dec 2026). From 9:00 IST it makes the day's
 * withdrawal file, and on a Monday the weekly file, exactly as an admin would (FleetPayouts), approves and sends them
 * itself, and marks each payout paid with the bank's UTR or failed. It only ever touches files it made: a file an admin
 * makes stays manual from start to finish, and so does that day's file of that kind.
 */
@Service
@ConditionalOnProperty(name = {"craves.fleet.enabled", "craves.cashfree.payouts.riders-enabled"}, havingValue = "true")
public class FleetCashfreePayouts {
    private static final Logger LOGGER = LoggerFactory.getLogger(FleetCashfreePayouts.class);
    // Two names because a payout file is never approved by whoever made it (V157). Files made by MAKER are the automatic ones.
    static final Admin MAKER = new Admin(UUID.fromString("ca5f0000-0000-4000-8000-0000000041de"), "Craves automatic payouts");
    static final Admin CHECKER = new Admin(UUID.fromString("ca5f0000-0000-4000-8000-00000000c4ec"), "Craves automatic approval");
    private final JdbcTemplate jdbc;
    private final FleetPayouts payouts;
    private final CashfreeTransfers transfers;
    private final BankDataCipher cipher;
    private final TransactionTemplate transaction;

    public FleetCashfreePayouts(JdbcTemplate jdbc, FleetPayouts payouts, CashfreeTransfers transfers, BankDataCipher cipher,
                                PlatformTransactionManager manager) {
        this.jdbc = jdbc;
        this.payouts = payouts;
        this.transfers = transfers;
        this.cipher = cipher;
        this.transaction = new TransactionTemplate(manager);
    }

    /** false: Cashfree's balance ran out, so stop for now. */
    public boolean run() {
        return run(ZonedDateTime.now(FleetPayouts.IST));
    }

    boolean run(ZonedDateTime now) {
        LocalDate today = now.toLocalDate();
        if (payouts.withdrawNow()) {
            makeForWaitingWithdrawals(today);
        }
        if (now.getHour() >= 9) {
            if (!payouts.withdrawNow()) {
                make("DAILY_WITHDRAWAL", today);
            }
            if (today.getDayOfWeek() == DayOfWeek.MONDAY) {
                make("WEEKLY", today);
            }
        }
        for (UUID batch : mine("CREATED")) {
            quietly("approve", batch, () -> payouts.approve(CHECKER, key("approve", batch), batch));
        }
        for (UUID batch : mine("APPROVED")) {
            quietly("send", batch, () -> payouts.markSent(MAKER, key("sent", batch), batch));
        }
        // A rider who replaced the account a waiting withdrawal was filed with is paid to the new one. Only while the old
        // account was never confirmed, so nothing can have been sent to it.
        jdbc.update("""
            UPDATE fleet_schema.rider_payout_instruction i SET payout_account_id = a.id
            FROM fleet_schema.rider_payout_account a, fleet_schema.rider_payout_batch b, fleet_schema.rider_payout_account old
            WHERE b.id = i.batch_id AND b.created_by = ? AND b.status = 'SENT' AND i.state = 'PENDING'
              AND old.id = i.payout_account_id AND old.state = 'REPLACED'
              AND a.rider_id = i.rider_id AND a.state = 'ACTIVE' AND a.payouts_paused_at IS NULL
              AND NOT EXISTS (SELECT 1 FROM payment_schema.cashfree_payee_verification v WHERE v.account_id = old.id AND v.outcome = 'MATCH')""",
            MAKER.id());
        for (Map<String, Object> row : jdbc.queryForList("SELECT i.id, i.batch_id, i.rider_id, i.amount_paise, b.sent_at, a.id AS account_id, "
            + "a.encrypted_details FROM fleet_schema.rider_payout_instruction i JOIN fleet_schema.rider_payout_batch b ON b.id = i.batch_id "
            + "JOIN fleet_schema.rider_payout_account a ON a.id = i.payout_account_id WHERE b.created_by = ? AND b.status = 'SENT' "
            + "AND i.state = 'PENDING' AND i.amount_paise <= ? ORDER BY i.id LIMIT 200", MAKER.id(),
            transfers.limit().movePointRight(2).longValue())) {
            UUID id = (UUID) row.get("id");
            UUID batch = (UUID) row.get("batch_id");
            try {
                var result = transfers.step('r', id, BigDecimal.valueOf(((Number) row.get("amount_paise")).longValue(), 2).toPlainString(),
                    ((java.sql.Timestamp) row.get("sent_at")).toInstant(), (UUID) row.get("account_id"), () -> cipher.decrypt((UUID) row.get("account_id"), (UUID) row.get("rider_id"), (String) row.get("encrypted_details")));
                switch (result.step()) {
                    case PAID -> quietly("mark paid", id, () -> payouts.markPaid(MAKER, key("paid", id), batch, id, result.utr()));
                    case FAILED -> quietly("mark failed", id,
                        () -> payouts.markFailed(MAKER, key("failed", id), batch, id, "Cashfree could not pay this: " + result.evidence()));
                    case OUT_OF_FUNDS -> {
                        return false;
                    }
                    case WAIT -> {
                    }
                }
            } catch (RuntimeException exception) {
                LOGGER.warn("Cashfree rider payout {} left for the next look: {}", id, exception.getClass().getSimpleName());
            }
        }
        return true;
    }

    /** Payouts this worker marked paid in the last week: one the rider's bank has since returned is recorded reversed. */
    public void recheck() {
        for (Map<String, Object> row : jdbc.queryForList("SELECT id, batch_id, amount_paise FROM fleet_schema.rider_payout_instruction "
            + "WHERE state = 'PAID' AND marked_by = ? AND marked_at > now() - interval '7 days' ORDER BY id LIMIT 500", MAKER.id())) {
            UUID id = (UUID) row.get("id");
            try {
                var result = transfers.recheck('r', id, BigDecimal.valueOf(((Number) row.get("amount_paise")).longValue(), 2).toPlainString());
                if (result.step() == CashfreeTransfers.Step.FAILED) {
                    quietly("reverse", id, () -> payouts.reverse(MAKER, key("reversed", id), (UUID) row.get("batch_id"), id,
                        "Cashfree reports the bank returned this payout: " + result.evidence()));
                }
            } catch (RuntimeException exception) {
                LOGGER.warn("Cashfree rider payout {} not rechecked: {}", id, exception.getClass().getSimpleName());
            }
        }
    }

    /**
     * Withdraw-now: at any hour, one file for the withdrawals waiting at this look. Its key is the oldest of them, so a
     * repeat by this or another replica answers as the first did and the next look's file gets a key of its own.
     */
    private void makeForWaitingWithdrawals(LocalDate today) {
        UUID oldest = jdbc.queryForList("SELECT i.id FROM fleet_schema.rider_payout_instruction i WHERE i.kind = 'DAILY_WITHDRAWAL' "
            + "AND i.batch_id IS NULL AND i.state = 'PENDING' AND i.payout_date <= ? ORDER BY i.created_at, i.id LIMIT 1", UUID.class, today)
            .stream().findFirst().orElse(null);
        if (oldest == null) {
            return;
        }
        try {
            transaction.execute(status -> payouts.createBatch(MAKER, key("DAILY_WITHDRAWAL", oldest), new BatchInput("DAILY_WITHDRAWAL", today)));
        } catch (FleetApiException nothing) {
            // NOTHING_TO_PAY: the waiting rider has no account to pay just now.
        }
    }

    private void make(String kind, LocalDate date) {
        if (Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS (SELECT 1 FROM fleet_schema.rider_payout_batch WHERE kind = ? AND payout_date = ?)",
            Boolean.class, kind, date))) {
            return;
        }
        try {
            transaction.execute(status -> payouts.createBatch(MAKER, key(kind, date), new BatchInput(kind, date)));
        } catch (FleetApiException nothing) {
            // NOTHING_TO_PAY, or another replica made it first.
        }
    }

    private java.util.List<UUID> mine(String status) {
        return jdbc.queryForList("SELECT id FROM fleet_schema.rider_payout_batch WHERE created_by = ? AND status = ? ORDER BY created_at",
            UUID.class, MAKER.id(), status);
    }

    private void quietly(String step, UUID id, Supplier<Object> work) {
        try {
            transaction.execute(status -> work.get());
        } catch (RuntimeException exception) {
            LOGGER.error("CRAVES_ALERT alert=CASHFREE_RIDER_PAYOUT_STEP_FAILED step=\"{}\" id={} {}", step, id, exception.getMessage());
        }
    }

    /** The same key each time, so a repeat by this or another replica answers as the first did. */
    private static UUID key(String step, Object id) {
        return UUID.nameUUIDFromBytes(("cashfree-rider/" + step + "/" + id).getBytes(StandardCharsets.UTF_8));
    }
}
