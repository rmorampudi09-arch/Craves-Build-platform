import {formatPrice} from '../../../shared/format/rupees';
import {PAYMENT_METHODS, type CheckoutPromotionRequest, type PaymentMethod} from '../../checkout/domain/checkoutTypes';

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
  /** 0 on a usable coupon whose saving is not known yet: free delivery, or one that waits for a way to pay. */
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
  | {mode: 'PICKED'; coupon: CartCoupon; payWith?: PaymentMethod}
  | {mode: 'NONE'};

export const COUPON_CODE_PATTERN = /^[A-Z0-9]{4,20}$/;

export function normalizeCouponCode(typed: string): string {
  return typed.replace(/\s+/g, '').toUpperCase();
}

export function rupees(paise: number): string {
  return formatPrice(paise / 100);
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

export const PAY_LABELS: Record<PaymentMethod, string> = {UPI: 'UPI', CARD: 'Card', NETBANKING: 'Net banking', WALLET: 'Wallet'};

/**
 * The ways to pay a coupon is for; empty when any will do. Also empty for a coupon for one UPI app or card
 * network: checkout cannot promise that, so such a coupon stays locked.
 */
export function payWays(offer: CouponOffer): PaymentMethod[] {
  if (offer.upiApps?.length || offer.cardNetworks?.length) return [];
  return PAYMENT_METHODS.filter(method => offer.paymentMethods?.includes(method));
}

/** "You save ₹50", or what the coupon does while its saving is not known yet. */
export function savingText(coupon: CartCoupon): string {
  if (coupon.discountPaise > 0) return `You save ${rupees(coupon.discountPaise)}`;
  return `${discountLine(coupon.offer)}, ${payWays(coupon.offer).length ? '' : 'taken off '}${whenTakenOff(coupon.offer)}`;
}

/** When a saving that is not known yet comes off. */
export function whenTakenOff(offer: CouponOffer): string {
  return payWays(offer).length ? `when you pay with ${paymentWords(offer)}` : 'at checkout';
}

/** One short line of terms under a coupon: discount and minimum order. */
export function termsLine(offer: CouponOffer): string {
  const minimum = offer.minOrderPaise > 0 ? ` · orders above ${rupees(offer.minOrderPaise)}` : '';
  return `${discountLine(offer)}${minimum}`;
}

const UPI_APP_NAMES: Record<string, string> = {PHONEPE: 'PhonePe', GPAY: 'Google Pay', GOOGLEPAY: 'Google Pay', PAYTM: 'Paytm', BHIM: 'BHIM', CRED: 'CRED'};

export function paymentWords(offer: CouponOffer): string {
  if (offer.upiApps.length) return `${offer.upiApps.map(app => UPI_APP_NAMES[app] ?? app.charAt(0) + app.slice(1).toLowerCase()).join(' or ')} UPI`;
  if (offer.cardNetworks.length) return `${offer.cardNetworks.join(' or ')} cards`;
  const ways = payWays(offer);
  return ways.length ? ways.map(way => way === 'UPI' ? 'UPI' : PAY_LABELS[way].toLowerCase()).join(' or ') : 'some payments';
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
      return 'Only in some areas. Choose a delivery address with a pincode';
    case 'PROMO_NOT_IN_YOUR_AREA':
      return 'Not available at your delivery address';
    case 'PROMO_PAYMENT_NEEDED':
    case 'PROMO_NOT_FOR_THIS_PAYMENT':
      // Refused although its way to pay was chosen: it is for the cards of one bank.
      return payWays(offer).length
        ? 'Only for the cards of some banks. It can’t be used in the app yet'
        : `Only when paying with ${paymentWords(offer)}. It can’t be used in the app yet`;
    case 'PROMO_NO_DELIVERY_FEE':
      return 'This order has no delivery fee to take off';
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
  const id = choice.mode === 'PICKED' ? choice.coupon.offer.id : coupons.bestPromotionId;
  const found = coupons.offers.find(coupon => coupon.offer.id === id);
  if (found?.state !== 'APPLICABLE') return null;
  return found.discountPaise > 0 || found.offer.discountKind === 'FREE_DELIVERY' || payWays(found.offer).length ? found : null;
}

/** The picked coupon when it no longer works on this cart (show why, then fall back). */
export function couponDropped(coupons: CartCoupons | null, choice: CouponChoice): CartCoupon | null {
  if (!coupons || choice.mode !== 'PICKED') return null;
  const found = coupons.offers.find(coupon => coupon.offer.id === choice.coupon.offer.id);
  if (!found) return {...choice.coupon, state: 'LOCKED', discountPaise: 0, addMorePaise: 0, lockedReason: null};
  return found.state !== 'APPLICABLE' ? found : null;
}

/** What a dropped coupon needs, in one sentence. */
export function droppedText(coupon: CartCoupon): string {
  const name = coupon.offer.code ?? coupon.offer.title;
  if (coupon.state === 'ADD_MORE') {
    return `${name} was removed. Add ${rupees(coupon.addMorePaise)} more to use it again.`;
  }
  return `${name} was removed. ${lockedReasonText(coupon)}.`;
}

/** The checkout request's promotion: the coupon's code, or {} for an offer that needs none, and the chosen way to pay. */
export function checkoutPromotion(coupon: CartCoupon | null, payWith?: PaymentMethod): CheckoutPromotionRequest | undefined {
  if (!coupon) return undefined;
  return {...(coupon.offer.code ? {code: coupon.offer.code} : {}), ...(payWith ? {paymentMethod: payWith} : {})};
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

const REFUSED: Record<string, string> = {
  PROMO_PINCODE_NEEDED: 'This coupon needs a delivery address with a pincode',
  PROMO_NOT_IN_YOUR_AREA: 'This coupon is not available at your delivery address',
  PROMO_NO_DELIVERY_FEE: 'This order has no delivery fee to take off',
  PROMO_DELIVERY_FEE_CHANGED: 'The delivery fee changed',
  PROMO_PAYMENT_NEEDED: 'This coupon is only for some ways to pay',
  PROMO_NOT_FOR_THIS_PAYMENT: 'This coupon is not for the way to pay you chose',
  PROMO_PAYMENT_NOT_SUPPORTED: 'This coupon can’t be used in the app yet',
  PROMO_PERSON_LIMIT: 'You have already used this coupon',
  PROMO_EXHAUSTED: 'This coupon has run out',
  PROMO_MIN_ORDER: 'Your order is below the minimum for this coupon',
};

const TEMPORARY = new Set(['PROMOTIONS_BUSY', 'PROMOTIONS_UNAVAILABLE', 'PROMOTION_CONTEXT_MISMATCH', 'PROMOTION_PRICE_CHANGED']);

/** The server asks to try again: the coupon stays on the cart, or the next try would charge the full price. */
export function couponRefusalIsTemporary(code: string): boolean {
  return TEMPORARY.has(code);
}

/** What a checkout refusal of the coupon says, by order-service / promotions error code. */
export function checkoutCouponRefusal(code: string): string | null {
  if (code === 'PROMOTIONS_NOT_ENABLED' || code === 'PROMOTION_UNAVAILABLE') {
    return 'Coupons are paused right now. Checkout again to continue without one.';
  }
  if (couponRefusalIsTemporary(code)) {
    return 'Your coupon could not be checked just now. Please try again, or remove the coupon to continue without it.';
  }
  if (code.startsWith('PROMO')) {
    return `${REFUSED[code] ?? 'This coupon could not be used for this order'}, so it was removed. Checkout again to continue without it.`;
  }
  return null;
}
