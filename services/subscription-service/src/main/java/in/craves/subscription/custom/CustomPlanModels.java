package in.craves.subscription.custom;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

public final class CustomPlanModels {
    private CustomPlanModels() {}

    public enum RequestStatus { WAITING, READY_TO_PAY, STARTED, REJECTED, CANCELLED, EXPIRED }

    public enum MealStatus { WAITING_CHEF, ACCEPTED, SUGGESTED, SWAP_ASKED, REJECTED, REPLACED }

    public enum SlotState { FREE, YOURS, CURRENT, SWAPPABLE, TAKEN }

    public enum RejectOutcome { AWAIT_REPLACEMENT, REJECT_REQUEST }

    public enum OverdueAction { CHEF_TIMEOUT, CUSTOMER_TIMEOUT, SWAP_TIMEOUT, REPLACEMENT_TIMEOUT }

    public record MealRow(UUID id, UUID requestId, int isoDayOfWeek, String mealSlotCode, UUID chefIdentityId,
                          UUID kitchenId, String kitchenName, UUID menuItemId, String itemName, int quantity,
                          BigDecimal unitPrice, MealStatus status, Instant answerBy, boolean replacementUsed,
                          boolean suggestionUsed) {}

    public static int weeks(String billingPeriod) {
        return switch (billingPeriod) {
            case "WEEKLY" -> 1;
            case "FORTNIGHTLY" -> 2;
            case "MONTHLY" -> 4;
            default -> throw new IllegalArgumentException("Unknown billing period: " + billingPeriod);
        };
    }
}
