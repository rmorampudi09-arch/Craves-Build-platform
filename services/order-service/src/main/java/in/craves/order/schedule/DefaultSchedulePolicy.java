package in.craves.order.schedule;

import in.craves.order.schedule.ScheduleValidation.ValidatedPolicy;
import in.craves.order.schedule.ScheduledOrderModels.PaymentGate;
import in.craves.order.schedule.ScheduledOrderModels.SchedulePolicyRequest;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * M08: the scheduling policy of a kitchen without a row in scheduled_order_policy. Off by default; a staff row, also an inactive one,
 * always wins. A setting that staff could not save as a policy keeps it off instead of stopping the service.
 */
@Component
public class DefaultSchedulePolicy {
    private static final Logger LOGGER = LoggerFactory.getLogger(DefaultSchedulePolicy.class);
    /** null when kitchens without a row cannot be scheduled. */
    final ValidatedPolicy policy;

    public DefaultSchedulePolicy(
        @Value("${CRAVES_SCHEDULED_ORDER_DEFAULT_ENABLED:false}") boolean enabled,
        @Value("${CRAVES_SCHEDULED_ORDER_DEFAULT_MIN_LEAD_MINUTES:120}") String minLeadMinutes,
        @Value("${CRAVES_SCHEDULED_ORDER_DEFAULT_MAX_HORIZON_MINUTES:10080}") String maxHorizonMinutes,
        @Value("${CRAVES_SCHEDULED_ORDER_DEFAULT_PAYMENT_GATE:PAYMENT_BEFORE_CHEF_CONFIRMATION}") String paymentGate
    ) {
        this.policy = enabled ? read(minLeadMinutes, maxHorizonMinutes, paymentGate) : null;
    }

    private static ValidatedPolicy read(String minLeadMinutes, String maxHorizonMinutes, String paymentGate) {
        try {
            return ScheduleValidation.validatePolicy(new SchedulePolicyRequest(true, Integer.valueOf(minLeadMinutes.trim()),
                Integer.valueOf(maxHorizonMinutes.trim()), PaymentGate.valueOf(paymentGate.trim()), null), false);
        } catch (RuntimeException invalid) {
            LOGGER.error("CRAVES_SCHEDULED_ORDER_DEFAULT_* is not a valid policy; kitchens without their own policy cannot be scheduled: {}",
                invalid.getMessage());
            return null;
        }
    }
}
