package in.craves.subscription.custom;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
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

    public record RequestRow(UUID id, UUID customerIdentityId, String customerFirstName, String customerArea,
                             UUID deliveryAddressId, String billingPeriod, RequestStatus status, String closeReason,
                             String currency, Instant payBy, Instant createdAt) {}

    public record NewMeal(int isoDayOfWeek, String mealSlotCode, UUID chefIdentityId, UUID kitchenId,
                          String kitchenName, UUID menuItemId, String itemName, int quantity, BigDecimal unitPrice) {}

    public record SuggestionRow(UUID id, UUID mealId, UUID menuItemId, String itemName, BigDecimal unitPrice,
                                Integer isoDayOfWeek, String mealSlotCode, UUID swapWithMealId, String note,
                                String status) {}

    public record EligibleChef(UUID chefIdentityId, UUID kitchenId, String kitchenName, int distanceMeters,
                               boolean full, List<UUID> blockedMenuItemIds) {}

    public record KitchenRef(UUID kitchenId, String kitchenName, UUID chefIdentityId) {}

    public record CreatePlanMeal(Integer isoDayOfWeek, String mealSlotCode, UUID chefIdentityId, UUID menuItemId, Integer quantity) {}

    public record CreatePlanRequest(UUID deliveryAddressId, String billingPeriod, List<CreatePlanMeal> meals) {}

    public record SuggestionResponse(UUID id, String kind, UUID menuItemId, String itemName, BigDecimal unitPrice,
                                     Integer isoDayOfWeek, String mealSlotCode, UUID swapWithMealId, String note,
                                     String status) {}

    public record MealResponse(UUID id, int isoDayOfWeek, String mealSlotCode, UUID chefIdentityId, UUID kitchenId,
                               String kitchenName, UUID menuItemId, String itemName, int quantity, BigDecimal unitPrice,
                               String status, Instant answerBy, boolean replacementUsed, SuggestionResponse suggestion) {}

    public record PlanRequestResponse(UUID id, String status, String closeReason, String billingPeriod, int weeks,
                                      UUID deliveryAddressId, Instant payBy, BigDecimal weeklyPrice, BigDecimal totalPrice,
                                      String currency, Instant createdAt, List<MealResponse> meals) {}

    public record SuggestRequest(UUID menuItemId, Integer isoDayOfWeek, String mealSlotCode, String note) {}

    public record SuggestionAnswerRequest(String answer) {}

    public record ReplaceChefRequest(UUID chefIdentityId, UUID menuItemId, Integer quantity) {}

    public record WeekSlotResponse(int isoDayOfWeek, String mealSlotCode, String state) {}

    public record SwapQuestionResponse(UUID suggestionId, UUID mealId, int fromIsoDayOfWeek, String fromMealSlotCode,
                                       int toIsoDayOfWeek, String toMealSlotCode, Instant answerBy) {}

    public record ChefPlanRequestResponse(UUID requestId, String bucket, String status, String customerFirstName,
                                          String customerArea, String billingPeriod, int weeks, BigDecimal weeklyAmount,
                                          BigDecimal totalAmount, Instant answerBy, List<MealResponse> meals,
                                          List<SwapQuestionResponse> swapQuestions) {}

    public static int weeks(String billingPeriod) {
        return switch (billingPeriod) {
            case "WEEKLY" -> 1;
            case "FORTNIGHTLY" -> 2;
            case "MONTHLY" -> 4;
            default -> throw new IllegalArgumentException("Unknown billing period: " + billingPeriod);
        };
    }
}
