import {httpClient} from '../../../core/http/httpClient';
import type {
  CartCoupon,
  CartCoupons,
  CouponDiscountKind,
  CouponOffer,
  CouponOfferState,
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

function parseCartCoupon(value: unknown): CartCoupon | null {
  const raw = record(value);
  const offer = parseOffer(raw?.offer);
  const state = raw?.state as CouponOfferState;
  if (!raw || !offer || !STATES.has(state)) return null;
  return {
    offer,
    state,
    discountPaise: int(raw.discountPaise) ?? 0,
    addMorePaise: int(raw.addMorePaise) ?? 0,
    lockedReason: text(raw.lockedReason, 60),
  };
}

export function parseCartCoupons(value: unknown): CartCoupons | null {
  const raw = record(value);
  if (!raw || !Array.isArray(raw.offers)) return null;
  return {
    subtotalPaise: int(raw.subtotalPaise) ?? 0,
    bestPromotionId: text(raw.bestPromotionId, 64),
    // An offer this build cannot read is left out rather than failing the screen.
    offers: raw.offers.map(parseCartCoupon).filter((coupon): coupon is CartCoupon => coupon !== null),
  };
}

export const promotionsApi = {
  /**
   * Every coupon this customer could see for this cart, with its state. Read-only: nothing is held.
   * No pincode, fee or payment is sent on purpose: checkout cannot honour area, free-delivery or
   * payment coupons yet, so the server shows those as locked instead of applicable.
   */
  async cartOffers(items: CouponCartItem[], code?: string): Promise<CartCoupons> {
    const response = await httpClient.post<unknown>('/api/v1/advanced/promotions/cart-offers', {
      items: items.slice(0, 50),
      ...(code ? {code} : {}),
    });
    const parsed = parseCartCoupons(response);
    if (!parsed) throw new Error('Coupons could not be read.');
    return parsed;
  },
};
