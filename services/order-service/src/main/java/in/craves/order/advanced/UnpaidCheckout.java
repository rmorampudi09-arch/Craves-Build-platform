package in.craves.order.advanced;

import in.craves.order.outbox.OrderCancelledEventWriter;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * Cancels a checkout nobody paid, in the caller's transaction, so that what it reserved (batch portions, a promotion) can be
 * given back without leaving a checkout that could still be paid for them. The checkout row is locked first: a payment that
 * lands at the same moment either wins (nothing is cancelled, and the caller must keep the reservation) or finds it cancelled.
 */
final class UnpaidCheckout {
    private UnpaidCheckout() { }

    /** True when this call cancelled the checkout; false when it was already paid, cancelled or otherwise past payment. */
    static boolean cancel(JdbcTemplate db, OrderCancelledEventWriter events, UUID checkout, String reason) {
        var status = db.queryForList("SELECT status FROM order_schema.checkout WHERE id = ? FOR UPDATE", String.class, checkout);
        if (status.isEmpty() || !(status.getFirst().equals("CREATED") || status.getFirst().equals("PAYMENT_PENDING"))) return false;
        db.update("INSERT INTO order_schema.order_status_history(id,order_id,old_status,new_status,reason) "
            + "SELECT gen_random_uuid(),id,status,'CANCELLED',? FROM order_schema.customer_order WHERE checkout_id=? AND status IN ('CREATED','PAYMENT_PENDING')",
            reason, checkout);
        db.queryForList("UPDATE order_schema.customer_order SET status='CANCELLED',updated_at=now() WHERE checkout_id=? AND status IN ('CREATED','PAYMENT_PENDING') RETURNING id",
                UUID.class, checkout)
            .forEach(order -> { if (events != null) events.write(order, "CUSTOMER_CANCELLED_BEFORE_PAYMENT"); });
        db.update("UPDATE order_schema.checkout SET status='CANCELLED',updated_at=now() WHERE id=?", checkout);
        return true;
    }
}
