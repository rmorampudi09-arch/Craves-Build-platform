package in.craves.advanced.promotions;

import in.craves.advanced.promotions.PromotionsDtos.DiscountKind;
import in.craves.advanced.promotions.PromotionsDtos.FundedBy;
import in.craves.advanced.promotions.PromotionsDtos.Audience;
import in.craves.advanced.promotions.PromotionsDtos.NewPromotion;
import in.craves.advanced.promotions.PromotionsDtos.PromotionDishes;
import in.craves.advanced.promotions.PromotionsDtos.PaymentMethod;
import in.craves.advanced.promotions.PromotionsDtos.PromotionPayment;
import in.craves.advanced.promotions.PromotionsDtos.PromotionPaymentChoice;
import in.craves.advanced.promotions.PromotionsDtos.PromotionEligibility;
import in.craves.advanced.promotions.PromotionsDtos.PromotionStatus;
import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.function.BooleanSupplier;

/** Pure promotion rules, kept apart from the database so they are unit-tested directly. */
final class PromotionRules {
    private PromotionRules() { }

    /** Whole paise, rounded down and never more than the dishes (or, for free delivery, the fee) it is on. 0: does not qualify. */
    static long discount(NewPromotion terms, long eligibleSubtotal) {
        return discount(terms, new Basket(eligibleSubtotal, List.of(), null));
    }

    /** M28d: the part of a cart an offer looks at: its subtotal, the price of each unit in it, and the order's delivery fee (null: not sent). */
    record Basket(long eligible, List<Long> unitPrices, Long deliveryFeePaise) {
        Basket plus(long paise) {
            return new Basket(eligible + paise, unitPrices, deliveryFeePaise);
        }
    }

    static long discount(NewPromotion terms, Basket basket) {
        long eligibleSubtotal = basket.eligible();
        if (eligibleSubtotal <= 0 || eligibleSubtotal < terms.minOrderPaise()) return 0;
        long off = switch (terms.discountKind()) {
            case PERCENT -> Math.multiplyExact(eligibleSubtotal, terms.percentOff().longValue()) / 100;
            case FLAT -> terms.flatPaise();
            case BUY_X_GET_Y -> cheapestFree(basket.unitPrices(), dishes(terms.dishes()).buyQuantity(), dishes(terms.dishes()).freeQuantity());
            case FREE_DELIVERY -> basket.deliveryFeePaise() == null ? 0 : basket.deliveryFeePaise();
        };
        if (terms.maxDiscountPaise() != null) off = Math.min(off, terms.maxDiscountPaise());
        // Free delivery takes off the delivery fee, not the food, so a small cart does not shrink it.
        return terms.discountKind() == DiscountKind.FREE_DELIVERY ? off : Math.min(off, eligibleSubtotal);
    }

    /** For every buy + free units, the cheapest free ones: the free units are the cheapest of all, as Swiggy and Myntra do. */
    static long cheapestFree(List<Long> unitPrices, int buy, int free) {
        long freeUnits = (long) unitPrices.size() / (buy + free) * free;
        return unitPrices.stream().sorted().limit(freeUnits).mapToLong(Long::longValue).sum();
    }

    /** Why the promotion cannot be used on this cart by this person now (an error code), or null when it can. */
    static String refusal(PromotionStatus status, NewPromotion terms, long eligibleSubtotal, long discount, int committedCount,
                          long committedPaise, int personCount, Instant now) {
        if (status == PromotionStatus.ENDED || !now.isBefore(terms.endsAt())) return "PROMO_ENDED";
        if (status != PromotionStatus.ACTIVE || now.isBefore(terms.startsAt())) return "PROMO_NOT_ACTIVE";
        if (eligibleSubtotal <= 0) return "PROMO_NOT_FOR_THESE_DISHES";
        if (discount <= 0 && eligibleSubtotal >= terms.minOrderPaise()) {
            if (terms.discountKind() == DiscountKind.BUY_X_GET_Y) return "PROMO_ADD_MORE_ITEMS";
            if (terms.discountKind() == DiscountKind.FREE_DELIVERY) return "PROMO_NO_DELIVERY_FEE";
        }
        if (discount <= 0) return "PROMO_MIN_ORDER";
        if (personCount >= terms.perPersonLimit()) return "PROMO_PERSON_LIMIT";
        if (terms.maxRedemptions() != null && committedCount >= terms.maxRedemptions()) return "PROMO_EXHAUSTED";
        if (committedPaise + discount > terms.totalBudgetPaise()) return "PROMO_EXHAUSTED";
        return null;
    }

    /**
     * M28a: why this person cannot use the promotion (an error code), or null when they can. Asked only after {@link #refusal}
     * passed; hasEarlierOrder is asked (an Order service call) only for a NEW_CUSTOMERS promotion that passed every other rule.
     */
    static String eligibilityRefusal(PromotionEligibility who, boolean onList, String deliveryPincode, BooleanSupplier hasEarlierOrder) {
        if (who.audience() == Audience.LISTED_PEOPLE && !onList) return "PROMO_NOT_FOR_YOU";
        if (!who.pincodePrefixes().isEmpty()) {
            if (deliveryPincode == null) return "PROMO_PINCODE_NEEDED";
            if (who.pincodePrefixes().stream().noneMatch(deliveryPincode::startsWith)) return "PROMO_NOT_IN_YOUR_AREA";
        }
        if (who.audience() == Audience.NEW_CUSTOMERS && hasEarlierOrder.getAsBoolean()) return "PROMO_NEW_CUSTOMERS_ONLY";
        return null;
    }

    static final ZoneId INDIA = ZoneId.of("Asia/Kolkata");

    /** M28b: PROMO_NOT_TODAY or PROMO_NOT_NOW outside the promotion's India-time days and hours, PROMO_DAILY_LIMIT, or null. */
    static String scheduleRefusal(PromotionEligibility when, Instant now, int personToday) {
        ZonedDateTime india = now.atZone(INDIA);
        if (!when.daysOfWeek().isEmpty() && !when.daysOfWeek().contains(india.getDayOfWeek())) return "PROMO_NOT_TODAY";
        if (when.fromTimeIst() != null && !inWindow(LocalTime.parse(when.fromTimeIst()), LocalTime.parse(when.untilTimeIst()), india.toLocalTime())) {
            return "PROMO_NOT_NOW";
        }
        if (when.perPersonDailyLimit() != null && personToday >= when.perPersonDailyLimit()) return "PROMO_DAILY_LIMIT";
        return null;
    }

    static boolean inWindow(LocalTime from, LocalTime until, LocalTime at) {
        return from.isBefore(until) ? !at.isBefore(from) && at.isBefore(until) : !at.isBefore(from) || at.isBefore(until);
    }

    /** The start of today in India, from which the per-day limit counts. */
    static Instant startOfIndiaDay(Instant now) {
        return now.atZone(INDIA).toLocalDate().atStartOfDay(INDIA).toInstant();
    }

    /** M28c: how much more of the promotion's dishes the cart needs to reach its minimum order (0 when it already does). */
    static long addMore(NewPromotion terms, long eligibleSubtotal) {
        return Math.max(0, terms.minOrderPaise() - Math.max(0, eligibleSubtotal));
    }

    /** M28e: why this payment cannot use the promotion (an error code), or null when it can (or the promotion does not limit payments). */
    static String paymentRefusal(PromotionPayment terms, PromotionPaymentChoice choice) {
        if (!terms.limits()) return null;
        if (choice == null) return "PROMO_PAYMENT_NEEDED";
        if (!terms.methods().isEmpty() && !terms.methods().contains(choice.method())) return "PROMO_NOT_FOR_THIS_PAYMENT";
        if (choice.method() == PaymentMethod.UPI && !terms.upiApps().isEmpty()
                && (choice.upiApp() == null || !terms.upiApps().contains(choice.upiApp().toUpperCase(Locale.ROOT)))) return "PROMO_NOT_FOR_THIS_PAYMENT";
        if (choice.method() == PaymentMethod.CARD) {
            if (!terms.cardNetworks().isEmpty() && !terms.cardNetworks().contains(choice.cardNetwork())) return "PROMO_NOT_FOR_THIS_PAYMENT";
            if (!terms.cardBinPrefixes().isEmpty() && (choice.cardBin() == null || terms.cardBinPrefixes().stream().noneMatch(choice.cardBin()::startsWith))) {
                return "PROMO_NOT_FOR_THIS_PAYMENT";
            }
        }
        return null;
    }

    /** Order service statuses of an order that was paid and not refused or cancelled: such an order means the person is not new. */
    static boolean countsAsEarlierOrder(String orderStatus) {
        return switch (orderStatus) {
            case "PAID", "CHEF_ACCEPTANCE_PENDING", "CHEF_ACCEPTED", "PREPARING", "READY_FOR_PICKUP", "OUT_FOR_DELIVERY", "DELIVERED" -> true;
            default -> false;
        };
    }

    /** Terms that do not fit together, as codes (empty when the definition is valid). */
    static List<String> invalid(NewPromotion terms) {
        List<String> problems = new ArrayList<>();
        if (terms.discountKind() == DiscountKind.PERCENT && (terms.percentOff() == null || terms.flatPaise() != null)) {
            problems.add("PERCENT_NEEDS_PERCENT_OFF_ONLY");
        }
        if (terms.discountKind() == DiscountKind.FLAT && (terms.flatPaise() == null || terms.percentOff() != null || terms.maxDiscountPaise() != null)) {
            problems.add("FLAT_NEEDS_FLAT_PAISE_ONLY");
        }
        PromotionDishes dishes = dishes(terms.dishes());
        if (terms.discountKind() == DiscountKind.BUY_X_GET_Y && (terms.percentOff() != null || terms.flatPaise() != null
                || dishes.menuItemIds().isEmpty() || dishes.buyQuantity() == null || dishes.freeQuantity() == null)) {
            problems.add("BUY_X_GET_Y_NEEDS_DISHES_AND_QUANTITIES_ONLY");
        }
        // The fee comes from the caller, so a staff cap bounds what a wrong fee could cost; checkout still caps it at the order's real fee.
        if (terms.discountKind() == DiscountKind.FREE_DELIVERY && (terms.percentOff() != null || terms.flatPaise() != null || !dishes.menuItemIds().isEmpty()
                || terms.maxDiscountPaise() == null)) {
            problems.add("FREE_DELIVERY_NEEDS_A_CAP_AND_NO_AMOUNT_OR_DISHES");
        }
        if (terms.discountKind() != DiscountKind.BUY_X_GET_Y && (dishes.buyQuantity() != null || dishes.freeQuantity() != null)) {
            problems.add("QUANTITIES_ONLY_FOR_BUY_X_GET_Y");
        }
        PromotionPayment pay = payment(terms.payment());
        // Apps and card terms limit only their own method, so the method must be listed or every other payment would still qualify.
        if (!pay.upiApps().isEmpty() && !pay.methods().contains(PaymentMethod.UPI)) problems.add("UPI_APPS_NEED_UPI");
        if ((!pay.cardNetworks().isEmpty() || !pay.cardBinPrefixes().isEmpty()) && !pay.methods().contains(PaymentMethod.CARD)) {
            problems.add("CARD_TERMS_NEED_CARD");
        }
        if (!terms.endsAt().isAfter(terms.startsAt())) problems.add("ENDS_BEFORE_START");
        if (terms.fundedBy() == FundedBy.KITCHEN && terms.kitchenIds().isEmpty()) problems.add("KITCHEN_FUNDING_NEEDS_KITCHENS");
        PromotionEligibility who = eligibility(terms.eligibility());
        if (who.singleUseCodes() && terms.code() != null) problems.add("SINGLE_USE_CODES_NEED_NO_SHARED_CODE");
        if ((who.fromTimeIst() == null) != (who.untilTimeIst() == null) || (who.fromTimeIst() != null && who.fromTimeIst().equals(who.untilTimeIst()))) {
            problems.add("TIME_WINDOW_NEEDS_DIFFERENT_START_AND_END");
        }
        if (who.perPersonDailyLimit() != null && terms.perPersonLimit() != null && who.perPersonDailyLimit() > terms.perPersonLimit()) {
            problems.add("DAILY_LIMIT_ABOVE_PERSON_LIMIT");
        }
        return problems;
    }

    /** Terms that changed; once a promotion has been active they are frozen, so no customer is promised one thing and given another. */
    static List<String> frozenChanges(NewPromotion before, NewPromotion after) {
        List<String> changed = new ArrayList<>();
        if (!Objects.equals(before.code(), after.code())) changed.add("code");
        if (before.discountKind() != after.discountKind()) changed.add("discountKind");
        if (!Objects.equals(before.percentOff(), after.percentOff())) changed.add("percentOff");
        if (!Objects.equals(before.flatPaise(), after.flatPaise())) changed.add("flatPaise");
        if (!Objects.equals(before.maxDiscountPaise(), after.maxDiscountPaise())) changed.add("maxDiscountPaise");
        if (!Objects.equals(before.minOrderPaise(), after.minOrderPaise())) changed.add("minOrderPaise");
        if (!new HashSet<>(before.kitchenIds()).equals(new HashSet<>(after.kitchenIds()))) changed.add("kitchenIds");
        if (before.fundedBy() != after.fundedBy()) changed.add("fundedBy");
        if (!Objects.equals(before.perPersonLimit(), after.perPersonLimit())) changed.add("perPersonLimit");
        if (!before.startsAt().equals(after.startsAt())) changed.add("startsAt");
        if (!eligibility(before.eligibility()).equals(eligibility(after.eligibility()))) changed.add("eligibility");
        if (!dishes(before.dishes()).equals(dishes(after.dishes()))) changed.add("dishes");
        if (!payment(before.payment()).equals(payment(after.payment()))) changed.add("payment");
        return changed;
    }

    /** DRAFT can go live or be dropped; a live promotion pauses, resumes or ends; ENDED is final. */
    static boolean statusChangeAllowed(PromotionStatus from, PromotionStatus to) {
        if (from == to) return from != PromotionStatus.ENDED;
        return switch (to) {
            case DRAFT -> false;
            case ACTIVE -> from == PromotionStatus.DRAFT || from == PromotionStatus.PAUSED;
            case PAUSED -> from == PromotionStatus.ACTIVE;
            case ENDED -> true;
        };
    }

    /** The stored form: code in capitals or null, kitchens distinct, text trimmed, times at the database's microsecond precision. */
    static NewPromotion normalise(NewPromotion terms) {
        return new NewPromotion(terms.name().strip(), terms.title().strip(), blankToNull(terms.description()), code(terms.code()),
                terms.discountKind(), terms.percentOff(), terms.flatPaise(), terms.maxDiscountPaise(), terms.minOrderPaise(),
                terms.kitchenIds() == null ? List.of() : terms.kitchenIds().stream().distinct().toList(), terms.fundedBy(),
                terms.perPersonLimit(), terms.totalBudgetPaise(), terms.maxRedemptions(), terms.startsAt().truncatedTo(ChronoUnit.MICROS),
                terms.endsAt().truncatedTo(ChronoUnit.MICROS), terms.listed(), eligibility(terms.eligibility()), dishes(terms.dishes()),
                payment(terms.payment()));
    }

    /** Omitted lists mean no limit; values distinct and sorted (UPI app codes in capitals) so equal terms compare equal. */
    static PromotionPayment payment(PromotionPayment p) {
        if (p == null) return PromotionPayment.ANY;
        return new PromotionPayment(p.methods() == null ? List.of() : p.methods().stream().distinct().sorted().toList(),
                p.upiApps() == null ? List.of() : p.upiApps().stream().map(app -> app.strip().toUpperCase(Locale.ROOT)).distinct().sorted().toList(),
                p.cardNetworks() == null ? List.of() : p.cardNetworks().stream().distinct().sorted().toList(),
                p.cardBinPrefixes() == null ? List.of() : p.cardBinPrefixes().stream().distinct().sorted().toList());
    }

    /** Omitted means every dish; dish ids distinct and sorted so equal lists compare equal. */
    static PromotionDishes dishes(PromotionDishes dishes) {
        if (dishes == null) return PromotionDishes.ANY;
        return new PromotionDishes(dishes.menuItemIds() == null ? List.of() : dishes.menuItemIds().stream().distinct().sorted().toList(),
                dishes.buyQuantity(), dishes.freeQuantity());
    }

    /** Omitted parts mean everyone, everywhere, shared code; prefixes distinct and sorted so equal lists compare equal. */
    static PromotionEligibility eligibility(PromotionEligibility who) {
        if (who == null) return PromotionEligibility.EVERYONE;
        return new PromotionEligibility(who.audience() == null ? Audience.EVERYONE : who.audience(),
                who.pincodePrefixes() == null ? List.of() : who.pincodePrefixes().stream().map(String::strip).distinct().sorted().toList(),
                Boolean.TRUE.equals(who.singleUseCodes()),
                who.daysOfWeek() == null ? List.of() : who.daysOfWeek().stream().distinct().sorted().toList(),
                who.fromTimeIst(), who.untilTimeIst(), who.perPersonDailyLimit());
    }

    static String code(String code) {
        return code == null || code.isBlank() ? null : code.strip().toUpperCase(Locale.ROOT);
    }

    /** Kept between 1 and 60; anything unreadable means 10, because a bad setting must not stop the other modules from starting. */
    static int reservationMinutes(String setting) {
        try {
            return Math.max(1, Math.min(60, Integer.parseInt(setting.strip())));
        } catch (RuntimeException unreadable) {
            return 10;
        }
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value.strip();
    }
}
