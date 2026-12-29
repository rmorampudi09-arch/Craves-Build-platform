import type {RouteChromePolicy} from '../../app/navigation/navigationPolicy';
import type {CartMoney} from './domain/cartTypes';
import {formatPrice} from '../../shared/format/rupees';

export interface ViewCartOverlayModel {
  itemCount: number;
  subtotal: CartMoney | null;
}

export function isViewCartOverlayVisible(
  model: ViewCartOverlayModel,
  routePolicy: RouteChromePolicy,
): boolean {
  return (
    routePolicy.viewCartEligible &&
    !routePolicy.bottomNavigationVisible &&
    model.itemCount > 0 &&
    model.subtotal !== null
  );
}

export function formatCartMoney(money: CartMoney): string {
  return formatPrice(money.amount, money.currency);
}
