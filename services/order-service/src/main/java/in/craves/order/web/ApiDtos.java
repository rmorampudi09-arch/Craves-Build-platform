package in.craves.order.web;

import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonInclude;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;

public final class ApiDtos {
    private ApiDtos() {
    }

    public enum CheckoutStatus {
        PAYMENT_PENDING, PAID, CANCELLED
    }

    public enum OrderStatus {
        PAYMENT_PENDING, PAID, CHEF_ACCEPTANCE_PENDING, CHEF_ACCEPTED, PREPARING,
        READY_FOR_PICKUP, OUT_FOR_DELIVERY, DELIVERED, CHEF_REJECTED, CANCELLED,
        REFUND_PENDING, REFUNDED, REFUND_FAILED
    }

    public record AddCartItemRequest(@NotNull UUID menuItemId, @Min(1) @jakarta.validation.constraints.Max(100) int quantity) {
    }

    public record UpdateCartItemRequest(@Min(1) @jakarta.validation.constraints.Max(100) int quantity) {
    }

    public record CartSnapshotItem(@NotNull UUID id, @Min(1) @jakarta.validation.constraints.Max(100) int quantity,
        @NotNull Instant updatedAt) {}

    public record CartSnapshotRequest(@NotNull UUID cartId,
        @NotNull @jakarta.validation.constraints.Size(max = 200)
        List<@NotNull @jakarta.validation.Valid CartSnapshotItem> items) {}

    public record SwitchKitchenRequest(@NotNull @jakarta.validation.Valid CartSnapshotRequest expectedCart,
        @NotNull UUID menuItemId, @NotNull UUID expectedKitchenId,
        @Min(1) @jakarta.validation.constraints.Max(100) int quantity) {}

    public record ReorderCartRequest(@NotNull @jakarta.validation.Valid CartSnapshotRequest expectedCart,
        @NotNull UUID expectedKitchenId) {}

    public record CartItemResponse(
        UUID id,
        UUID menuItemId,
        UUID kitchenId,
        String itemName,
        String kitchenName,
        BigDecimal unitPrice,
        String currency,
        int quantity,
        BigDecimal lineTotal,
        Instant createdAt,
        Instant updatedAt
    ) {
    }

    public record CartResponse(UUID id, UUID customerIdentityId, String currency, List<CartItemResponse> items, CartTotalsResponse totals) {
    }

    public record CartTotalsResponse(BigDecimal foodSubtotal, String currency) {
    }

    public record ChargePolicyResponse(
        UUID id,
        String policyName,
        BigDecimal platformFeePercent,
        BigDecimal platformFeeFlat,
        BigDecimal taxPercent,
        BigDecimal deliveryFeeFlat,
        boolean active,
        Instant createdAt
    ) {
    }

    public record ChargePolicyRequest(
        String policyName,
        @DecimalMin("0.00") BigDecimal platformFeePercent,
        @DecimalMin("0.00") BigDecimal platformFeeFlat,
        @DecimalMin("0.00") BigDecimal taxPercent,
        @DecimalMin("0.00") BigDecimal deliveryFeeFlat
    ) {
    }

    public record CheckoutRequest(UUID deliveryAddressId, String note, com.fasterxml.jackson.databind.JsonNode referralBenefits,
                                  com.fasterxml.jackson.databind.JsonNode batchHolds, com.fasterxml.jackson.databind.JsonNode promotion,
                                  com.fasterxml.jackson.databind.JsonNode menuOptions, com.fasterxml.jackson.databind.JsonNode companyCharge,
                                  String chefNote) {
        public CheckoutRequest(UUID deliveryAddressId,String note,com.fasterxml.jackson.databind.JsonNode referralBenefits,com.fasterxml.jackson.databind.JsonNode batchHolds,com.fasterxml.jackson.databind.JsonNode promotion,com.fasterxml.jackson.databind.JsonNode menuOptions,com.fasterxml.jackson.databind.JsonNode companyCharge) { this(deliveryAddressId,note,referralBenefits,batchHolds,promotion,menuOptions,companyCharge,null); }
        public CheckoutRequest(UUID deliveryAddressId,String note,com.fasterxml.jackson.databind.JsonNode referralBenefits,com.fasterxml.jackson.databind.JsonNode batchHolds,com.fasterxml.jackson.databind.JsonNode promotion,com.fasterxml.jackson.databind.JsonNode menuOptions) { this(deliveryAddressId,note,referralBenefits,batchHolds,promotion,menuOptions,null); }
        public CheckoutRequest(UUID deliveryAddressId,String note,com.fasterxml.jackson.databind.JsonNode referralBenefits,com.fasterxml.jackson.databind.JsonNode batchHolds,com.fasterxml.jackson.databind.JsonNode promotion) { this(deliveryAddressId,note,referralBenefits,batchHolds,promotion,null); }
        public CheckoutRequest(UUID deliveryAddressId,String note,com.fasterxml.jackson.databind.JsonNode referralBenefits,com.fasterxml.jackson.databind.JsonNode batchHolds) { this(deliveryAddressId,note,referralBenefits,batchHolds,null); }
        public CheckoutRequest(UUID deliveryAddressId,String note,com.fasterxml.jackson.databind.JsonNode referralBenefits) { this(deliveryAddressId,note,referralBenefits,null); }
        public CheckoutRequest(UUID deliveryAddressId,String note) { this(deliveryAddressId,note,null); }
        public CheckoutRequest(String note) {
            this(null, note);
        }
    }

    public record CustomerAddressSnapshotResponse(
        UUID sourceAddressId,
        String recipientName,
        String contactPhoneNumber,
        String addressLine1,
        String addressLine2,
        String landmark,
        String areaName,
        String city,
        String state,
        String postalCode,
        BigDecimal latitude,
        BigDecimal longitude
    ) {
    }

    public record KitchenPickupSnapshotResponse(
        UUID kitchenId,
        String kitchenName,
        String contactPhoneNumber,
        String email,
        String addressLine1,
        String addressLine2,
        String landmark,
        String areaName,
        String city,
        String state,
        String postalCode,
        BigDecimal latitude,
        BigDecimal longitude
    ) {
    }

    public record CheckoutResponse(
        UUID id,
        UUID customerIdentityId,
        CheckoutStatus status,
        String currency,
        BigDecimal foodSubtotal,
        BigDecimal platformFee,
        BigDecimal taxAmount,
        BigDecimal deliveryFee,
        BigDecimal grandTotal,
        UUID chargePolicyId,
        UUID deliveryAddressId,
        CustomerAddressSnapshotResponse deliveryAddress,
        List<OrderResponse> orders,
        Instant createdAt,
        boolean referralBenefitsRequested
    ) {
        public CheckoutResponse(UUID id,UUID customerIdentityId,CheckoutStatus status,String currency,BigDecimal foodSubtotal,BigDecimal platformFee,BigDecimal taxAmount,BigDecimal deliveryFee,BigDecimal grandTotal,UUID chargePolicyId,UUID deliveryAddressId,CustomerAddressSnapshotResponse deliveryAddress,List<OrderResponse> orders,Instant createdAt) {
            this(id,customerIdentityId,status,currency,foodSubtotal,platformFee,taxAmount,deliveryFee,grandTotal,chargePolicyId,deliveryAddressId,deliveryAddress,orders,createdAt,false);
        }
        public CheckoutResponse withReferralBenefits() { return new CheckoutResponse(id,customerIdentityId,status,currency,foodSubtotal,platformFee,taxAmount,deliveryFee,grandTotal,chargePolicyId,deliveryAddressId,deliveryAddress,orders,createdAt,true); }
        public CheckoutResponse(
            UUID id,
            UUID customerIdentityId,
            CheckoutStatus status,
            String currency,
            BigDecimal foodSubtotal,
            BigDecimal platformFee,
            BigDecimal taxAmount,
            BigDecimal deliveryFee,
            BigDecimal grandTotal,
            UUID chargePolicyId,
            List<OrderResponse> orders,
            Instant createdAt
        ) {
            this(
                id,
                customerIdentityId,
                status,
                currency,
                foodSubtotal,
                platformFee,
                taxAmount,
                deliveryFee,
                grandTotal,
                chargePolicyId,
                null,
                null,
                orders,
                createdAt
            );
        }
    }

    public record OrderItemResponse(
        UUID id,
        UUID menuItemId,
        String itemName,
        String category,
        String foodType,
        BigDecimal unitPrice,
        int quantity,
        BigDecimal lineTotal,
        // M24c: the menu options this line was priced with (unitPrice already includes them); absent without options.
        @JsonInclude(JsonInclude.Include.NON_NULL) List<OrderItemChoice> chosenOptions
    ) {
        public OrderItemResponse(UUID id, UUID menuItemId, String itemName, String category, String foodType,
            BigDecimal unitPrice, int quantity, BigDecimal lineTotal) {
            this(id, menuItemId, itemName, category, foodType, unitPrice, quantity, lineTotal, null);
        }
    }

    public record OrderItemChoice(String group, String choice, BigDecimal price) {
    }

    public record OrderResponse(
        UUID id,
        UUID checkoutId,
        UUID customerIdentityId,
        UUID kitchenId,
        String kitchenName,
        OrderStatus status,
        String currency,
        BigDecimal foodSubtotal,
        BigDecimal platformFee,
        BigDecimal taxAmount,
        BigDecimal deliveryFee,
        BigDecimal grandTotal,
        String chefResponseNote,
        Integer prepTimeMinutes,
        CustomerAddressSnapshotResponse deliveryAddress,
        @JsonIgnore KitchenPickupSnapshotResponse pickupAddress,
        List<OrderItemResponse> items,
        Instant createdAt,
        Instant updatedAt,
        // Chef-only additions: omitted when empty, so customer and admin views stay as before; the one difference is
        // chefHandedOverAt, which is always present (null until handed over) on every order view.
        @JsonInclude(JsonInclude.Include.NON_NULL) Instant chefAcceptanceExpiresAt,
        @JsonInclude(JsonInclude.Include.NON_NULL) String customerNote,
        @JsonInclude(JsonInclude.Include.NON_NULL) List<OrderStatusHistoryEntry> statusHistory,
        @JsonInclude(JsonInclude.Include.NON_NULL) DeliveryPartnerResponse deliveryPartner,
        // Always present (null until handed over) so the app can tell the server supports hand-over.
        @JsonInclude(JsonInclude.Include.ALWAYS) Instant chefHandedOverAt,
        // Both apps draw their accept countdown from this; present while the chef is deciding, and after a rejection or time-out.
        @JsonInclude(JsonInclude.Include.NON_NULL) ChefAcceptanceView chefAcceptance,
        // The customer's taste note, on the chef's and the customer's own view; omitted when there is none.
        @JsonInclude(JsonInclude.Include.NON_NULL) String chefNote
    ) {
        public OrderResponse(
            UUID id,
            UUID checkoutId,
            UUID customerIdentityId,
            UUID kitchenId,
            String kitchenName,
            OrderStatus status,
            String currency,
            BigDecimal foodSubtotal,
            BigDecimal platformFee,
            BigDecimal taxAmount,
            BigDecimal deliveryFee,
            BigDecimal grandTotal,
            String chefResponseNote,
            Integer prepTimeMinutes,
            CustomerAddressSnapshotResponse deliveryAddress,
            KitchenPickupSnapshotResponse pickupAddress,
            List<OrderItemResponse> items,
            Instant createdAt,
            Instant updatedAt
        ) {
            this(id, checkoutId, customerIdentityId, kitchenId, kitchenName, status, currency, foodSubtotal,
                platformFee, taxAmount, deliveryFee, grandTotal, chefResponseNote, prepTimeMinutes, deliveryAddress,
                pickupAddress, items, createdAt, updatedAt, null, null, null, null, null, null, null);
        }

        public OrderResponse(
            UUID id,
            UUID checkoutId,
            UUID customerIdentityId,
            UUID kitchenId,
            String kitchenName,
            OrderStatus status,
            String currency,
            BigDecimal foodSubtotal,
            BigDecimal platformFee,
            BigDecimal taxAmount,
            BigDecimal deliveryFee,
            BigDecimal grandTotal,
            String chefResponseNote,
            Integer prepTimeMinutes,
            List<OrderItemResponse> items,
            Instant createdAt,
            Instant updatedAt
        ) {
            this(
                id,
                checkoutId,
                customerIdentityId,
                kitchenId,
                kitchenName,
                status,
                currency,
                foodSubtotal,
                platformFee,
                taxAmount,
                deliveryFee,
                grandTotal,
                chefResponseNote,
                prepTimeMinutes,
                null,
                null,
                items,
                createdAt,
                updatedAt
            );
        }

        public OrderResponse withChefDetails(
            Instant chefAcceptanceExpiresAt,
            String customerNote,
            DeliveryPartnerResponse deliveryPartner,
            Instant chefHandedOverAt
        ) {
            return new OrderResponse(id, checkoutId, customerIdentityId, kitchenId, kitchenName, status, currency,
                foodSubtotal, platformFee, taxAmount, deliveryFee, grandTotal, chefResponseNote, prepTimeMinutes,
                deliveryAddress, pickupAddress, items, createdAt, updatedAt, chefAcceptanceExpiresAt, customerNote,
                statusHistory, deliveryPartner, chefHandedOverAt, chefAcceptance, chefNote);
        }

        public OrderResponse withItems(List<OrderItemResponse> orderItems) {
            return new OrderResponse(id, checkoutId, customerIdentityId, kitchenId, kitchenName, status, currency,
                foodSubtotal, platformFee, taxAmount, deliveryFee, grandTotal, chefResponseNote, prepTimeMinutes,
                deliveryAddress, pickupAddress, orderItems, createdAt, updatedAt, chefAcceptanceExpiresAt, customerNote,
                statusHistory, deliveryPartner, chefHandedOverAt, chefAcceptance, chefNote);
        }

        /**
         * The chef's copy: the customer's name, phone and address only while the chef answers, cooks or hands over the order
         * (the same window the web shows them in); afterwards, and for refused or cancelled orders, they stay private.
         */
        public OrderResponse forChef() {
            if (status != null && CHEF_CONTACT_WINDOW.contains(status)) return this;
            return new OrderResponse(id, checkoutId, customerIdentityId, kitchenId, kitchenName, status, currency,
                foodSubtotal, platformFee, taxAmount, deliveryFee, grandTotal, chefResponseNote, prepTimeMinutes,
                null, pickupAddress, items, createdAt, updatedAt, chefAcceptanceExpiresAt, customerNote,
                statusHistory, deliveryPartner, chefHandedOverAt, chefAcceptance, chefNote);
        }

        public OrderResponse withChefAcceptance(ChefAcceptanceView view) {
            return new OrderResponse(id, checkoutId, customerIdentityId, kitchenId, kitchenName, status, currency,
                foodSubtotal, platformFee, taxAmount, deliveryFee, grandTotal, chefResponseNote, prepTimeMinutes,
                deliveryAddress, pickupAddress, items, createdAt, updatedAt, chefAcceptanceExpiresAt, customerNote,
                statusHistory, deliveryPartner, chefHandedOverAt, view, chefNote);
        }

        public OrderResponse withChefNote(String note) {
            return new OrderResponse(id, checkoutId, customerIdentityId, kitchenId, kitchenName, status, currency,
                foodSubtotal, platformFee, taxAmount, deliveryFee, grandTotal, chefResponseNote, prepTimeMinutes,
                deliveryAddress, pickupAddress, items, createdAt, updatedAt, chefAcceptanceExpiresAt, customerNote,
                statusHistory, deliveryPartner, chefHandedOverAt, chefAcceptance, note);
        }

        private static final java.util.Set<OrderStatus> CHEF_CONTACT_WINDOW = java.util.EnumSet.of(
            OrderStatus.CHEF_ACCEPTANCE_PENDING, OrderStatus.CHEF_ACCEPTED, OrderStatus.PREPARING,
            OrderStatus.READY_FOR_PICKUP, OrderStatus.OUT_FOR_DELIVERY);

        public OrderResponse withStatusHistory(List<OrderStatusHistoryEntry> history) {
            return new OrderResponse(id, checkoutId, customerIdentityId, kitchenId, kitchenName, status, currency,
                foodSubtotal, platformFee, taxAmount, deliveryFee, grandTotal, chefResponseNote, prepTimeMinutes,
                deliveryAddress, pickupAddress, items, createdAt, updatedAt, chefAcceptanceExpiresAt, customerNote,
                history, deliveryPartner, chefHandedOverAt, chefAcceptance, chefNote);
        }
    }

    public record ChefAcceptanceView(
        @JsonInclude(JsonInclude.Include.NON_NULL) Instant requestedAt,
        @JsonInclude(JsonInclude.Include.NON_NULL) Instant expiresAt,
        @JsonInclude(JsonInclude.Include.NON_NULL) Instant lastChanceAt,
        @JsonInclude(JsonInclude.Include.NON_NULL) Instant serverTime,
        @JsonInclude(JsonInclude.Include.NON_NULL) String rejectionCode
    ) {
        public static ChefAcceptanceView of(
            OrderStatus status, Instant requestedAt, Instant expiresAt, Instant lastChanceAt, String rejectionCode, Instant now
        ) {
            if (status == OrderStatus.CHEF_ACCEPTANCE_PENDING && expiresAt != null) {
                return new ChefAcceptanceView(requestedAt, expiresAt, lastChanceAt, now.truncatedTo(ChronoUnit.MILLIS), null);
            }
            // Payment resets the code, so a code on a later status (refund states included) is this order's own.
            if (status != OrderStatus.CHEF_ACCEPTANCE_PENDING && rejectionCode != null) {
                return new ChefAcceptanceView(requestedAt, expiresAt, lastChanceAt, null, rejectionCode);
            }
            return null;
        }

        /** The one place both order row mappers build the view from a {@code customer_order} row. */
        public static ChefAcceptanceView fromRow(ResultSet rs) throws SQLException {
            return of(
                OrderStatus.valueOf(rs.getString("status")),
                instant(rs, "chef_acceptance_requested_at"),
                instant(rs, "chef_acceptance_expires_at"),
                instant(rs, "chef_acceptance_last_chance_at"),
                rs.getString("chef_rejection_code"),
                Instant.now()
            );
        }

        private static Instant instant(ResultSet rs, String column) throws SQLException {
            Timestamp timestamp = rs.getTimestamp(column);
            return timestamp == null ? null : timestamp.toInstant();
        }
    }

    public record OrderStatusHistoryEntry(OrderStatus status, Instant at) {
    }

    public record DeliveryPartnerResponse(String name, String phone, String photoUrl, Instant pickupEtaAt) {
    }

    public record ChefAcceptRequest(@NotNull @Min(1) Integer prepTimeMinutes, String note) {
    }

    public record ChefRejectRequest(String reason) {
    }

    public record ApiErrorResponse(String error, String message) {
    }
}
