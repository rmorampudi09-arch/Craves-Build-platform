package in.craves.integration.delivery.command;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import in.craves.integration.delivery.command.DeliveryCommandModels.DeliveryCommandMessage;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

@Repository
public class DeliveryCommandRepository {
    /**
     * SQL true when the chef order whose id is %1$s is cancelled (R16 item 11): order-service's ORDER_CANCELLED, or a refund
     * it requested for the order, the only signal before that event existed.
     * shortcut: any refund counts as a cancel (today refunds come only before the chef accepts); drop the refund half before
     * order-service ships item-level refunds, or a partial refund ends a delivery.
     */
    public static final String CANCELLED_ORDER = "(EXISTS (SELECT 1 FROM delivery_schema.order_cancelled oc WHERE oc.chef_sub_order_id = %1$s) "
        + "OR EXISTS (SELECT 1 FROM payment_schema.refund r WHERE r.chef_sub_order_id = %1$s))";

    private final JdbcTemplate jdbc;
    private final ObjectMapper objectMapper;

    public DeliveryCommandRepository(JdbcTemplate jdbc, ObjectMapper objectMapper) {
        this.jdbc = jdbc;
        this.objectMapper = objectMapper;
    }

    @Transactional
    public CommandRecord createOrFind(DeliveryCommandMessage message) {
        jdbc.update("""
            INSERT INTO delivery_schema.delivery_command
                (id, chef_sub_order_id, order_id, command_type, status, ready_at, promised_ready_at, dispatch_at,
                 idempotency_key, payload, source_event_id, created_at, updated_at)
            VALUES (?, ?, ?, 'QUOTE_AND_CREATE', 'SCHEDULED', ?, ?, ?, ?, ?::jsonb, ?, now(), now())
            ON CONFLICT (chef_sub_order_id) DO NOTHING
            """,
            message.commandId(),
            message.chefSubOrderId(),
            message.orderId(),
            toDatabaseTimestamp(message.readyAt()),
            // The promise stays as accepted; an early ready tap moves only ready_at (accelerateScheduled).
            toDatabaseTimestamp(message.readyAt()),
            toDatabaseTimestamp(message.dispatchAt()),
            message.idempotencyKey(),
            writeJson(message),
            message.sourceEventId()
        );
        return findByChefSubOrderId(message.chefSubOrderId())
            .orElseThrow(() -> new IllegalStateException("Delivery command was not persisted"));
    }

    public Optional<CommandRecord> findByChefSubOrderId(UUID chefSubOrderId) {
        return queryOne("""
            SELECT id, chef_sub_order_id, order_id, status, attempt_count, payload,
                   scheduled_sequence_number, service_bus_message_id,
                   reconciliation_provider_id, reconciliation_client_reference,
                   reconciliation_started_at, reconciliation_attempt_count,
                   provider_wait_attempt_count, provider_wait_started_at, next_provider_retry_at, processing_started_at
            FROM delivery_schema.delivery_command
            WHERE chef_sub_order_id = ?
            """, chefSubOrderId);
    }

    public Optional<CommandRecord> findById(UUID commandId) {
        return queryOne("""
            SELECT id, chef_sub_order_id, order_id, status, attempt_count, payload,
                   scheduled_sequence_number, service_bus_message_id,
                   reconciliation_provider_id, reconciliation_client_reference,
                   reconciliation_started_at, reconciliation_attempt_count,
                   provider_wait_attempt_count, provider_wait_started_at, next_provider_retry_at, processing_started_at
            FROM delivery_schema.delivery_command
            WHERE id = ?
            """, commandId);
    }

    /**
     * How late this order's kitchen usually taps "ready" against the time it promised on accepting: the median over its
     * orders of the last 14 days, from 10 orders on; empty below that (R16 10, the per-kitchen correction). A kitchen is
     * its chef on the order's finance snapshot; the taps are the fleet's record of ORDER_READY_FOR_PICKUP.
     */
    public Optional<Duration> kitchenReadyLateness(UUID chefSubOrderId) {
        return jdbc.query("""
            SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM r.ready_at - c.promised_ready_at)) AS late_s
            FROM payment_schema.finance_issued_snapshot mine
            JOIN payment_schema.finance_issued_snapshot f ON f.chef_identity_id = mine.chef_identity_id
            JOIN delivery_schema.delivery_command c ON c.chef_sub_order_id = f.chef_order_id
            JOIN fleet_schema.chef_ready r ON r.chef_sub_order_id = c.chef_sub_order_id
            WHERE mine.chef_order_id = ? AND c.promised_ready_at > now() - INTERVAL '14 days'
              -- An order is issued at checkout, before its promise: this bounds the chef's history to an index range (V180).
              AND f.issued_at > now() - INTERVAL '21 days'
            HAVING count(*) >= 10
            """, (rs, row) -> Duration.ofSeconds(Math.round(rs.getDouble("late_s"))), chefSubOrderId).stream().findFirst();
    }

    /** order-service cancelled the chef order (ORDER_CANCELLED): stored once, the first cancel's reason kept. True the first time. */
    public boolean recordOrderCancelled(UUID chefSubOrderId, String reason, Instant cancelledAt) {
        return jdbc.update("INSERT INTO delivery_schema.order_cancelled (chef_sub_order_id, reason, cancelled_at) VALUES (?, ?, ?) "
            + "ON CONFLICT (chef_sub_order_id) DO NOTHING", chefSubOrderId, reason, toDatabaseTimestamp(cancelledAt)) == 1;
    }

    /**
     * Whether order-service cancelled the chef order (ORDER_CANCELLED), so its delivery command books nobody. Never a refund
     * alone, unlike CANCELLED_ORDER: one may have failed or be partial, and the food must still go.
     */
    public boolean orderCancelled(UUID chefSubOrderId) {
        return Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS (SELECT 1 FROM delivery_schema.order_cancelled WHERE "
            + "chef_sub_order_id = ?)", Boolean.class, chefSubOrderId));
    }

    /** Whether the sweeper ended this command at the courier wait cap (DeliveryCommandSweeper). */
    public boolean endedAtWaitCap(UUID commandId) {
        return endedWith(commandId, DeliveryCommandSweeper.WAIT_CAP);
    }

    public boolean endedWith(UUID commandId, String lastError) {
        return Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS (SELECT 1 FROM delivery_schema.delivery_command WHERE id = ? "
            + "AND status = 'DEAD_LETTER' AND last_error = ?)", Boolean.class, commandId, lastError));
    }

    /**
     * The promised ready time of a command that no worker has started and no ready tap has moved (accelerateScheduled moves
     * ready_at off the promise); empty otherwise. Only such a command may wait for the food (R16 18).
     */
    public Optional<Instant> untappedPromise(UUID commandId) {
        return jdbc.query("""
            SELECT promised_ready_at FROM delivery_schema.delivery_command
            WHERE id = ? AND status = 'SCHEDULED' AND attempt_count = 0 AND ready_at = promised_ready_at
            """, (rs, row) -> rs.getObject("promised_ready_at", OffsetDateTime.class).toInstant(), commandId).stream().findFirst();
    }

    public boolean recordScheduled(UUID commandId, long sequenceNumber, String serviceBusMessageId) {
        return jdbc.update("""
            UPDATE delivery_schema.delivery_command
            SET scheduled_sequence_number = ?, service_bus_message_id = ?, updated_at = now()
            WHERE id = ? AND scheduled_sequence_number IS NULL
            """, sequenceNumber, serviceBusMessageId, commandId) == 1;
    }

    public boolean accelerateScheduled(UUID commandId,
                                       DeliveryCommandMessage message,
                                       String serviceBusMessageId) {
        return jdbc.update("""
            UPDATE delivery_schema.delivery_command
            SET ready_at = ?,
                dispatch_at = ?,
                payload = ?::jsonb,
                source_event_id = ?,
                scheduled_sequence_number = NULL,
                service_bus_message_id = ?,
                updated_at = now()
            WHERE id = ?
              AND status = 'SCHEDULED'
              AND attempt_count = 0
            """,
            toDatabaseTimestamp(message.readyAt()),
            toDatabaseTimestamp(message.dispatchAt()),
            writeJson(message),
            message.sourceEventId(),
            serviceBusMessageId,
            commandId
        ) == 1;
    }

    /** How long a pass keeps the command when the booking journal is off. */
    public static final int DEFAULT_LEASE_MINUTES = 10;

    @Transactional
    public Optional<CommandRecord> claim(UUID commandId, int maximumAttempts) {
        return claim(commandId, maximumAttempts, DEFAULT_LEASE_MINUTES);
    }

    /**
     * leaseMinutes: how long a pass that stopped answering keeps the command. The claim's processing_started_at is the
     * pass's lease token (CommandRecord.processingStartedAt): a write that carries it changes nothing once another pass
     * holds the command.
     */
    @Transactional
    public Optional<CommandRecord> claim(UUID commandId, int maximumAttempts, int leaseMinutes) {
        List<CommandRecord> rows = jdbc.query("""
            UPDATE delivery_schema.delivery_command
            SET status = 'PROCESSING',
                attempt_count = attempt_count
                    + CASE WHEN status = 'WAITING_FOR_PROVIDER' THEN 0 ELSE 1 END,
                processing_started_at = now(),
                updated_at = now()
            WHERE id = ?
              AND (
                    (status IN ('SCHEDULED', 'FAILED') AND attempt_count < ?)
                    OR (
                        status = 'WAITING_FOR_PROVIDER'
                        AND next_provider_retry_at IS NOT NULL
                        AND next_provider_retry_at <= now()
                    )
                    OR (
                        status = 'PROCESSING'
                        AND attempt_count < ?
                        AND processing_started_at < now() - make_interval(mins => ?)
                    )
                  )
            RETURNING id, chef_sub_order_id, order_id, status, attempt_count, payload,
                      scheduled_sequence_number, service_bus_message_id,
                      reconciliation_provider_id, reconciliation_client_reference,
                      reconciliation_started_at, reconciliation_attempt_count,
                      provider_wait_attempt_count, provider_wait_started_at, next_provider_retry_at, processing_started_at
            """, this::mapRow, commandId, maximumAttempts, maximumAttempts, leaseMinutes);
        return rows.stream().findFirst();
    }

    /**
     * Inside the completing transaction: locks the command and says whether this pass still holds it. A takeover claim
     * waits on the lock and then finds the command done; one that got there first has changed the token.
     */
    public boolean lockLease(UUID commandId, Instant leaseToken) {
        return !jdbc.queryForList("SELECT 1 FROM delivery_schema.delivery_command WHERE id = ? AND status = 'PROCESSING' "
            + "AND processing_started_at = ? FOR UPDATE", commandId, toDatabaseTimestamp(leaseToken)).isEmpty();
    }

    /** With a lease token, only the pass whose claim set it may write; without one the statement runs as it always did. */
    private int updateHeld(String sql, Instant leaseToken, Object... arguments) {
        if (leaseToken == null) {
            return jdbc.update(sql, arguments);
        }
        Object[] fenced = java.util.Arrays.copyOf(arguments, arguments.length + 1);
        fenced[arguments.length] = toDatabaseTimestamp(leaseToken);
        return jdbc.update(sql + " AND status = 'PROCESSING' AND processing_started_at = ?", fenced);
    }

    /**
     * Locks, inside the caller's transaction, a command that no pass or lookup holds (the statuses ops may take over,
     * FleetOpsService.takeOverCommand, less DEAD_LETTER). A claim waits for the lock and then sees what the caller wrote.
     */
    public boolean lockIdle(UUID commandId) {
        return !jdbc.queryForList("SELECT 1 FROM delivery_schema.delivery_command WHERE id = ? "
            + "AND status IN ('SCHEDULED', 'WAITING_FOR_PROVIDER', 'FAILED') FOR UPDATE", Integer.class, commandId).isEmpty();
    }

    public Instant startBorzoWindow(UUID commandId) {
        OffsetDateTime startedAt = jdbc.queryForObject("""
            UPDATE delivery_schema.delivery_command
            SET borzo_window_started_at = COALESCE(borzo_window_started_at, now()),
                updated_at = now()
            WHERE id = ? AND status = 'PROCESSING'
            RETURNING borzo_window_started_at
            """, OffsetDateTime.class, commandId);
        if (startedAt == null) {
            throw new IllegalStateException("Borzo selection window has no start time");
        }
        return startedAt.toInstant();
    }

    public Optional<Instant> borzoWindowStartedAt(UUID commandId) {
        return jdbc.query("""
            SELECT borzo_window_started_at
            FROM delivery_schema.delivery_command
            WHERE id = ? AND borzo_window_started_at IS NOT NULL
            """, (rs, row) -> rs.getObject("borzo_window_started_at",
                OffsetDateTime.class).toInstant(), commandId).stream().findFirst();
    }

    public boolean markProviderWait(UUID commandId,
                                    Instant nextRetryAt,
                                    String safeError) {
        return markProviderWait(commandId, nextRetryAt, safeError, true);
    }

    /** countAttempt false: a wait that is no courier's (Craves riders deciding), so the courier back-off later is unchanged. */
    public boolean markProviderWait(UUID commandId,
                                    Instant nextRetryAt,
                                    String safeError,
                                    boolean countAttempt) {
        return markProviderWait(commandId, nextRetryAt, safeError, countAttempt, null);
    }

    public boolean markProviderWait(UUID commandId,
                                    Instant nextRetryAt,
                                    String safeError,
                                    boolean countAttempt,
                                    Instant leaseToken) {
        return updateHeld("""
            UPDATE delivery_schema.delivery_command
            SET status = 'WAITING_FOR_PROVIDER',
                processing_started_at = NULL,
                provider_wait_attempt_count = provider_wait_attempt_count + CASE WHEN ? THEN 1 ELSE 0 END,
                provider_wait_started_at = COALESCE(provider_wait_started_at, now()),
                next_provider_retry_at = ?,
                last_error = ?,
                updated_at = now()
            WHERE id = ? AND status = 'PROCESSING'
            """,
            leaseToken,
            countAttempt,
            toDatabaseTimestamp(nextRetryAt),
            truncate(safeError, 2000),
            commandId
        ) == 1;
    }

    public boolean markReconciliationPending(UUID commandId,
                                             String providerId,
                                             String clientReference,
                                             Instant attemptedAt,
                                             String safeError) {
        return markReconciliationPending(commandId, providerId, clientReference, attemptedAt, safeError, Duration.ZERO);
    }

    /** firstLookAfter: a courier's list may lag a new booking, so "not found" is trusted only from a look made this much later. */
    public boolean markReconciliationPending(UUID commandId,
                                             String providerId,
                                             String clientReference,
                                             Instant attemptedAt,
                                             String safeError,
                                             Duration firstLookAfter) {
        return markReconciliationPending(commandId, providerId, clientReference, attemptedAt, safeError, firstLookAfter, null);
    }

    public boolean markReconciliationPending(UUID commandId,
                                             String providerId,
                                             String clientReference,
                                             Instant attemptedAt,
                                             String safeError,
                                             Duration firstLookAfter,
                                             Instant leaseToken) {
        return updateHeld("""
            UPDATE delivery_schema.delivery_command
            SET status = 'RECONCILIATION_PENDING',
                processing_started_at = NULL,
                reconciliation_provider_id = ?,
                reconciliation_client_reference = ?,
                reconciliation_started_at = ?,
                reconciliation_attempt_count = 0,
                reconciliation_processing_started_at = NULL,
                next_reconciliation_at = now() + make_interval(secs => ?),
                next_provider_retry_at = NULL,
                last_error = ?,
                updated_at = now()
            WHERE id = ? AND status = 'PROCESSING'
            """,
            leaseToken,
            providerId,
            clientReference,
            toDatabaseTimestamp(attemptedAt),
            firstLookAfter.toSeconds(),
            truncate(safeError, 2000),
            commandId
        ) == 1;
    }

    /**
     * The booking this command waited on is resolved without a job (refused, not found, or given up as an orphan suspect):
     * the command is due at once for the next courier. WAITING_FOR_PROVIDER costs none of its delivery attempts when claimed,
     * and DELIVERY_COMMAND_STALLED watches it. The caller sends the message that runs it.
     */
    public boolean makeDueFromReconciliation(UUID commandId, String resolvedClientReference) {
        return jdbc.update("""
            UPDATE delivery_schema.delivery_command
            SET status = 'WAITING_FOR_PROVIDER',
                next_provider_retry_at = now(),
                provider_wait_started_at = COALESCE(provider_wait_started_at, now()),
                reconciliation_processing_started_at = NULL,
                next_reconciliation_at = NULL,
                updated_at = now()
            WHERE id = ? AND status = 'RECONCILIATION_PENDING' AND reconciliation_client_reference = ?
            """, commandId, resolvedClientReference) == 1;
    }

    /**
     * Look at the command again at nextAt without counting this claim as a look: nothing was asked of the courier. Only
     * for the claim that counted claimedLook, so a worker whose lease lapsed cannot undo another's claim.
     */
    public void deferReconciliation(UUID commandId, Instant nextAt, int claimedLook) {
        jdbc.update("""
            UPDATE delivery_schema.delivery_command
            SET reconciliation_processing_started_at = NULL,
                next_reconciliation_at = ?,
                reconciliation_attempt_count = GREATEST(reconciliation_attempt_count - 1, 0),
                updated_at = now()
            WHERE id = ? AND status = 'RECONCILIATION_PENDING' AND reconciliation_attempt_count = ?
            """, toDatabaseTimestamp(nextAt), commandId, claimedLook);
    }

    @Transactional
    public List<CommandRecord> claimReconciliationBatch(int limit,
                                                        int maximumAttempts,
                                                        int staleMinutes) {
        return jdbc.query("""
            WITH selected AS (
                SELECT id
                FROM delivery_schema.delivery_command
                WHERE status = 'RECONCILIATION_PENDING'
                  AND reconciliation_attempt_count < ?
                  AND next_reconciliation_at <= now()
                  AND (
                        reconciliation_processing_started_at IS NULL
                        OR reconciliation_processing_started_at
                           < now() - make_interval(mins => ?)
                      )
                ORDER BY next_reconciliation_at, created_at
                FOR UPDATE SKIP LOCKED
                LIMIT ?
            )
            UPDATE delivery_schema.delivery_command AS command
            SET reconciliation_attempt_count = reconciliation_attempt_count + 1,
                reconciliation_processing_started_at = now(),
                updated_at = now()
            FROM selected
            WHERE command.id = selected.id
            RETURNING command.id, command.chef_sub_order_id, command.order_id,
                      command.status, command.attempt_count, command.payload,
                      command.scheduled_sequence_number, command.service_bus_message_id,
                      command.reconciliation_provider_id,
                      command.reconciliation_client_reference,
                      command.reconciliation_started_at,
                      command.reconciliation_attempt_count,
                      command.provider_wait_attempt_count,
                      command.provider_wait_started_at,
                      command.next_provider_retry_at,
                      command.processing_started_at
            """, this::mapRow, maximumAttempts, staleMinutes, limit);
    }

    public void scheduleReconciliationRetry(UUID commandId,
                                            int reconciliationAttemptCount,
                                            int maximumAttempts,
                                            Instant nextAttemptAt,
                                            String safeError) {
        jdbc.update("""
            UPDATE delivery_schema.delivery_command
            SET status = CASE
                    WHEN ? >= ? THEN 'DEAD_LETTER'
                    ELSE 'RECONCILIATION_PENDING'
                END,
                reconciliation_processing_started_at = NULL,
                next_reconciliation_at = ?,
                last_error = ?,
                updated_at = now()
            WHERE id = ? AND status = 'RECONCILIATION_PENDING'
            """,
            reconciliationAttemptCount,
            maximumAttempts,
            toDatabaseTimestamp(nextAttemptAt),
            truncate(safeError, 2000),
            commandId
        );
    }

    public void markCompleted(UUID commandId) {
        jdbc.update("""
            UPDATE delivery_schema.delivery_command
            SET status = 'COMPLETED',
                processing_started_at = NULL,
                reconciliation_processing_started_at = NULL,
                next_reconciliation_at = NULL,
                next_provider_retry_at = NULL,
                last_error = NULL,
                updated_at = now()
            WHERE id = ?
            """, commandId);
    }

    public void markFailed(UUID commandId, String safeError) {
        markFailed(commandId, safeError, null);
    }

    public void markFailed(UUID commandId, String safeError, Instant leaseToken) {
        updateHeld("""
            UPDATE delivery_schema.delivery_command
            SET status = 'FAILED',
                processing_started_at = NULL,
                next_provider_retry_at = NULL,
                last_error = ?,
                updated_at = now()
            WHERE id = ? AND status = 'PROCESSING'
            """, leaseToken, truncate(safeError, 2000), commandId);
    }

    public void markDeadLetter(UUID commandId, String safeError) {
        markDeadLetter(commandId, safeError, null);
    }

    public void markDeadLetter(UUID commandId, String safeError, Instant leaseToken) {
        updateHeld("""
            UPDATE delivery_schema.delivery_command
            SET status = 'DEAD_LETTER',
                processing_started_at = NULL,
                reconciliation_processing_started_at = NULL,
                next_provider_retry_at = NULL,
                last_error = ?,
                updated_at = now()
            WHERE id = ?
            """, leaseToken, truncate(safeError, 2000), commandId);
    }

    static OffsetDateTime toDatabaseTimestamp(Instant value) {
        return value == null ? null : value.atOffset(ZoneOffset.UTC);
    }

    private Optional<CommandRecord> queryOne(String sql, Object argument) {
        List<CommandRecord> rows = jdbc.query(sql, this::mapRow, argument);
        return rows.stream().findFirst();
    }

    private CommandRecord mapRow(ResultSet rs, int rowNumber) throws SQLException {
        String payload = rs.getString("payload");
        try {
            return new CommandRecord(
                rs.getObject("id", UUID.class),
                rs.getObject("chef_sub_order_id", UUID.class),
                rs.getObject("order_id", UUID.class),
                rs.getString("status"),
                rs.getInt("attempt_count"),
                objectMapper.readValue(payload, DeliveryCommandMessage.class),
                rs.getObject("scheduled_sequence_number", Long.class),
                rs.getString("service_bus_message_id"),
                rs.getString("reconciliation_provider_id"),
                rs.getString("reconciliation_client_reference"),
                instantOrNull(rs, "reconciliation_started_at"),
                rs.getInt("reconciliation_attempt_count"),
                rs.getInt("provider_wait_attempt_count"),
                instantOrNull(rs, "provider_wait_started_at"),
                instantOrNull(rs, "next_provider_retry_at"),
                instantOrNull(rs, "processing_started_at")
            );
        } catch (JsonProcessingException ex) {
            throw new IllegalStateException("Stored delivery command payload is invalid", ex);
        }
    }

    private static Instant instantOrNull(ResultSet rs, String column) throws SQLException {
        OffsetDateTime value = rs.getObject(column, OffsetDateTime.class);
        return value == null ? null : value.toInstant();
    }

    private String writeJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (JsonProcessingException ex) {
            throw new IllegalArgumentException("Delivery command payload could not be serialized", ex);
        }
    }

    private static String truncate(String value, int maximumLength) {
        if (value == null) {
            return null;
        }
        return value.length() <= maximumLength ? value : value.substring(0, maximumLength);
    }

    public record CommandRecord(
        UUID id,
        UUID chefSubOrderId,
        UUID orderId,
        String status,
        int attemptCount,
        DeliveryCommandMessage message,
        Long scheduledSequenceNumber,
        String serviceBusMessageId,
        String reconciliationProviderId,
        String reconciliationClientReference,
        Instant reconciliationStartedAt,
        int reconciliationAttemptCount,
        int providerWaitAttemptCount,
        Instant providerWaitStartedAt,
        Instant nextProviderRetryAt,
        /** The lease token of the claim that returned this record; null on a command no pass holds. */
        Instant processingStartedAt
    ) {
        public CommandRecord(UUID id, UUID chefSubOrderId, UUID orderId, String status, int attemptCount, DeliveryCommandMessage message,
                             Long scheduledSequenceNumber, String serviceBusMessageId, String reconciliationProviderId,
                             String reconciliationClientReference, Instant reconciliationStartedAt, int reconciliationAttemptCount,
                             int providerWaitAttemptCount, Instant providerWaitStartedAt, Instant nextProviderRetryAt) {
            this(id, chefSubOrderId, orderId, status, attemptCount, message, scheduledSequenceNumber, serviceBusMessageId,
                reconciliationProviderId, reconciliationClientReference, reconciliationStartedAt, reconciliationAttemptCount,
                providerWaitAttemptCount, providerWaitStartedAt, nextProviderRetryAt, null);
        }
    }
}
