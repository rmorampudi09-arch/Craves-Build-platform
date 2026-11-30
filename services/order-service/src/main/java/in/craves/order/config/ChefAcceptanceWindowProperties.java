package in.craves.order.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "craves.chef-acceptance")
public class ChefAcceptanceWindowProperties {
    private int timeoutMinutes = 30;
    private int firstReminderMinutes = 10;
    private int secondReminderMinutes = 20;
    private int windowSeconds = 0;
    private int lastChanceSeconds = 30;
    private boolean workerEnabled = false;
    private long workerFixedDelayMs = 30000;
    private int workerBatchSize = 20;

    public int getTimeoutMinutes() {
        return timeoutMinutes;
    }

    public void setTimeoutMinutes(int timeoutMinutes) {
        this.timeoutMinutes = timeoutMinutes;
    }

    public int getFirstReminderMinutes() {
        return firstReminderMinutes;
    }

    public void setFirstReminderMinutes(int firstReminderMinutes) {
        this.firstReminderMinutes = firstReminderMinutes;
    }

    public int getSecondReminderMinutes() {
        return secondReminderMinutes;
    }

    public void setSecondReminderMinutes(int secondReminderMinutes) {
        this.secondReminderMinutes = secondReminderMinutes;
    }

    public boolean isWorkerEnabled() {
        return workerEnabled;
    }

    public void setWorkerEnabled(boolean workerEnabled) {
        this.workerEnabled = workerEnabled;
    }

    public long getWorkerFixedDelayMs() {
        return workerFixedDelayMs;
    }

    public void setWorkerFixedDelayMs(long workerFixedDelayMs) {
        this.workerFixedDelayMs = workerFixedDelayMs;
    }

    public int getWorkerBatchSize() {
        return workerBatchSize;
    }

    public void setWorkerBatchSize(int workerBatchSize) {
        this.workerBatchSize = workerBatchSize;
    }

    public int getWindowSeconds() {
        return windowSeconds;
    }

    public void setWindowSeconds(int windowSeconds) {
        this.windowSeconds = windowSeconds;
    }

    public int getLastChanceSeconds() {
        return lastChanceSeconds;
    }

    public void setLastChanceSeconds(int lastChanceSeconds) {
        this.lastChanceSeconds = lastChanceSeconds;
    }

    public boolean newTiming() {
        return windowSeconds > 0;
    }

    public int validatedWindowSeconds() {
        return windowSeconds <= 0 ? 0 : Math.min(3600, Math.max(60, windowSeconds));
    }

    public int validatedLastChanceSeconds() {
        // 1 to 9 becomes 10: the worker cannot record the notice inside a shorter last chance.
        return lastChanceSeconds <= 0 ? 0 : Math.min(300, Math.max(10, lastChanceSeconds));
    }

    public long deadlineSeconds() {
        return newTiming()
            ? (long) validatedWindowSeconds() + validatedLastChanceSeconds()
            : validatedTimeoutMinutes() * 60L;
    }

    public Long lastChanceAfterSeconds() {
        return newTiming() && validatedLastChanceSeconds() > 0 ? (long) validatedWindowSeconds() : null;
    }

    public int validatedTimeoutMinutes() {
        return timeoutMinutes > 0 ? timeoutMinutes : 30;
    }

    public int validatedFirstReminderMinutes() {
        int timeout = validatedTimeoutMinutes();
        return firstReminderMinutes > 0 && firstReminderMinutes < timeout
            ? firstReminderMinutes
            : Math.min(10, Math.max(1, timeout - 1));
    }

    public int validatedSecondReminderMinutes() {
        int timeout = validatedTimeoutMinutes();
        int first = validatedFirstReminderMinutes();
        return secondReminderMinutes > first && secondReminderMinutes < timeout
            ? secondReminderMinutes
            : Math.min(Math.max(first + 1, 20), Math.max(first + 1, timeout - 1));
    }

    public int validatedWorkerBatchSize() {
        return workerBatchSize > 0 ? Math.min(workerBatchSize, 100) : 20;
    }
}
