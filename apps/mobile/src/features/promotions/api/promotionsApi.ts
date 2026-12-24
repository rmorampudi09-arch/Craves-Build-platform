import {httpClient} from '../../../core/http/httpClient';
import type {PaymentMethod} from '../../checkout/domain/checkoutTypes';
import {
  payWays,
  type CartCoupon,
  type CartCoupons,
  type CouponDiscountKind,
  type CouponOffer,
  type CouponOfferState,
} from '../domain/couponModel';

export interface CouponCartItem {
  menuItemId: string;
  quantity: number;
}

const KINDS = new Set<CouponDiscountKind>(['PERCENT', 'FLAT', 'BUY_X_GET_Y', 'FREE_DELIVERY']);
const STATES = new Set<CouponOfferState>(['APPLICABLE', 'ADD_MORE', 'LOCKED']);

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}
function text(value: unknown, max = 300): string | null {
  return typeof value === 'string' && value.trim() && value.length <= max ? value.trim() : null;
}
function int(value: unknown): number | null {
  const parsed = typeof value === 'string' ? Number(value) : value;
  return typeof parsed === 'number' && Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}
function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function parseOffer(value: unknown): CouponOffer | null {
  const raw = record(value);
  const id = text(raw?.id, 64);
  const title = text(raw?.title, 80);
  const kind = raw?.discountKind as CouponDiscountKind;
  if (!raw || !id || !title || !KINDS.has(kind)) return null;
  return {
    id,
    title,
    description: text(raw.description),
    code: text(raw.code, 40),
    discountKind: kind,
    percentOff: int(raw.percentOff),
    flatPaise: int(raw.flatPaise),
    maxDiscountPaise: int(raw.maxDiscountPaise),
    minOrderPaise: int(raw.minOrderPaise) ?? 0,
    endsAt: text(raw.endsAt, 40),
    newCustomersOnly: raw.newCustomersOnly === true,
    daysOfWeek: strings(raw.daysOfWeek),
    fromTimeIst: text(raw.fromTimeIst, 5),
    untilTimeIst: text(raw.untilTimeIst, 5),
    buyQuantity: int(raw.buyQuantity),
    freeQuantity: int(raw.freeQuantity),
    paymentMethods: strings(raw.paymentMethods),
    upiApps: strings(raw.upiApps),
    cardNetworks: strings(raw.cardNetworks),
  };
}

function parseCartCoupon(value: unknown, subtotalPaise: number, payWith?: PaymentMethod): CartCoupon | null {
  const raw = record(value);
  const offer = parseOffer(raw?.offer);
  const state = raw?.state as CouponOfferState;
  if (!raw || !offer || !STATES.has(state)) return null;
  const lockedReason = text(raw.lockedReason, 60);
  // The cart sends no delivery fee (it is set when the bill is made), so for the server there is nothing to take off yet.
  const feeUnknown = offer.discountKind === 'FREE_DELIVERY' && lockedReason === 'PROMO_NO_DELIVERY_FEE';
  // Picking the coupon also chooses one of its ways to pay; refused with one of them already sent, it cannot be used.
  const ways = payWays(offer);
  const wayUnknown = (lockedReason === 'PROMO_PAYMENT_NEEDED' || lockedReason === 'PROMO_NOT_FOR_THIS_PAYMENT')
    && ways.length > 0 && !(payWith && ways.includes(payWith));
  if (feeUnknown || wayUnknown) {
    // These answers also hide a minimum order the cart does not reach yet.
    const addMorePaise = Math.max(0, offer.minOrderPaise - subtotalPaise);
    return {offer, state: addMorePaise ? 'ADD_MORE' : 'APPLICABLE', discountPaise: 0, addMorePaise, lockedReason: null};
  }
  return {offer, state, discountPaise: int(raw.discountPaise) ?? 0, addMorePaise: int(raw.addMorePaise) ?? 0, lockedReason};
}

export function parseCartCoupons(value: unknown, payWith?: PaymentMethod): CartCoupons | null {
  const raw = record(value);
  if (!raw || !Array.isArray(raw.offers)) return null;
  const subtotalPaise = int(raw.subtotalPaise) ?? 0;
  return {
    subtotalPaise,
    bestPromotionId: text(raw.bestPromotionId, 64),
    // An offer this build cannot read is left out rather than failing the screen.
    offers: raw.offers.map(offer => parseCartCoupon(offer, subtotalPaise, payWith)).filter((coupon): coupon is CartCoupon => coupon !== null),
  };
}

export const promotionsApi = {
  /**
   * Every coupon this customer could see for this cart, with its state. Read-only: nothing is held.
   * payWith: the way to pay chosen for a coupon that is limited to some.
   */
  async cartOffers(
    items: CouponCartItem[],
    {code, pincode, payWith}: {code?: string; pincode?: string; payWith?: PaymentMethod} = {},
  ): Promise<CartCoupons> {
    const response = await httpClient.post<unknown>('/api/v1/advanced/promotions/cart-offers', {
      items: items.slice(0, 50),
      ...(code ? {code} : {}),
      ...(pincode ? {deliveryPincode: pincode} : {}),
      ...(payWith ? {payment: {method: payWith}} : {}),
    });
    const parsed = parseCartCoupons(response, payWith);
    if (!parsed) throw new Error('Coupons could not be read.');
    return parsed;
  },
};
