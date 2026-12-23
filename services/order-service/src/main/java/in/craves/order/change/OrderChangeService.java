package in.craves.order.change;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import in.craves.order.change.OrderChangeDtos.ChangeKind;
import in.craves.order.change.OrderChangeDtos.ChangedLine;
import in.craves.order.change.OrderChangeDtos.OrderChangeRequest;
import in.craves.order.change.OrderChangeDtos.OrderChangeResult;
import in.craves.order.change.OrderChangeDtos.OrderChangeView;
import in.craves.order.change.OrderChangeDtos.OrderChangesResponse;
import in.craves.order.event.RefundRequestedEventFactory;
import in.craves.order.event.RefundRequestedEventSource;
import in.craves.order.event.SerializedDomainEvent;
import in.craves.order.exception.OrderApiException;
import in.craves.order.outbox.OrderDomainOutboxRepository;
import in.craves.order.refund.RefundStatusCustomerNotificationService;
import in.craves.order.refund.RefundStatusEventValidator.RefundStatusValidationException;
import in.craves.order.refund.RefundStatusModels.EventEnvelope;
import in.craves.order.refund.RefundStatusModels.RefundStatusChangedData;
import in.craves.order.refund.RefundStatusTransitionPolicy;
import in.craves.order.security.CravesPrincipal;
import in.craves.order.service.ChefAcceptanceResolutionService;
import in.craves.order.service.OrderService;
import in.craves.order.web.ApiDtos.OrderResponse;
import in.craves.order.web.ApiDtos.OrderStatus;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * What changes on an order after it was paid: a change the customer and the chef agreed to, or a dispute decided with money
 * (both decided in advanced-features-service). The order goes on; only the part taken off is refunded, through the same
 * REFUND_REQUESTED event as a whole refund. The parts and a later whole refund never add up to more than the order's total.
 */
@Service
public class OrderChangeService {
    /** The order goes on, or went on to the end. Anything else ended before the food left and is refunded in full. */
    private static final Set<String> GOES_ON = Set.of("PAID", "CHEF_ACCEPTANCE_PENDING", "CHEF_ACCEPTED", "PREPARING",
        "READY_FOR_PICKUP", "OUT_FOR_DELIVERY", "DELIVERED");
    private static final String APPLIED = "APPLIED";
    private static final TypeReference<List<ChangedLine>> LINES = new TypeReference<>() {
    };

    private final JdbcTemplate db;
    private final ObjectMapper json;
    private final OrderService orders;
    private final ChefAcceptanceResolutionService resolution;
    private final RefundRequestedEventFactory events;
    private final OrderDomainOutboxRepository outbox;
    private final RefundStatusTransitionPolicy transitions;
    private final RefundStatusCustomerNotificationService refundNotices;

    public OrderChangeService(
        JdbcTemplate db,
        ObjectMapper json,
        OrderService orders,
        ChefAcceptanceResolutionService resolution,
        RefundRequestedEventFactory events,
        OrderDomainOutboxRepository outbox,
        RefundStatusTransitionPolicy transitions,
        RefundStatusCustomerNotificationService refundNotices
    ) {
        this.db = db;
        this.json = json;
        this.orders = orders;
        this.resolution = resolution;
        this.events = events;
        this.outbox = outbox;
        this.transitions = transitions;
        this.refundNotices = refundNotices;
    }

    /** Called by advanced-features-service once a change is agreed or a dispute is decided. */
    @Transactional
    public OrderChangeResult apply(UUID orderId, OrderChangeRequest request) {
        LockedOrder order = lock(orderId);
        var before = db.query("SELECT order_id, refund_amount FROM order_schema.order_change WHERE id = ?",
            (rs, i) -> new Applied(rs.getObject("order_id", UUID.class), rs.getBigDecimal("refund_amount")), request.id());
        if (!before.isEmpty()) {
            if (!before.getFirst().orderId().equals(orderId)) {
                throw OrderApiException.conflict("ORDER_CHANGE_CONFLICT", "This change belongs to another order");
            }
            return new OrderChangeResult(APPLIED, before.getFirst().refundAmount());
        }
        if (!GOES_ON.contains(order.status())) return new OrderChangeResult("NOT_NEEDED", BigDecimal.ZERO.setScale(2));

        BigDecimal refund = refund(order, request);
        UUID eventId = null;
        if (refund.signum() > 0) {
            Instant now = Instant.now();
            SerializedDomainEvent event = events.create(new RefundRequestedEventSource(order.checkoutId(), orderId, order.customerId(),
                refund, order.currency(), request.kind().name(), now), null, "order-change:" + request.id());
            if (!outbox.insert(orderId, event, event.eventKey() + ":" + request.id())) {
                throw new IllegalStateException("The refund of this change was already requested");
            }
            eventId = event.eventId();
        }
        db.update("INSERT INTO order_schema.order_change (id, order_id, kind, lines, refund_amount, refund_status, request_event_id) "
                + "VALUES (?, ?, ?, CAST(? AS jsonb), ?, ?, ?)",
            request.id(), orderId, request.kind().name(), write(request.lines()), refund, eventId == null ? null : "REQUESTED", eventId);
        return new OrderChangeResult(APPLIED, refund);
    }

    private BigDecimal refund(LockedOrder order, OrderChangeRequest request) {
        BigDecimal amount = BigDecimal.valueOf(request.amountPaise(), 2);
        if (amount.signum() == 0) return amount;
        boolean changed = request.kind() == ChangeKind.ORDER_CHANGED;
        // A meal plan paid for this meal, so an agreed change has no money of its own.
        if (order.checkoutId() == null && changed) return BigDecimal.ZERO.setScale(2);
        // Referral money goes back only with the whole order (integration-service splits it per tender).
        if (order.checkoutId() == null || order.referralFunded()) {
            throw OrderApiException.conflict("REFUND_NEEDS_STAFF", "This order was not paid by card or UPI alone; staff refund it");
        }
        boolean delivered = OrderStatus.DELIVERED.name().equals(order.status());
        if (!changed && !delivered) throw OrderApiException.conflict("ORDER_NOT_DELIVERED", "Only a delivered order is refunded in part");
        if (changed) amount = amount.add(order.foodGst().multiply(amount).divide(order.food(), 2, RoundingMode.HALF_UP));
        // Before delivery the order can still end in a full refund, which needs something left to refund.
        int left = amount.compareTo(order.left());
        if (delivered ? left > 0 : left >= 0) {
            throw OrderApiException.conflict("REFUND_ABOVE_REMAINING", "This is more than what is left of the order's total");
        }
        return amount;
    }

    /** A REFUND_STATUS_CHANGED about one of these refunds; false when it is older than what is already known. */
    public boolean refundStatusChanged(EventEnvelope<RefundStatusChangedData> event) {
        RefundStatusChangedData data = event.data();
        Known known = db.query(
            "SELECT c.id, c.refund_amount, c.refund_status, c.refund_id, c.refund_status_updated_at, o.id AS order_id, o.checkout_id, "
                + "o.customer_identity_id FROM order_schema.order_change c JOIN order_schema.customer_order o ON o.id = c.order_id "
                + "WHERE c.request_event_id = ? FOR UPDATE OF c",
            (rs, i) -> new Known(rs.getObject("id", UUID.class), rs.getBigDecimal("refund_amount"), rs.getString("refund_status"),
                rs.getObject("refund_id", UUID.class), instant(rs, "refund_status_updated_at"), rs.getObject("order_id", UUID.class),
                rs.getObject("checkout_id", UUID.class), rs.getObject("customer_identity_id", UUID.class)),
            event.causationId()
        ).stream().findFirst().orElseThrow(() -> new RefundStatusValidationException("No order change asked for this refund"));
        if (!known.orderId().equals(data.chefSubOrderId()) || !known.checkoutId().equals(data.checkoutId())
            || !known.customerId().equals(data.customerIdentityId()) || known.refundAmount().compareTo(data.refundAmount()) != 0
            || (known.refundId() != null && !known.refundId().equals(data.refundId()))) {
            throw new RefundStatusValidationException("Refund does not match the order change that asked for it");
        }
        if (transitions.decide(known.status(), known.statusUpdatedAt(), data.status(), data.updatedAt()) == RefundStatusTransitionPolicy.Decision.STALE) {
            return false;
        }
        db.update("UPDATE order_schema.order_change SET refund_status = ?, refund_id = ?, refund_reference = ?, refund_status_updated_at = ? WHERE id = ?",
            data.status(), data.refundId(), data.refundReference(), Timestamp.from(data.updatedAt()), known.id());
        if (!data.status().equals(known.status())) {
            refundNotices.record(event.eventId(), known.checkoutId(), known.customerId(), data);
        }
        return true;
    }

    @Transactional(readOnly = true)
    public OrderChangesResponse forCustomer(CravesPrincipal principal, UUID orderId) {
        OrderResponse order = orders.getOrderForCustomer(principal, orderId);
        Instant until = order.status() == OrderStatus.CHEF_ACCEPTANCE_PENDING && order.checkoutId() != null ? resolution.cancelUntil(orderId) : null;
        boolean canCancel = order.status() == OrderStatus.CHEF_ACCEPTANCE_PENDING && order.checkoutId() != null
            && (until == null || Instant.now().isBefore(until));
        // A coupon or a company paid part of the order, so less than this amount reaches the customer: the amount is not promised.
        boolean discounted = Boolean.TRUE.equals(db.queryForObject(
            "SELECT EXISTS (SELECT 1 FROM order_schema.promotion_checkout_benefit WHERE checkout_id = ?) "
                + "OR EXISTS (SELECT 1 FROM order_schema.company_share_checkout_benefit WHERE checkout_id = ?)",
            Boolean.class, order.checkoutId(), order.checkoutId()));
        List<Row> rows = changes(orderId);
        List<OrderChangeView> changes = rows.stream().map(row -> new OrderChangeView(row.id(), row.kind(), row.lines(),
            row.refund().signum() == 0 || discounted ? null : row.refund(), row.refundStatus(), row.at())).toList();
        BigDecimal total = rows.stream().map(Row::refund).reduce(BigDecimal.ZERO.setScale(2), BigDecimal::add);
        return new OrderChangesResponse(canCancel, canCancel ? until : null, total, changes);
    }

    @Transactional(readOnly = true)
    public List<OrderChangeView> forChef(CravesPrincipal principal, UUID orderId) {
        orders.getOrderForChef(principal, orderId);
        return changes(orderId).stream().filter(row -> row.kind() == ChangeKind.ORDER_CHANGED)
            .map(row -> new OrderChangeView(row.id(), row.kind(), row.lines(), null, null, row.at())).toList();
    }

    private List<Row> changes(UUID orderId) {
        return db.query("SELECT id, kind, lines::text AS lines, refund_amount, refund_status, created_at FROM order_schema.order_change "
                + "WHERE order_id = ? ORDER BY created_at, id",
            (rs, i) -> new Row(rs.getObject("id", UUID.class), ChangeKind.valueOf(rs.getString("kind")), read(rs.getString("lines")),
                rs.getBigDecimal("refund_amount"), rs.getString("refund_status"), instant(rs, "created_at")), orderId);
    }

    /** foodGst and food: from the frozen finance snapshot; an order without one shares its tax over everything it was charged on. */
    private LockedOrder lock(UUID orderId) {
        return db.query(
            """
                SELECT o.checkout_id, o.customer_identity_id, o.status, o.currency, o.food_subtotal,
                       COALESCE((s.payload ->> 'foodGst')::numeric,
                                o.tax_amount * o.food_subtotal / NULLIF(o.food_subtotal + o.platform_fee + o.delivery_fee, 0), 0) AS food_gst,
                       o.grand_total - (SELECT COALESCE(SUM(c.refund_amount), 0) FROM order_schema.order_change c WHERE c.order_id = o.id) AS left_over,
                       EXISTS (SELECT 1 FROM order_schema.referral_checkout_benefit r WHERE r.checkout_id = o.checkout_id
                               AND r.state NOT IN ('RELEASED')) AS referral_funded
                  FROM order_schema.customer_order o
                  LEFT JOIN order_schema.order_financial_snapshot s ON s.chef_order_id = o.id
                 WHERE o.id = ?
                   FOR UPDATE OF o
                """,
            (rs, i) -> new LockedOrder(rs.getObject("checkout_id", UUID.class), rs.getObject("customer_identity_id", UUID.class),
                rs.getString("status"), rs.getString("currency"), rs.getBigDecimal("food_subtotal"), rs.getBigDecimal("food_gst"),
                rs.getBigDecimal("left_over"), rs.getBoolean("referral_funded")),
            orderId
        ).stream().findFirst().orElseThrow(() -> OrderApiException.notFound("ORDER_NOT_FOUND", "The requested order was not found."));
    }

    private String write(List<ChangedLine> lines) {
        try {
            return json.writeValueAsString(lines);
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException(exception);
        }
    }

    private List<ChangedLine> read(String lines) {
        try {
            return json.readValue(lines, LINES);
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("Stored order change is unreadable", exception);
        }
    }

    private static Instant instant(ResultSet rs, String column) throws SQLException {
        Timestamp timestamp = rs.getTimestamp(column);
        return timestamp == null ? null : timestamp.toInstant();
    }

    private record Applied(UUID orderId, BigDecimal refundAmount) {
    }

    private record Row(UUID id, ChangeKind kind, List<ChangedLine> lines, BigDecimal refund, String refundStatus, Instant at) {
    }

    private record Known(UUID id, BigDecimal refundAmount, String status, UUID refundId, Instant statusUpdatedAt, UUID orderId,
                         UUID checkoutId, UUID customerId) {
    }

    private record LockedOrder(UUID checkoutId, UUID customerId, String status, String currency, BigDecimal food, BigDecimal foodGst,
                               BigDecimal left, boolean referralFunded) {
    }
}
