package in.craves.order.schedule;

import in.craves.order.schedule.ScheduledOrderModels.ChefResponseAction;
import in.craves.order.schedule.ScheduledOrderModels.ChefScheduleResponseRequest;
import in.craves.order.schedule.ScheduledOrderModels.KitchenScheduleResponseView;
import in.craves.order.security.CravesPrincipal;
import in.craves.order.service.ChefAcceptanceResolutionService;
import in.craves.order.service.ChefAcceptanceService;
import in.craves.order.web.ApiDtos.ChefAcceptRequest;
import in.craves.order.web.ApiDtos.ChefRejectRequest;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * A scheduled order gets one answer from its chef, wherever the chef gives it. On the scheduled list the answer to a paid order also
 * accepts or refuses the order itself, so "no" refunds the customer and "yes" does not run out of time; on the order itself it also
 * answers the scheduled list ({@link #record}).
 */
@Service
public class ScheduledOrderAnswers {
    /** The scheduled list does not ask for a cooking time. Accepting keeps the food ready for the booked time when that is later. */
    private static final int PREP_MINUTES = 30;

    private final JdbcTemplate jdbc;
    private final ScheduledOrderService schedules;
    private final ChefAcceptanceService acceptance;
    private final ChefAcceptanceResolutionService refusal;

    public ScheduledOrderAnswers(
        JdbcTemplate jdbc,
        ScheduledOrderService schedules,
        ChefAcceptanceService acceptance,
        ChefAcceptanceResolutionService refusal
    ) {
        this.jdbc = jdbc;
        this.schedules = schedules;
        this.acceptance = acceptance;
        this.refusal = refusal;
    }

    @Transactional
    public KitchenScheduleResponseView respond(
        CravesPrincipal chef,
        UUID scheduleRequestId,
        UUID orderId,
        ChefScheduleResponseRequest request
    ) {
        var answer = ScheduleValidation.validateChefResponse(request);
        // The order is locked before the schedule, as accepting and refusing the order do.
        List<String> status = jdbc.queryForList(
            "SELECT status FROM order_schema.customer_order WHERE id = ? AND schedule_request_id = ? FOR UPDATE",
            String.class, orderId, scheduleRequestId);
        if (status.contains("CHEF_ACCEPTANCE_PENDING")) {
            String key = "schedule-answer:" + orderId;
            if (answer.action() == ChefResponseAction.ACCEPT) {
                acceptance.accept(chef, orderId, new ChefAcceptRequest(PREP_MINUTES, answer.responseNote()), null, key);
            } else {
                refusal.reject(chef, orderId, new ChefRejectRequest(answer.responseNote()), null, key);
            }
        }
        return schedules.respondAsChef(chef, scheduleRequestId, orderId, request);
    }

    /** Part of the caller's transaction, after the order itself was accepted, or refused, cancelled or timed out. No-op for other orders. */
    public static void record(JdbcTemplate jdbc, UUID orderId, boolean accepted) {
        String status = accepted ? "ACCEPTED" : "REJECTED";
        jdbc.update("""
            WITH answered AS (
                UPDATE order_schema.scheduled_order_kitchen_response
                   SET status = ?, responded_at = now(), version = version + 1
                 WHERE order_id = ? AND status = 'PENDING'
                   AND schedule_request_id = (SELECT schedule_request_id FROM order_schema.customer_order WHERE id = ?)
                RETURNING schedule_request_id)
            UPDATE order_schema.scheduled_order_request request
               SET status = CASE WHEN ? = 'REJECTED' THEN 'REJECTED'
                                 WHEN EXISTS (SELECT 1 FROM order_schema.scheduled_order_kitchen_response other
                                               WHERE other.schedule_request_id = request.id AND other.order_id <> ? AND other.status = 'PENDING')
                                 THEN request.status ELSE 'CONFIRMED' END,
                   version = version + 1, updated_at = now()
              FROM answered
             WHERE request.id = answered.schedule_request_id AND request.status = 'PENDING_CHEF_CONFIRMATION'
            """, status, orderId, orderId, status, orderId);
    }
}
