import {
  appliedCoupon,
  checkoutCouponRefusal,
  checkoutPromotion,
  couponDropped,
  droppedText,
  lockedReasonText,
  rupees,
  termsLine,
  type CartCoupon,
  type CartCoupons,
  type CouponOffer,
} from './couponModel';

const offer = (over: Partial<CouponOffer> = {}): CouponOffer => ({
  id: 'p1', title: '₹50 off your first order', description: null, code: 'WELCOME50',
  discountKind: 'FLAT', percentOff: null, flatPaise: 5000, maxDiscountPaise: null, minOrderPaise: 29900,
  endsAt: null, newCustomersOnly: true, daysOfWeek: [], fromTimeIst: null, untilTimeIst: null,
  buyQuantity: null, freeQuantity: null, paymentMethods: [], upiApps: [], cardNetworks: [], ...over,
});
const coupon = (over: Partial<CartCoupon> = {}): CartCoupon => ({
  offer: offer(), state: 'APPLICABLE', discountPaise: 5000, addMorePaise: 0, lockedReason: null, ...over,
});

describe('couponModel', () => {
  it('formats rupees the Indian way', () => {
    expect(rupees(5000)).toBe('₹50');
    expect(rupees(1000000)).toBe('₹10,000');
    expect(rupees(12345678)).toBe('₹1,23,456.78');
  });

  it('writes the terms line', () => {
    expect(termsLine(offer())).toBe('₹50 off · orders above ₹299');
    expect(termsLine(offer({discountKind: 'PERCENT', percentOff: 20, flatPaise: null, maxDiscountPaise: 4000, minOrderPaise: 0}))).toBe('20% off, up to ₹40');
  });

  it('keeps the best coupon on automatically, a picked one, or none', () => {
    const second = coupon({offer: offer({id: 'p2', code: 'SAI20'}), discountPaise: 4000});
    const coupons: CartCoupons = {subtotalPaise: 42000, bestPromotionId: 'p1', offers: [coupon(), second]};
    expect(appliedCoupon(coupons, {mode: 'AUTO'})?.offer.id).toBe('p1');
    expect(appliedCoupon(coupons, {mode: 'PICKED', coupon: second})?.offer.id).toBe('p2');
    expect(appliedCoupon(coupons, {mode: 'NONE'})).toBeNull();
    expect(appliedCoupon(null, {mode: 'AUTO'})).toBeNull();
  });

  it('drops a picked coupon that stopped working and says why', () => {
    const short = coupon({state: 'ADD_MORE', discountPaise: 4000, addMorePaise: 2000, offer: offer({code: 'SAI20'})});
    const coupons: CartCoupons = {subtotalPaise: 18000, bestPromotionId: null, offers: [short]};
    const choice = {mode: 'PICKED', coupon: short} as const;
    expect(appliedCoupon(coupons, choice)).toBeNull();
    expect(droppedText(couponDropped(coupons, choice)!)).toBe('SAI20 was removed. Add ₹20 more to use it again.');
  });

  it('explains locked coupons in plain words', () => {
    expect(lockedReasonText(coupon({state: 'LOCKED', lockedReason: 'PROMO_NOT_NOW', offer: offer({fromTimeIst: '15:00', untilTimeIst: '18:00'})}))).toBe('Works 3 pm – 6 pm only');
    expect(lockedReasonText(coupon({state: 'LOCKED', lockedReason: 'PROMO_PAYMENT_NEEDED', offer: offer({paymentMethods: ['UPI'], upiApps: ['PHONEPE']})}))).toBe('Only when paying with PhonePe UPI. It can’t be used in the app yet');
    expect(lockedReasonText(coupon({state: 'LOCKED', lockedReason: 'PROMO_NOT_IN_YOUR_AREA'}))).toBe('Not available at your delivery address');
    expect(lockedReasonText(coupon({state: 'LOCKED', lockedReason: 'SOMETHING_NEW'}))).toBe('Cannot be used right now');
  });

  it('sends the code, or an empty promotion for an offer without one', () => {
    expect(checkoutPromotion(coupon())).toEqual({code: 'WELCOME50'});
    expect(checkoutPromotion(coupon({offer: offer({code: null})}))).toEqual({});
    expect(checkoutPromotion(null)).toBeUndefined();
  });

  it('maps checkout refusals of a coupon, and leaves other errors alone', () => {
    expect(checkoutCouponRefusal('PROMOTIONS_NOT_ENABLED')).toContain('paused');
    expect(checkoutCouponRefusal('PROMOTIONS_UNAVAILABLE')).toContain('try again, or remove the coupon');
    expect(checkoutCouponRefusal('PROMO_NEW_CODE')).toBe('This coupon could not be used for this order, so it was removed. Checkout again to continue without it.');
    expect(checkoutCouponRefusal('PROMO_NOT_IN_YOUR_AREA')).toContain('not available at your delivery address, so it was removed');
    expect(checkoutCouponRefusal('PROMO_PAYMENT_NOT_SUPPORTED')).toContain('can’t be used in the app yet');
    expect(checkoutCouponRefusal('CHECKOUT_CART_CHANGED')).toBeNull();
  });
});
