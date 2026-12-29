import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {AppApiError} from '../../core/http/apiError';
import {promotionsApi, type CouponCartItem} from './api/promotionsApi';
import type {CartCoupon, CartCoupons, CouponOffer} from './domain/couponModel';
import {useCartCoupons} from './useCartCoupons';

jest.mock('../customerAddresses/query/customerAddressQueries', () => ({useCustomerAddressesQuery: () => ({addresses: []})}));

const coupon = (id: string, code: string, discountPaise = 5000): CartCoupon => ({
  offer: {id, title: code, code, discountKind: 'FLAT', flatPaise: discountPaise, minOrderPaise: 0} as CouponOffer,
  state: 'APPLICABLE', discountPaise, addMorePaise: 0, lockedReason: null,
});
const listed = coupon('p1', 'FIRST10');
const hidden = coupon('p2', 'FRIENDS50', 9000);
const answer = (...offers: CartCoupon[]): CartCoupons => ({subtotalPaise: 40000, bestPromotionId: offers[0]?.offer.id ?? null, offers});
const items = (quantity: number): CouponCartItem[] => [{menuItemId: 'dish', quantity}];

describe('useCartCoupons', () => {
  let hook: ReturnType<typeof useCartCoupons>;
  let tree: renderer.ReactTestRenderer;
  const Probe = ({cart}: {cart: CouponCartItem[]}) => {
    hook = useCartCoupons(cart, true, null);
    return null;
  };
  const show = (cart: CouponCartItem[]) => act(async () => {
    if (tree) tree.update(<Probe cart={cart} />);
    else tree = renderer.create(<Probe cart={cart} />);
  });
  let offers: jest.SpyInstance;
  beforeEach(async () => {
    tree = undefined as never;
    // The server lists a hidden coupon only when its code is sent.
    offers = jest.spyOn(promotionsApi, 'cartOffers').mockImplementation(async (_items, {code} = {}) =>
      code === 'FRIENDS50' ? answer(hidden, listed) : {...answer(listed)});
    await show(items(1));
  });
  afterEach(() => {
    act(() => tree.unmount());
    jest.restoreAllMocks();
  });

  it('keeps a typed coupon that is hidden from the list, also when the cart changes', async () => {
    const typed = (await hook.tryCode('FRIENDS50')).offers[0];
    await act(async () => hook.pick(typed));
    expect(hook.applied?.offer.code).toBe('FRIENDS50');
    await show(items(2));
    expect(hook.applied?.offer.code).toBe('FRIENDS50');
    expect(hook.dropped).toBeNull();
  });

  it('keeps the picked coupon when the list cannot be loaded', async () => {
    await act(async () => hook.pick(hidden));
    offers.mockRejectedValue(new Error('offline'));
    await show(items(2));
    expect(hook.applied?.offer.code).toBe('FRIENDS50');
  });

  it('says so when the picked code no longer exists, and keeps the list', async () => {
    await act(async () => hook.pick(hidden));
    offers.mockImplementation(async (_items, {code} = {}) => {
      if (code) throw new AppApiError('PROMO_CODE_UNKNOWN', 'Unknown code', 404);
      return answer(listed);
    });
    await show(items(2));
    expect(hook.applied).toBeNull();
    expect(hook.dropped?.offer.code).toBe('FRIENDS50');
    expect(hook.coupons?.offers).toHaveLength(1);
  });
});
