/** Coupons screen model: the server's cart offers (advanced-features-service M28c) in the customer's words. */

export type CouponOfferState = 'APPLICABLE' | 'ADD_MORE' | 'LOCKED';
export type CouponDiscountKind = 'PERCENT' | 'FLAT' | 'BUY_X_GET_Y' | 'FREE_DELIVERY';

export interface CouponOffer {
  id: string;
  title: string;
  description: string | null;
  /** null: an offer that applies by itself, without a code. */
  code: string | null;
  discountKind: CouponDiscountKind;
  percentOff: number | null;
  flatPaise: number | null;
  maxDiscountPaise: number | null;
  minOrderPaise: number;
  endsAt: string | null;
  newCustomersOnly: boolean;
  daysOfWeek: string[];
  fromTimeIst: string | null;
  untilTimeIst: string | null;
  buyQuantity: number | null;
  freeQuantity: number | null;
  paymentMethods: string[];
  upiApps: string[];
  cardNetworks: string[];
}

export interface CartCoupon {
  offer: CouponOffer;
  state: CouponOfferState;
  discountPaise: number;
  addMorePaise: number;
  lockedReason: string | null;
}

export interface CartCoupons {
  subtotalPaise: number;
  bestPromotionId: string | null;
  offers: CartCoupon[];
}

/** AUTO: Craves keeps the best applicable coupon on; PICKED: the customer chose one; NONE: the customer removed it. */
export type CouponChoice =
  | {mode: 'AUTO'}
  | {mode: 'PICKED'; promotionId: string}
  | {mode: 'NONE'};

export const COUPON_CODE_PATTERN = /^[A-Z0-9]{4,20}$/;

export function normalizeCouponCode(typed: string): string {
  return typed.replace(/\s+/g, '').toUpperCase();
}

function groupIndian(whole: number): string {
  const digits = String(whole);
  if (digits.length <= 3) return digits;
  const head = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${head},${digits.slice(-3)}`;
}

export function rupees(paise: number): string {
  const whole = Math.floor(paise / 100);
  const rest = paise % 100;
  return `₹${groupIndian(whole)}${rest ? `.${String(rest).padStart(2, '0')}` : ''}`;
}

const DAY_NAMES: Record<string, string> = {
  MONDAY: 'Mon', TUESDAY: 'Tue', WEDNESDAY: 'Wed', THURSDAY: 'Thu',
  FRIDAY: 'Fri', SATURDAY: 'Sat', SUNDAY: 'Sun',
};

function clock(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  const suffix = h < 12 ? 'am' : 'pm';
  const hour = h % 12 === 0 ? 12 : h % 12;
  return m ? `${hour}:${String(m).padStart(2, '0')} ${suffix}` : `${hour} ${suffix}`;
}

export function discountLine(offer: CouponOffer): string {
  const cap = offer.maxDiscountPaise ? `, up to ${rupees(offer.maxDiscountPaise)}` : '';
  switch (offer.discountKind) {
    case 'PERCENT':
      return `${offer.percentOff ?? 0}% off${cap}`;
    case 'FLAT':
      return `${rupees(offer.flatPaise ?? 0)} off`;
    case 'BUY_X_GET_Y':
      return `Buy ${offer.buyQuantity ?? 1}, get ${offer.freeQuantity ?? 1} free`;
    case 'FREE_DELIVERY':
      return `Free delivery${cap}`;
  }
}

/** One short line of terms under a coupon: discount and minimum order. */
export function termsLine(offer: CouponOffer): string {
  const minimum = offer.minOrderPaise > 0 ? ` · orders above ${rupees(offer.minOrderPaise)}` : '';
  return `${discountLine(offer)}${minimum}`;
}

const UPI_APP_NAMES: Record<string, string> = {PHONEPE: 'PhonePe', GPAY: 'Google Pay', GOOGLEPAY: 'Google Pay', PAYTM: 'Paytm', BHIM: 'BHIM', CRED: 'CRED'};

function paymentWords(offer: CouponOffer): string {
  if (offer.upiApps.length) return `${offer.upiApps.map(app => UPI_APP_NAMES[app] ?? app.charAt(0) + app.slice(1).toLowerCase()).join(' or ')} UPI`;
  if (offer.cardNetworks.length) return `${offer.cardNetworks.join(' or ')} cards`;
  if (offer.paymentMethods.length) return offer.paymentMethods.map(method => method === 'UPI' ? 'UPI' : method.toLowerCase()).join(' or ');
  return 'some payments';
}

/** Why a coupon can't be used on this order, in plain words (lockedReason is the server's error code). */
export function lockedReasonText(coupon: CartCoupon): string {
  const {offer} = coupon;
  switch (coupon.lockedReason) {
    case 'PROMO_NOT_FOR_THESE_DISHES':
      return 'Not for the dishes in your cart';
    case 'PROMO_PERSON_LIMIT':
      return 'You have already used this coupon';
    case 'PROMO_DAILY_LIMIT':
      return 'Already used today. Try again tomorrow';
    case 'PROMO_EXHAUSTED':
      return 'This coupon has run out';
    case 'PROMO_CODE_USED':
      return 'This code has already been used';
    case 'PROMO_NOT_NOW':
      return offer.fromTimeIst && offer.untilTimeIst
        ? `Works ${clock(offer.fromTimeIst)} – ${clock(offer.untilTimeIst)} only`
        : 'Not at this time of day';
    case 'PROMO_NOT_TODAY':
      return offer.daysOfWeek.length
        ? `Works on ${offer.daysOfWeek.map(day => DAY_NAMES[day] ?? day).join(', ')} only`
        : 'Not today';
    case 'PROMO_NEW_CUSTOMERS_ONLY':
      return 'For your first Craves order only';
    case 'PROMO_NOT_FOR_YOU':
      return 'Not for your account';
    case 'PROMO_PINCODE_NEEDED':
    case 'PROMO_NOT_IN_YOUR_AREA':
      return 'Only in some areas, not in the app yet';
    case 'PROMO_PAYMENT_NEEDED':
    case 'PROMO_NOT_FOR_THIS_PAYMENT':
      return `Only when paying with ${paymentWords(offer)}, not in the app yet`;
    case 'PROMO_NO_DELIVERY_FEE':
      return 'Free delivery coupons are not in the app yet';
    case 'PROMO_ADD_MORE_ITEMS':
      return `Add more of these dishes: buy ${offer.buyQuantity ?? 1}, get ${offer.freeQuantity ?? 1} free`;
    case 'PROMO_CHECK_UNAVAILABLE':
      return 'Could not be checked right now. Try again';
    default:
      return 'Cannot be used right now';
  }
}

/** The coupon on this order now, or null. A picked coupon that stopped working is dropped (see couponDropped). */
export function appliedCoupon(coupons: CartCoupons | null, choice: CouponChoice): CartCoupon | null {
  if (!coupons || choice.mode === 'NONE') return null;
  const id = choice.mode === 'PICKED' ? choice.promotionId : coupons.bestPromotionId;
  const found = coupons.offers.find(coupon => coupon.offer.id === id);
  return found && found.state === 'APPLICABLE' && found.discountPaise > 0 ? found : null;
}

/** The picked coupon when it no longer works on this cart (show why, then fall back). */
export function couponDropped(coupons: CartCoupons | null, choice: CouponChoice): CartCoupon | null {
  if (!coupons || choice.mode !== 'PICKED') return null;
  const found = coupons.offers.find(coupon => coupon.offer.id === choice.promotionId);
  return found && found.state !== 'APPLICABLE' ? found : null;
}

/** What a dropped coupon needs, in one sentence. */
export function droppedText(coupon: CartCoupon): string {
  const name = coupon.offer.code ?? coupon.offer.title;
  if (coupon.state === 'ADD_MORE') {
    return `${name} was removed. Add ${rupees(coupon.addMorePaise)} more to use it again.`;
  }
  return `${name} was removed. ${lockedReasonText(coupon)}.`;
}

/** The checkout request's promotion: the coupon's code, or {} for an offer that needs none. */
export function checkoutPromotion(coupon: CartCoupon | null): {code?: string} | undefined {
  if (!coupon) return undefined;
  return coupon.offer.code ? {code: coupon.offer.code} : {};
}

/** Screen groups, in the server's order (biggest saving first, nearest to unlock first). */
export function groupCoupons(coupons: CartCoupons | null) {
  const offers = coupons?.offers ?? [];
  return {
    best: offers.filter(coupon => coupon.state === 'APPLICABLE'),
    addMore: offers.filter(coupon => coupon.state === 'ADD_MORE'),
    locked: offers.filter(coupon => coupon.state === 'LOCKED'),
  };
}

/** What a checkout refusal of the coupon says, by order-service / promotions error code. */
export function checkoutCouponRefusal(code: string): string | null {
  if (code === 'PROMOTIONS_NOT_ENABLED' || code === 'PROMOTION_UNAVAILABLE') {
    return 'Coupons are paused right now. Checkout again to continue without one.';
  }
  if (code === 'PROMOTIONS_BUSY') return 'Coupons are busy right now. Please try again in a moment.';
  if (code.startsWith('PROMO')) {
    return 'This coupon could not be used for this order, so it was removed. Checkout again to continue without it.';
  }
  return null;
}
