import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {AppApiError} from '../../core/http/apiError';
import type {PaymentMethod} from '../checkout/domain/checkoutTypes';
import {useCustomerAddressesQuery} from '../customerAddresses/query/customerAddressQueries';
import {promotionsApi, type CouponCartItem} from './api/promotionsApi';
import {
  appliedCoupon,
  couponDropped,
  payWays,
  type CartCoupon,
  type CartCoupons,
  type CouponChoice,
} from './domain/couponModel';

/**
 * Coupons for the cart as it is now. A failure (coupons switched off on the server, no network) keeps
 * what was known; with nothing known yet `coupons` stays null and the cart shows no coupon card.
 */
export function useCartCoupons(items: CouponCartItem[], enabled: boolean, addressId: string | null) {
  const {addresses} = useCustomerAddressesQuery();
  const typedPincode = addresses.find(address => address.id === addressId)?.postalCode?.replace(/\s/g, '') ?? '';
  // Coupons limited by area look at where the order goes; the server refuses a malformed pincode.
  const pincode = /^[1-9]\d{5}$/.test(typedPincode) ? typedPincode : undefined;
  const [coupons, setCoupons] = useState<CartCoupons | null>(null);
  const [choice, setChoice] = useState<CouponChoice>({mode: 'AUTO'});
  const [dropped, setDropped] = useState<CartCoupon | null>(null);
  const [loading, setLoading] = useState(false);
  const requestRef = useRef(0);
  // The server lists a hidden coupon only when its code is sent, so a picked code goes with every load.
  const pickedCode = choice.mode === 'PICKED' ? choice.coupon.offer.code ?? undefined : undefined;
  const payWith = choice.mode === 'PICKED' ? choice.payWith : undefined;
  const key = useMemo(
    () => items.map(item => `${item.menuItemId}:${item.quantity}`).sort().join(','),
    [items],
  );

  const load = useCallback(async () => {
    const request = ++requestRef.current;
    if (!enabled || items.length === 0) {
      setLoading(false);
      setCoupons(null);
      // An empty cart (order placed or cleared): the next cart starts with Craves' best pick again.
      if (items.length === 0) setChoice({mode: 'AUTO'});
      return;
    }
    setLoading(true);
    try {
      const next = await promotionsApi.cartOffers(items, {code: pickedCode, pincode, payWith}).catch(error => {
        // The picked code no longer exists: the rest of the list still counts.
        if (pickedCode && error instanceof AppApiError && error.status === 404) return promotionsApi.cartOffers(items, {pincode});
        throw error;
      });
      if (request === requestRef.current) setCoupons(next);
    } catch {
      // Keep the coupon on the cart: checkout sends it and the server decides. Dropping it here charged the full price in silence.
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
    // key stands for items; the array itself changes on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, key, pickedCode, pincode, payWith]);

  useEffect(() => {
    void load();
  }, [load]);

  // A picked coupon that stopped working: say why once, then go back to Craves' best pick.
  useEffect(() => {
    const lost = couponDropped(coupons, choice);
    if (lost) {
      setDropped(lost);
      setChoice({mode: 'NONE'});
    }
  }, [coupons, choice]);

  // A coupon for some ways to pay starts with the first of them; the cart shows the others.
  const pick = useCallback((coupon: CartCoupon, way: PaymentMethod | undefined = payWays(coupon.offer)[0]) => {
    setDropped(null);
    setChoice({mode: 'PICKED', coupon, payWith: way});
    setCoupons(current => {
      const known = current ?? {subtotalPaise: 0, bestPromotionId: null, offers: []};
      return known.offers.some(({offer}) => offer.id === coupon.offer.id) ? known : {...known, offers: [coupon, ...known.offers]};
    });
  }, []);
  const choosePayWith = useCallback((way: PaymentMethod) => {
    setChoice(current => current.mode === 'PICKED' ? {...current, payWith: way} : current);
  }, []);
  const remove = useCallback(() => {
    setDropped(null);
    setChoice({mode: 'NONE'});
  }, []);

  return {
    coupons,
    applied: appliedCoupon(coupons, choice),
    dropped,
    /** The first answer for this cart is not in yet, so it is unknown whether a coupon applies. */
    waiting: loading && !coupons,
    pick,
    remove,
    /** The way to pay chosen for a coupon that is limited to some; undefined for every other coupon. */
    payWith,
    choosePayWith,
    /** Checks a typed code against this cart; the result includes that code's offer even when locked. */
    tryCode: (code: string) => promotionsApi.cartOffers(items, {code, pincode}),
  };
}
