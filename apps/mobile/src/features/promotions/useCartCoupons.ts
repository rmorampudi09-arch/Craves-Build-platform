import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {promotionsApi, type CouponCartItem} from './api/promotionsApi';
import {
  appliedCoupon,
  couponDropped,
  type CartCoupon,
  type CartCoupons,
  type CouponChoice,
} from './domain/couponModel';

/**
 * Coupons for the cart as it is now. Any failure (coupons switched off on the server, no network)
 * leaves `coupons` null, and the cart simply shows no coupon card.
 */
export function useCartCoupons(items: CouponCartItem[], enabled: boolean) {
  const [coupons, setCoupons] = useState<CartCoupons | null>(null);
  const [choice, setChoice] = useState<CouponChoice>({mode: 'AUTO'});
  const [dropped, setDropped] = useState<CartCoupon | null>(null);
  const requestRef = useRef(0);
  const key = useMemo(
    () => items.map(item => `${item.menuItemId}:${item.quantity}`).sort().join(','),
    [items],
  );

  const load = useCallback(async () => {
    const request = ++requestRef.current;
    if (!enabled || items.length === 0) {
      setCoupons(null);
      // An empty cart (order placed or cleared): the next cart starts with Craves' best pick again.
      if (items.length === 0) setChoice({mode: 'AUTO'});
      return;
    }
    try {
      const next = await promotionsApi.cartOffers(items);
      if (request === requestRef.current) setCoupons(next);
    } catch {
      if (request === requestRef.current) setCoupons(null);
    }
    // key stands for items; the array itself changes on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, key]);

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

  const pick = useCallback((promotionId: string) => {
    setDropped(null);
    setChoice({mode: 'PICKED', promotionId});
  }, []);
  const remove = useCallback(() => {
    setDropped(null);
    setChoice({mode: 'NONE'});
  }, []);

  return {
    coupons,
    applied: appliedCoupon(coupons, choice),
    dropped,
    pick,
    remove,
    reload: load,
    /** Checks a typed code against this cart; the result includes that code's offer even when locked. */
    tryCode: (code: string) => promotionsApi.cartOffers(items, code),
  };
}
