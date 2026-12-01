package in.craves.subscription.custom;

import java.time.Instant;
import org.springframework.boot.autoconfigure.condition.ConditionalOnExpression;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Settles overdue custom plan requests once a minute whenever the feature is on; the sweep switch is an emergency off. */
@Component
@EnableScheduling
@ConditionalOnExpression("${craves.subscription.custom-plans.enabled:false} "
    + "&& ${craves.subscription.custom-plans.deadline-sweep-enabled:true}")
public class CustomPlanDeadlineWorker {
    private final CustomPlanDeadlineService service;

    public CustomPlanDeadlineWorker(CustomPlanDeadlineService service) {
        this.service = service;
    }

    @Scheduled(
        scheduler = "taskScheduler",
        initialDelayString = "${craves.subscription.custom-plans.deadline-sweep-initial-delay-ms:60000}",
        fixedDelayString = "${craves.subscription.custom-plans.deadline-sweep-fixed-delay-ms:60000}"
    )
    public void run() {
        service.settleOverdue(Instant.now());
    }
}
