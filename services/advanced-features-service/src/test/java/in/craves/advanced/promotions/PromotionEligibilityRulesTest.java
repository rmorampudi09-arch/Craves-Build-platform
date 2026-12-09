package in.craves.advanced.promotions;

import static org.assertj.core.api.Assertions.assertThat;

import in.craves.advanced.promotions.PromotionsDtos.Audience;
import in.craves.advanced.promotions.PromotionsDtos.PromotionEligibility;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BooleanSupplier;
import org.junit.jupiter.api.Test;

class PromotionEligibilityRulesTest {
    static final BooleanSupplier NEVER_ASKED = () -> {
        throw new AssertionError("Order service must not be asked");
    };

    @Test
    void omittedEligibilityMeansEveryoneEverywhereAndListsAreNormalised() {
        assertThat(PromotionRules.eligibility(null)).isEqualTo(PromotionEligibility.EVERYONE);
        assertThat(PromotionRules.eligibility(new PromotionEligibility(null, null, null))).isEqualTo(PromotionEligibility.EVERYONE);
        assertThat(PromotionRules.eligibility(new PromotionEligibility(Audience.NEW_CUSTOMERS, List.of("560", "500", "500"), true)))
                .isEqualTo(new PromotionEligibility(Audience.NEW_CUSTOMERS, List.of("500", "560"), true, List.of(), null, null, null));
    }

    @Test
    void everyoneEverywhereNeverAsksOrderService() {
        assertThat(PromotionRules.eligibilityRefusal(PromotionEligibility.EVERYONE, false, null, NEVER_ASKED)).isNull();
    }

    @Test
    void listedPeoplePincodesAndNewCustomersRefuseInThatOrder() {
        PromotionEligibility listed = new PromotionEligibility(Audience.LISTED_PEOPLE, List.of("500"), false);
        assertThat(PromotionRules.eligibilityRefusal(listed, false, "500081", NEVER_ASKED)).isEqualTo("PROMO_NOT_FOR_YOU");
        assertThat(PromotionRules.eligibilityRefusal(listed, true, null, NEVER_ASKED)).isEqualTo("PROMO_PINCODE_NEEDED");
        assertThat(PromotionRules.eligibilityRefusal(listed, true, "560001", NEVER_ASKED)).isEqualTo("PROMO_NOT_IN_YOUR_AREA");
        assertThat(PromotionRules.eligibilityRefusal(listed, true, "500081", NEVER_ASKED)).isNull();

        PromotionEligibility firstOrder = new PromotionEligibility(Audience.NEW_CUSTOMERS, List.of("500032"), false);
        assertThat(PromotionRules.eligibilityRefusal(firstOrder, false, "500081", NEVER_ASKED)).isEqualTo("PROMO_NOT_IN_YOUR_AREA");
        AtomicInteger asked = new AtomicInteger();
        assertThat(PromotionRules.eligibilityRefusal(firstOrder, false, "500032", () -> asked.incrementAndGet() > 0)).isEqualTo("PROMO_NEW_CUSTOMERS_ONLY");
        assertThat(PromotionRules.eligibilityRefusal(firstOrder, false, "500032", () -> false)).isNull();
        assertThat(asked).hasValue(1);
    }

    @Test
    void onlyPaidOrdersThatWentAheadMakeSomeoneNotNew() {
        for (String status : List.of("PAID", "CHEF_ACCEPTANCE_PENDING", "CHEF_ACCEPTED", "PREPARING", "READY_FOR_PICKUP", "OUT_FOR_DELIVERY", "DELIVERED")) {
            assertThat(PromotionRules.countsAsEarlierOrder(status)).as(status).isTrue();
        }
        for (String status : List.of("PAYMENT_PENDING", "CHEF_REJECTED", "CANCELLED", "REFUND_PENDING", "REFUNDED", "REFUND_FAILED", "SOMETHING_NEW")) {
            assertThat(PromotionRules.countsAsEarlierOrder(status)).as(status).isFalse();
        }
    }

    @Test
    void singleUseCodesHaveNoSharedCodeAndEligibilityFreezesOnceLive() {
        PromotionEligibility singleUse = new PromotionEligibility(Audience.EVERYONE, List.of(), true);
        var withCode = PromotionRules.normalise(copy(PromotionRulesTest.percent(10, null, 0), singleUse));
        assertThat(PromotionRules.invalid(withCode)).contains("SINGLE_USE_CODES_NEED_NO_SHARED_CODE");
        var flat = PromotionRules.normalise(PromotionRulesTest.flat(5_000, 0));
        assertThat(PromotionRules.invalid(PromotionRules.normalise(copy(flat, singleUse)))).isEmpty();
        assertThat(PromotionRules.frozenChanges(flat, PromotionRules.normalise(copy(flat, singleUse)))).containsExactly("eligibility");
        assertThat(PromotionRules.frozenChanges(flat, copy(flat, null))).isEmpty();
        assertThat(PromotionsService.randomCode(8)).matches("[A-HJ-NP-Z2-9]{8}");
    }

    static PromotionsDtos.NewPromotion copy(PromotionsDtos.NewPromotion t, PromotionEligibility who) {
        return new PromotionsDtos.NewPromotion(t.name(), t.title(), t.description(), t.code(), t.discountKind(), t.percentOff(), t.flatPaise(),
                t.maxDiscountPaise(), t.minOrderPaise(), t.kitchenIds(), t.fundedBy(), t.perPersonLimit(), t.totalBudgetPaise(), t.maxRedemptions(),
                t.startsAt(), t.endsAt(), t.listed(), who);
    }

    @Test
    void happyHoursAndDaysUseIndiaTimeAndWindowsMayCrossMidnight() {
        java.time.LocalTime ten = java.time.LocalTime.of(22, 0);
        java.time.LocalTime two = java.time.LocalTime.of(2, 0);
        assertThat(PromotionRules.inWindow(ten, two, java.time.LocalTime.of(23, 30))).isTrue();
        assertThat(PromotionRules.inWindow(ten, two, java.time.LocalTime.of(1, 59))).isTrue();
        assertThat(PromotionRules.inWindow(ten, two, two)).isFalse();
        assertThat(PromotionRules.inWindow(two, ten, two)).isTrue();
        assertThat(PromotionRules.inWindow(two, ten, ten)).isFalse();

        // 09:30 UTC on Monday 30 Nov 2026 is 15:00 IST.
        java.time.Instant monday3pm = java.time.Instant.parse("2026-11-30T09:30:00Z");
        PromotionEligibility happy = PromotionRules.eligibility(new PromotionEligibility(null, null, null,
                List.of(java.time.DayOfWeek.MONDAY), "15:00", "18:00", 2));
        assertThat(PromotionRules.scheduleRefusal(happy, monday3pm, 0)).isNull();
        assertThat(PromotionRules.scheduleRefusal(happy, monday3pm.minusSeconds(1), 0)).isEqualTo("PROMO_NOT_NOW");
        assertThat(PromotionRules.scheduleRefusal(happy, monday3pm.plusSeconds(3 * 3600), 0)).isEqualTo("PROMO_NOT_NOW");
        assertThat(PromotionRules.scheduleRefusal(happy, monday3pm.plusSeconds(24 * 3600), 0)).isEqualTo("PROMO_NOT_TODAY");
        assertThat(PromotionRules.scheduleRefusal(happy, monday3pm, 2)).isEqualTo("PROMO_DAILY_LIMIT");
        assertThat(PromotionRules.scheduleRefusal(PromotionEligibility.EVERYONE, monday3pm, 99)).isNull();
        // The India-time day starts at 18:30 UTC the evening before.
        assertThat(PromotionRules.startOfIndiaDay(monday3pm)).isEqualTo(java.time.Instant.parse("2026-11-29T18:30:00Z"));
    }

    @Test
    void addMoreIsWhatTheCartLacksToReachTheMinimum() {
        var tenOffAbove300 = PromotionRulesTest.percent(10, null, 30_000);
        assertThat(PromotionRules.addMore(tenOffAbove300, 22_000)).isEqualTo(8_000);
        assertThat(PromotionRules.addMore(tenOffAbove300, 30_000)).isZero();
        assertThat(PromotionRules.addMore(tenOffAbove300, 0)).isEqualTo(30_000);
    }
}
