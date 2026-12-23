package in.craves.advanced.promotions;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.DayOfWeek;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

public final class PromotionsDtos {
    static final String CODE = "[A-Za-z0-9]{4,20}";

    private PromotionsDtos() { }

    /** M28d adds BUY_X_GET_Y (the cheapest units of the chosen dishes free) and FREE_DELIVERY (the delivery fee checkout sends, capped). */
    public enum DiscountKind { PERCENT, FLAT, BUY_X_GET_Y, FREE_DELIVERY }

    /** M28e: how a customer pays. */
    public enum PaymentMethod { UPI, CARD, NETBANKING, WALLET }

    public enum CardNetwork { VISA, MASTERCARD, RUPAY, AMEX, DINERS }

    /**
     * M28e: the payments an offer is for (all empty = any payment). methods: allowed methods. upiApps: for UPI, the app codes staff
     * use (e.g. PHONEPE, GPAY); cardNetworks and cardBinPrefixes (4 to 8 leading card digits, a bank's range): for cards. A list left
     * empty does not limit. Staff enter every value; checkout passes the real payment and Finance re-checks it at capture.
     */
    public record PromotionPayment(@Size(max = 4) List<@NotNull PaymentMethod> methods,
                                   @Size(max = 20) List<@NotNull @Pattern(regexp = "[A-Za-z0-9_]{2,30}") String> upiApps,
                                   @Size(max = 5) List<@NotNull CardNetwork> cardNetworks,
                                   @Size(max = 200) List<@NotNull @Pattern(regexp = "[0-9]{4,8}") String> cardBinPrefixes) {
        public static final PromotionPayment ANY = new PromotionPayment(List.of(), List.of(), List.of(), List.of());

        public boolean limits() {
            return !methods.isEmpty() || !upiApps.isEmpty() || !cardNetworks.isEmpty() || !cardBinPrefixes.isEmpty();
        }
    }

    /** M28e: the payment the customer chose: upiApp for UPI, cardNetwork and cardBin (first 6 to 8 digits, never the full number) for cards. */
    public record PromotionPaymentChoice(@NotNull PaymentMethod method, @Pattern(regexp = "[A-Za-z0-9_]{2,30}") String upiApp, CardNetwork cardNetwork,
                                         @Pattern(regexp = "[0-9]{6,8}") String cardBin) { }

    /**
     * M28d: the dishes an offer is on. menuItemIds: empty means every dish (of the promotion's kitchens); otherwise only these dishes
     * count towards the minimum order and the discount. buyQuantity/freeQuantity: BUY_X_GET_Y only; for every buy + free units of
     * the chosen dishes in the cart, the cheapest free ones cost nothing.
     */
    public record PromotionDishes(@Size(max = 50) List<@NotNull UUID> menuItemIds, @Min(1) @Max(20) Integer buyQuantity,
                                  @Min(1) @Max(20) Integer freeQuantity) {
        public static final PromotionDishes ANY = new PromotionDishes(List.of(), null, null);
    }

    public enum FundedBy { CRAVES, KITCHEN }

    public enum PromotionStatus { DRAFT, ACTIVE, PAUSED, ENDED }

    public enum RedemptionStatus { RESERVED, CONFIRMED, RELEASED, VOIDED }

    /** EVERYONE; NEW_CUSTOMERS: no earlier paid order in Order service; LISTED_PEOPLE: only the people staff put on the promotion's list. */
    public enum Audience { EVERYONE, NEW_CUSTOMERS, LISTED_PEOPLE }

    /**
     * Who can use a promotion (M28a) and when (M28b); omitted means everyone, everywhere, any time, with the shared code.
     * pincodePrefixes: 3 to 6 digits each, the delivery pincode must start with one ("500" covers Hyderabad); empty means everywhere.
     * singleUseCodes: no shared code; staff generate unique codes and each code works once, for anyone who has it.
     * daysOfWeek: India-time days it works on (empty = every day). fromTimeIst/untilTimeIst: "HH:mm" India-time window, both or
     * neither, start included and end excluded; an end before the start crosses midnight (22:00 to 02:00). perPersonDailyLimit: uses
     * per person per India-time day, on top of perPersonLimit.
     */
    public record PromotionEligibility(Audience audience,
                                       @Size(max = 200) List<@NotNull @Pattern(regexp = "[1-9][0-9]{2,5}") String> pincodePrefixes,
                                       Boolean singleUseCodes,
                                       @Size(max = 7) List<@NotNull DayOfWeek> daysOfWeek,
                                       @Pattern(regexp = HH_MM) String fromTimeIst,
                                       @Pattern(regexp = HH_MM) String untilTimeIst,
                                       @Min(1) @Max(100) Integer perPersonDailyLimit) {
        public static final PromotionEligibility EVERYONE = new PromotionEligibility(Audience.EVERYONE, List.of(), false, List.of(), null, null, null);

        /** Who only (M28a), at any time. */
        public PromotionEligibility(Audience audience, List<String> pincodePrefixes, Boolean singleUseCodes) {
            this(audience, pincodePrefixes, singleUseCodes, null, null, null, null);
        }
    }

    static final String HH_MM = "([01][0-9]|2[0-3]):[0-5][0-9]";

    /**
     * A promotion's definition, entered by staff; no field has a commercial default. code: what customers type (stored in
     * capitals); without one the promotion applies by itself to every cart that qualifies. kitchenIds: empty means every kitchen.
     * PERCENT uses percentOff (and maxDiscountPaise as an optional cap); FLAT uses flatPaise. Money is integer paise.
     */
    public record NewPromotion(@NotBlank @Size(max = 80) String name,
                               @NotBlank @Size(max = 80) String title,
                               @Size(max = 300) String description,
                               @Pattern(regexp = CODE) String code,
                               @NotNull DiscountKind discountKind,
                               @Min(1) @Max(100) Integer percentOff,
                               @Min(1) Long flatPaise,
                               @Min(1) Long maxDiscountPaise,
                               @NotNull @Min(0) Long minOrderPaise,
                               @Size(max = 50) List<@NotNull UUID> kitchenIds,
                               @NotNull FundedBy fundedBy,
                               @NotNull @Min(1) @Max(100) Integer perPersonLimit,
                               @NotNull @Min(1) Long totalBudgetPaise,
                               @Min(1) Integer maxRedemptions,
                               @NotNull Instant startsAt,
                               @NotNull Instant endsAt,
                               @NotNull Boolean listed,
                               @Valid PromotionEligibility eligibility,
                               @Valid PromotionDishes dishes,
                               @Valid PromotionPayment payment) {
        /** Without payment terms (before M28e): any payment. */
        public NewPromotion(String name, String title, String description, String code, DiscountKind discountKind, Integer percentOff,
                            Long flatPaise, Long maxDiscountPaise, Long minOrderPaise, List<UUID> kitchenIds, FundedBy fundedBy,
                            Integer perPersonLimit, Long totalBudgetPaise, Integer maxRedemptions, Instant startsAt, Instant endsAt,
                            Boolean listed, PromotionEligibility eligibility, PromotionDishes dishes) {
            this(name, title, description, code, discountKind, percentOff, flatPaise, maxDiscountPaise, minOrderPaise, kitchenIds, fundedBy,
                    perPersonLimit, totalBudgetPaise, maxRedemptions, startsAt, endsAt, listed, eligibility, dishes, null);
        }

        /** Without dishes (before M28d): every dish. */
        public NewPromotion(String name, String title, String description, String code, DiscountKind discountKind, Integer percentOff,
                            Long flatPaise, Long maxDiscountPaise, Long minOrderPaise, List<UUID> kitchenIds, FundedBy fundedBy,
                            Integer perPersonLimit, Long totalBudgetPaise, Integer maxRedemptions, Instant startsAt, Instant endsAt,
                            Boolean listed, PromotionEligibility eligibility) {
            this(name, title, description, code, discountKind, percentOff, flatPaise, maxDiscountPaise, minOrderPaise, kitchenIds, fundedBy,
                    perPersonLimit, totalBudgetPaise, maxRedemptions, startsAt, endsAt, listed, eligibility, null, null);
        }
    }

    /**
     * Replaces the whole definition and sets the status. Once a promotion has been active its terms (code, discount, cap,
     * minimum order, kitchens, funding, per-person limit, start) are frozen; name, title, description, listing, end, budget,
     * redemption cap and status still change.
     */
    public record PromotionChange(@NotNull @Valid NewPromotion promotion, @NotNull PromotionStatus status, @NotNull Long expectedVersion) { }

    /** Staff view. committedPaise: discounts confirmed plus those reserved and not expired, counted against the budget. */
    public record AdminPromotion(UUID id, NewPromotion promotion, PromotionStatus status, Instant activatedAt, long version, Instant updatedAt,
                                 int reserved, int confirmed, long committedPaise) { }

    /** What customers see: the terms, never budget or usage. code is null for an offer that applies by itself. */
    public record PromotionOffer(UUID id, String title, String description, String code, DiscountKind discountKind, Integer percentOff,
                                 Long flatPaise, Long maxDiscountPaise, long minOrderPaise, List<UUID> kitchenIds, Instant endsAt,
                                 boolean newCustomersOnly, List<String> pincodePrefixes, List<DayOfWeek> daysOfWeek, String fromTimeIst,
                                 String untilTimeIst, List<UUID> menuItemIds, Integer buyQuantity, Integer freeQuantity,
                                 List<PaymentMethod> paymentMethods, List<String> upiApps, List<CardNetwork> cardNetworks) { }

    /** M28c: APPLICABLE now; ADD_MORE: applies once the cart is addMorePaise bigger; LOCKED: cannot be used now (lockedReason is the error code). */
    public enum CartOfferState { APPLICABLE, ADD_MORE, LOCKED }

    /** discountPaise: what it takes off this cart (APPLICABLE) or would take off at its minimum order (ADD_MORE); 0 when LOCKED. */
    public record CartOffer(PromotionOffer offer, CartOfferState state, long discountPaise, long addMorePaise, String lockedReason) { }

    /**
     * The coupons screen for one cart: applicable offers first (biggest saving first), then the nearest to unlock, then locked ones.
     * bestPromotionId: the biggest saving now (the app pre-selects it), null when none applies. Read-only; reserve still decides.
     */
    public record CartOffers(long subtotalPaise, UUID bestPromotionId, List<CartOffer> offers) { }

    public record PromotionCartItem(@NotNull UUID menuItemId, @NotNull @Min(1) @Max(100) Integer quantity) { }

    /**
     * code: a coupon code (shared or single-use); without one the best offer that applies by itself is used. deliveryPincode: where
     * the order goes; needed only for offers limited to some pincodes (checkout passes the order's own pincode). deliveryFeePaise
     * (M28d): the delivery fee of this order, which FREE_DELIVERY offers take off (checkout proves it before using one). payment (M28e): how the customer
     * will pay, needed only for offers limited to some payments.
     */
    public record PromotionCartRequest(@Pattern(regexp = CODE) String code,
                                       @NotEmpty @Size(max = 50) List<@NotNull @Valid PromotionCartItem> items,
                                       @Pattern(regexp = "[1-9][0-9]{5}") String deliveryPincode,
                                       @Min(0) @Max(10_000_000) Long deliveryFeePaise,
                                       @Valid PromotionPaymentChoice payment) {
        public PromotionCartRequest(String code, List<PromotionCartItem> items, String deliveryPincode) {
            this(code, items, deliveryPincode, null, null);
        }
    }

    /**
     * Prices are the dishes' live Catalog prices (option add-ons are not counted); order-service stays the authority for the
     * final total. eligibleSubtotalPaise: the part of the cart from the promotion's kitchens. promotion is null when none applies.
     */
    public record PromotionQuote(long subtotalPaise, long eligibleSubtotalPaise, long discountPaise, PromotionOffer promotion) { }

    /** status RESERVED with expiresAt in the past means the reservation lapsed and no longer counts. */
    public record PromotionRedemption(UUID id, UUID promotionId, UUID personId, long discountPaise, long subtotalPaise,
                                      long eligibleSubtotalPaise, RedemptionStatus status, UUID orderId, Instant expiresAt, Instant createdAt,
                                      String uniqueCode) { }

    public record PromotionRedemptionPage(List<PromotionRedemption> items, String nextCursor) { }

    public record PromotionRedemptionConfirm(@NotNull UUID orderId) { }

    public record PromotionRedemptionVoid(@NotBlank @Size(max = 300) String reason) { }

    /** Staff add or remove people on a LISTED_PEOPLE promotion's list (for example a win-back campaign). */
    public record PromotionPeopleChange(@Size(max = 500) List<@NotNull UUID> add, @Size(max = 500) List<@NotNull UUID> remove) { }

    public record PromotionPerson(UUID personId, Instant addedAt) { }

    public record PromotionPeoplePage(List<PromotionPerson> items, String nextCursor) { }

    /** prefix: optional capitals and digits put before each code (e.g. a campaign or influencer name). */
    public record PromotionCodeBatchRequest(@NotNull @Min(1) @Max(1000) Integer count, @Pattern(regexp = "[A-Za-z0-9]{0,8}") String prefix) { }

    public record PromotionCodeBatch(List<String> codes) { }

    /** used: a confirmed order used this code; reserved: someone holds it at checkout right now. */
    public record PromotionUniqueCode(UUID id, String code, Instant createdAt, boolean used, boolean reserved) { }

    public record PromotionUniqueCodePage(List<PromotionUniqueCode> items, String nextCursor) { }
}
