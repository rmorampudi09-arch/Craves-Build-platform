package in.craves.order.config;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class ChefAcceptanceWindowPropertiesTest {
    @Test
    void usesApprovedThirtyMinuteWindowAndReminderSchedule() {
        ChefAcceptanceWindowProperties properties = new ChefAcceptanceWindowProperties();

        assertThat(properties.validatedTimeoutMinutes()).isEqualTo(30);
        assertThat(properties.validatedFirstReminderMinutes()).isEqualTo(10);
        assertThat(properties.validatedSecondReminderMinutes()).isEqualTo(20);
        assertThat(properties.isWorkerEnabled()).isFalse();
        assertThat(properties.validatedWorkerBatchSize()).isEqualTo(20);
    }

    @Test
    void boundsInvalidWorkerBatchAndRepairsInvalidReminderValues() {
        ChefAcceptanceWindowProperties properties = new ChefAcceptanceWindowProperties();
        properties.setTimeoutMinutes(30);
        properties.setFirstReminderMinutes(0);
        properties.setSecondReminderMinutes(60);
        properties.setWorkerBatchSize(1000);

        assertThat(properties.validatedFirstReminderMinutes()).isBetween(1, 29);
        assertThat(properties.validatedSecondReminderMinutes())
            .isGreaterThan(properties.validatedFirstReminderMinutes())
            .isLessThan(30);
        assertThat(properties.validatedWorkerBatchSize()).isEqualTo(100);
    }

    @Test
    void defaultsKeepTodaysTiming() {
        ChefAcceptanceWindowProperties p = new ChefAcceptanceWindowProperties();
        assertThat(p.newTiming()).isFalse();
        assertThat(p.deadlineSeconds()).isEqualTo(1800);
        assertThat(p.lastChanceAfterSeconds()).isNull();
    }

    @Test
    void fiveMinutesPlusThirtySeconds() {
        ChefAcceptanceWindowProperties p = new ChefAcceptanceWindowProperties();
        p.setWindowSeconds(300);
        p.setLastChanceSeconds(30);
        assertThat(p.newTiming()).isTrue();
        assertThat(p.deadlineSeconds()).isEqualTo(330);
        assertThat(p.lastChanceAfterSeconds()).isEqualTo(300L);
    }

    @Test
    void outOfRangeValuesAreClamped() {
        ChefAcceptanceWindowProperties p = new ChefAcceptanceWindowProperties();
        p.setWindowSeconds(5);
        assertThat(p.validatedWindowSeconds()).isEqualTo(60);
        p.setWindowSeconds(99999);
        assertThat(p.validatedWindowSeconds()).isEqualTo(3600);
        p.setWindowSeconds(-1);
        assertThat(p.newTiming()).isFalse();
        p.setLastChanceSeconds(-3);
        assertThat(p.validatedLastChanceSeconds()).isEqualTo(0);
        p.setLastChanceSeconds(9999);
        assertThat(p.validatedLastChanceSeconds()).isEqualTo(300);
        p.setLastChanceSeconds(3);
        assertThat(p.validatedLastChanceSeconds()).isEqualTo(10);
    }

    @Test
    void zeroLastChanceMeansNoLastChancePhase() {
        ChefAcceptanceWindowProperties p = new ChefAcceptanceWindowProperties();
        p.setWindowSeconds(300);
        p.setLastChanceSeconds(0);
        assertThat(p.deadlineSeconds()).isEqualTo(300);
        assertThat(p.lastChanceAfterSeconds()).isNull();
    }

    @Test
    void timeoutMinutesStillRulesWhenWindowIsZero() {
        ChefAcceptanceWindowProperties p = new ChefAcceptanceWindowProperties();
        p.setTimeoutMinutes(45);
        p.setWindowSeconds(0);
        assertThat(p.deadlineSeconds()).isEqualTo(2700);
    }
}
