package in.craves.subscription.custom;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler;

class CustomPlanDeadlineWorkerTest {
    private final ApplicationContextRunner runner = new ApplicationContextRunner()
        .withBean(CustomPlanDeadlineService.class, () -> mock(CustomPlanDeadlineService.class))
        .withBean("taskScheduler", ThreadPoolTaskScheduler.class, ThreadPoolTaskScheduler::new)
        .withUserConfiguration(CustomPlanDeadlineWorker.class);

    @Test
    void sweepWorkerExistsOnlyWhenTheFeatureIsOn() {
        runner.withPropertyValues("craves.subscription.custom-plans.deadline-sweep-enabled=true")
            .run(context -> assertThat(context).doesNotHaveBean(CustomPlanDeadlineWorker.class));
        runner.withPropertyValues("craves.subscription.custom-plans.enabled=false",
                "craves.subscription.custom-plans.deadline-sweep-enabled=true")
            .run(context -> assertThat(context).doesNotHaveBean(CustomPlanDeadlineWorker.class));
        runner.withPropertyValues("craves.subscription.custom-plans.enabled=true")
            .run(context -> assertThat(context).hasSingleBean(CustomPlanDeadlineWorker.class));
        runner.withPropertyValues("craves.subscription.custom-plans.enabled=true",
                "craves.subscription.custom-plans.deadline-sweep-enabled=false")
            .run(context -> assertThat(context).doesNotHaveBean(CustomPlanDeadlineWorker.class));
    }
}
