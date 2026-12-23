package in.craves.advanced.promotions;

import static org.assertj.core.api.Assertions.assertThat;

import in.craves.advanced.promotions.PromotionRules.Basket;
import in.craves.advanced.promotions.PromotionsDtos.DiscountKind;
import in.craves.advanced.promotions.PromotionsDtos.FundedBy;
import in.craves.advanced.promotions.PromotionsDtos.NewPromotion;
import in.craves.advanced.promotions.PromotionsDtos.PromotionDishes;
import in.craves.advanced.promotions.PromotionsDtos.PromotionStatus;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/** M28d: buy X get Y, free delivery and dish-only terms. */
class PromotionDishRulesTest {
    static final UUID DISH = UUID.randomUUID();

    static NewPromotion kind(DiscountKind kind, Long cap, long minOrder, PromotionDishes dishes) {
        return new NewPromotion("x", "x", null, null, kind, null, null, cap, minOrder, List.of(), FundedBy.CRAVES, 1, 1_000_000L, null,
                PromotionRulesTest.START, PromotionRulesTest.END, true, null, dishes);
    }

    @Test
    void buyTwoGetOneMakesTheCheapestUnitsFree() {
        NewPromotion b2g1 = kind(DiscountKind.BUY_X_GET_Y, null, 0, new PromotionDishes(List.of(DISH), 2, 1));
        assertThat(PromotionRules.discount(b2g1, new Basket(60_000, List.of(30_000L, 20_000L, 10_000L), null))).isEqualTo(10_000);
        assertThat(PromotionRules.discount(b2g1, new Basket(50_000, List.of(30_000L, 20_000L), null))).isZero();
        assertThat(PromotionRules.discount(b2g1, new Basket(70_000, List.of(30_000L, 10_000L, 10_000L, 5_000L, 5_000L, 10_000L), null)))
                .isEqualTo(10_000);
        NewPromotion capped = kind(DiscountKind.BUY_X_GET_Y, 4_000L, 0, new PromotionDishes(List.of(DISH), 1, 1));
        assertThat(PromotionRules.discount(capped, new Basket(20_000, List.of(10_000L, 10_000L), null))).isEqualTo(4_000);
        assertThat(PromotionRules.refusal(PromotionStatus.ACTIVE, b2g1, 50_000, 0, 0, 0, 0, PromotionRulesTest.DURING)).isEqualTo("PROMO_ADD_MORE_ITEMS");
    }

    @Test
    void freeDeliveryTakesTheSentFeeUpToTheCap() {
        NewPromotion free = kind(DiscountKind.FREE_DELIVERY, 5_000L, 20_000, null);
        assertThat(PromotionRules.discount(free, new Basket(30_000, List.of(), 3_000L))).isEqualTo(3_000);
        assertThat(PromotionRules.discount(free, new Basket(30_000, List.of(), 9_000L))).isEqualTo(5_000);
        assertThat(PromotionRules.discount(free, new Basket(19_000, List.of(), 3_000L))).isZero();
        assertThat(PromotionRules.discount(free, new Basket(30_000, List.of(), null))).isZero();
        // It takes off the fee, not the food: a cart cheaper than the fee still gets the whole fee.
        assertThat(PromotionRules.discount(kind(DiscountKind.FREE_DELIVERY, 5_000L, 0, null), new Basket(2_000, List.of(), 3_000L))).isEqualTo(3_000);
        assertThat(PromotionRules.refusal(PromotionStatus.ACTIVE, free, 30_000, 0, 0, 0, 0, PromotionRulesTest.DURING)).isEqualTo("PROMO_NO_DELIVERY_FEE");
        assertThat(PromotionRules.refusal(PromotionStatus.ACTIVE, free, 19_000, 0, 0, 0, 0, PromotionRulesTest.DURING)).isEqualTo("PROMO_MIN_ORDER");
    }

    @Test
    void eachKindNeedsItsOwnTermsAndDishesFreezeOnceLive() {
        assertThat(PromotionRules.invalid(PromotionRules.normalise(kind(DiscountKind.BUY_X_GET_Y, null, 0, null))))
                .containsExactly("BUY_X_GET_Y_NEEDS_DISHES_AND_QUANTITIES_ONLY");
        assertThat(PromotionRules.invalid(PromotionRules.normalise(kind(DiscountKind.BUY_X_GET_Y, null, 0, new PromotionDishes(List.of(DISH), 2, 1)))))
                .isEmpty();
        assertThat(PromotionRules.invalid(PromotionRules.normalise(kind(DiscountKind.FREE_DELIVERY, null, 0, null))))
                .containsExactly("FREE_DELIVERY_NEEDS_A_CAP_AND_NO_AMOUNT_OR_DISHES");
        assertThat(PromotionRules.invalid(PromotionRules.normalise(kind(DiscountKind.FREE_DELIVERY, 5_000L, 0, new PromotionDishes(List.of(), 1, null)))))
                .containsExactly("QUANTITIES_ONLY_FOR_BUY_X_GET_Y");
        NewPromotion before = PromotionRules.normalise(PromotionRulesTest.percent(10, null, 0));
        assertThat(PromotionRules.frozenChanges(before, PromotionRules.normalise(PromotionRulesTest.percent(10, null, 0)))).isEmpty();
        NewPromotion dishOnly = new NewPromotion(before.name(), before.title(), before.description(), before.code(), before.discountKind(),
                before.percentOff(), before.flatPaise(), before.maxDiscountPaise(), before.minOrderPaise(), before.kitchenIds(), before.fundedBy(),
                before.perPersonLimit(), before.totalBudgetPaise(), before.maxRedemptions(), before.startsAt(), before.endsAt(), before.listed(),
                before.eligibility(), new PromotionDishes(List.of(DISH), null, null));
        assertThat(PromotionRules.frozenChanges(before, PromotionRules.normalise(dishOnly))).containsExactly("dishes");
    }
}
