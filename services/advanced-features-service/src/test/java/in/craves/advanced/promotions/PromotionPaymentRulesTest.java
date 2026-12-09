package in.craves.advanced.promotions;

import static org.assertj.core.api.Assertions.assertThat;

import in.craves.advanced.promotions.PromotionsDtos.CardNetwork;
import in.craves.advanced.promotions.PromotionsDtos.PaymentMethod;
import in.craves.advanced.promotions.PromotionsDtos.PromotionPayment;
import in.craves.advanced.promotions.PromotionsDtos.PromotionPaymentChoice;
import java.util.List;
import org.junit.jupiter.api.Test;

/** M28e: offers limited to a payment method, UPI app, card network or bank BIN range. */
class PromotionPaymentRulesTest {
    @Test
    void anyPaymentNeverAsksAndOmittedTermsMeanAny() {
        assertThat(PromotionRules.payment(null)).isEqualTo(PromotionPayment.ANY);
        assertThat(PromotionRules.paymentRefusal(PromotionPayment.ANY, null)).isNull();
        assertThat(PromotionRules.payment(new PromotionPayment(null, List.of("gpay", "PHONEPE", "GPAY"), null, null)).upiApps())
                .containsExactly("GPAY", "PHONEPE");
    }

    @Test
    void upiAppsCardNetworksAndBinRangesLimitWhoGetsIt() {
        PromotionPayment phonePe = PromotionRules.payment(new PromotionPayment(List.of(PaymentMethod.UPI), List.of("PHONEPE"), null, null));
        assertThat(PromotionRules.paymentRefusal(phonePe, null)).isEqualTo("PROMO_PAYMENT_NEEDED");
        assertThat(PromotionRules.paymentRefusal(phonePe, new PromotionPaymentChoice(PaymentMethod.UPI, "phonepe", null, null))).isNull();
        assertThat(PromotionRules.paymentRefusal(phonePe, new PromotionPaymentChoice(PaymentMethod.UPI, "GPAY", null, null))).isEqualTo("PROMO_NOT_FOR_THIS_PAYMENT");
        assertThat(PromotionRules.paymentRefusal(phonePe, new PromotionPaymentChoice(PaymentMethod.UPI, null, null, null))).isEqualTo("PROMO_NOT_FOR_THIS_PAYMENT");
        assertThat(PromotionRules.paymentRefusal(phonePe, new PromotionPaymentChoice(PaymentMethod.CARD, null, CardNetwork.VISA, "411111")))
                .isEqualTo("PROMO_NOT_FOR_THIS_PAYMENT");

        PromotionPayment bankCards = PromotionRules.payment(new PromotionPayment(List.of(PaymentMethod.CARD), null, List.of(CardNetwork.VISA), List.of("4386")));
        assertThat(PromotionRules.paymentRefusal(bankCards, new PromotionPaymentChoice(PaymentMethod.CARD, null, CardNetwork.VISA, "43861234"))).isNull();
        assertThat(PromotionRules.paymentRefusal(bankCards, new PromotionPaymentChoice(PaymentMethod.CARD, null, CardNetwork.VISA, "411111")))
                .isEqualTo("PROMO_NOT_FOR_THIS_PAYMENT");
        assertThat(PromotionRules.paymentRefusal(bankCards, new PromotionPaymentChoice(PaymentMethod.CARD, null, CardNetwork.RUPAY, "438612")))
                .isEqualTo("PROMO_NOT_FOR_THIS_PAYMENT");
        assertThat(PromotionRules.paymentRefusal(bankCards, new PromotionPaymentChoice(PaymentMethod.CARD, null, CardNetwork.VISA, null)))
                .isEqualTo("PROMO_NOT_FOR_THIS_PAYMENT");
    }

    @Test
    void termsMustFitTheMethodsAndFreezeOnceLive() {
        var base = PromotionRulesTest.percent(10, null, 0);
        var upiAppsOnCards = copy(base, new PromotionPayment(List.of(PaymentMethod.CARD), List.of("GPAY"), null, null));
        assertThat(PromotionRules.invalid(PromotionRules.normalise(upiAppsOnCards))).containsExactly("UPI_APPS_NEED_UPI");
        var cardsOnUpi = copy(base, new PromotionPayment(List.of(PaymentMethod.UPI), null, null, List.of("4386")));
        assertThat(PromotionRules.invalid(PromotionRules.normalise(cardsOnUpi))).containsExactly("CARD_TERMS_NEED_CARD");
        assertThat(PromotionRules.invalid(PromotionRules.normalise(copy(base, new PromotionPayment(null, null, null, List.of("4386"))))))
                .containsExactly("CARD_TERMS_NEED_CARD");
        assertThat(PromotionRules.invalid(PromotionRules.normalise(copy(base, new PromotionPayment(null, List.of("GPAY"), null, null)))))
                .containsExactly("UPI_APPS_NEED_UPI");
        var before = PromotionRules.normalise(base);
        assertThat(PromotionRules.frozenChanges(before, PromotionRules.normalise(copy(base, new PromotionPayment(List.of(PaymentMethod.UPI), null, null, null)))))
                .containsExactly("payment");
    }

    static PromotionsDtos.NewPromotion copy(PromotionsDtos.NewPromotion t, PromotionPayment payment) {
        return new PromotionsDtos.NewPromotion(t.name(), t.title(), t.description(), t.code(), t.discountKind(), t.percentOff(), t.flatPaise(),
                t.maxDiscountPaise(), t.minOrderPaise(), t.kitchenIds(), t.fundedBy(), t.perPersonLimit(), t.totalBudgetPaise(), t.maxRedemptions(),
                t.startsAt(), t.endsAt(), t.listed(), t.eligibility(), t.dishes(), payment);
    }
}
