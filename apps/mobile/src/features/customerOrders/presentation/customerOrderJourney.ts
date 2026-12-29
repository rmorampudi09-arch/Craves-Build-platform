import type {CustomerOrder} from '../domain/customerOrderTypes';
import type {CustomerDeliveryStatus} from '../domain/customerOrderTrackingTypes';
import {
  acceptanceCountdown,
  isTimedOut,
  wholeMinutes,
  wholeSeconds,
  type AcceptanceCountdown,
} from '../../../shared/chefAcceptance/chefAcceptance';
import {getCustomerDeliveryStatusPresentation} from './customerOrderTrackingPresentation';

/** What the order detail shows on the blurred map until the food leaves the kitchen. */
export const KITCHEN_STEPS = ['Awaiting chef', 'Chef accepted', 'Ready for pickup'] as const;

export type CustomerOrderJourney =
  /** Still in the kitchen: blurred map, KITCHEN_STEPS[step] is current (-1 = not paid yet). */
  | {kind: 'KITCHEN'; step: -1 | 0 | 1 | 2; title: string; detail: string; countdown: AcceptanceCountdown | null}
  /** Picked up or delivered: the map is live. */
  | {kind: 'DELIVERY'; delivered: boolean; title: string; detail: string}
  /** Declined, cancelled or refunded: no map. */
  | {kind: 'CLOSED'; tone: 'danger' | 'muted' | 'warning'; title: string; detail: string; timedOut: boolean};

const AFTER_PICKUP: ReadonlySet<CustomerDeliveryStatus> = new Set([
  'PICKED_UP',
  'IN_TRANSIT',
  'AT_DROPOFF',
  'DELIVERED',
]);

/** True once the delivery partner has the food. */
export function hasLeftKitchen(delivery: CustomerDeliveryStatus | null): boolean {
  return delivery !== null && AFTER_PICKUP.has(delivery);
}

function readyIn(minutes: number | null): string {
  return minutes ? ` Ready in about ${minutes} min.` : '';
}

export function getCustomerOrderJourney(
  order: Pick<CustomerOrder, 'status' | 'prepTimeMinutes' | 'chefAcceptance' | 'checkoutId'>,
  delivery: CustomerDeliveryStatus | null,
  nowMs: number = Date.now(),
): CustomerOrderJourney {
  const pickedUp = hasLeftKitchen(delivery);
  const timedOut = Boolean(order.checkoutId) && isTimedOut(order.chefAcceptance);
  const timedOutClosed: CustomerOrderJourney = {
    kind: 'CLOSED',
    tone: 'danger',
    title: 'Order cancelled',
    detail: 'The chef did not accept in time.',
    timedOut: true,
  };
  switch (order.status) {
    case 'PAYMENT_PENDING':
      return {kind: 'KITCHEN', step: -1, title: 'Payment pending', detail: 'Finish the payment to send this order to the chef.', countdown: null};
    case 'PAID':
    case 'CHEF_ACCEPTANCE_PENDING':
      return waitingForChef(order, nowMs);
    case 'CHEF_ACCEPTED':
      return {kind: 'KITCHEN', step: 1, title: 'Chef accepted', detail: `Your order is confirmed and cooked fresh.${readyIn(order.prepTimeMinutes)}`, countdown: null};
    case 'PREPARING':
      return {kind: 'KITCHEN', step: 1, title: 'Preparing your food', detail: `The chef is cooking now.${readyIn(order.prepTimeMinutes)}`, countdown: null};
    case 'READY_FOR_PICKUP':
      // The delivery update can land before the order status catches up.
      return pickedUp
        ? onTheWay(delivery)
        : {kind: 'KITCHEN', step: 2, title: 'Ready for pickup', detail: 'Packed and waiting for the delivery partner.', countdown: null};
    case 'OUT_FOR_DELIVERY':
      return onTheWay(delivery);
    case 'DELIVERED':
      return {kind: 'DELIVERY', delivered: true, title: 'Delivered', detail: 'Your order has been delivered. Enjoy your meal!'};
    case 'CHEF_REJECTED':
      return timedOut
        ? timedOutClosed
        : {kind: 'CLOSED', tone: 'danger', title: 'Chef declined', detail: 'The chef could not take this order.', timedOut: false};
    case 'CANCELLED':
      return {kind: 'CLOSED', tone: 'danger', title: 'Order cancelled', detail: 'This order will not be delivered.', timedOut: false};
    case 'REFUND_PENDING':
      return timedOut
        ? timedOutClosed
        : {kind: 'CLOSED', tone: 'warning', title: 'Refund in progress', detail: 'Your refund is being processed.', timedOut: false};
    case 'REFUNDED':
      return timedOut
        ? timedOutClosed
        : {kind: 'CLOSED', tone: 'muted', title: 'Refunded', detail: 'Your payment has been refunded.', timedOut: false};
    case 'REFUND_FAILED':
      return {kind: 'CLOSED', tone: 'danger', title: 'Refund needs attention', detail: 'Tap Help and we will sort it out.', timedOut};
  }
}

function waitingForChef(
  order: Pick<CustomerOrder, 'chefAcceptance' | 'checkoutId'>,
  nowMs: number,
): CustomerOrderJourney {
  const waiting = {kind: 'KITCHEN', step: 0, title: 'Waiting for the chef'} as const;
  // Meal plan orders have no checkoutId and never show the countdown.
  const countdown = order.checkoutId ? acceptanceCountdown(order.chefAcceptance, nowMs) : null;
  if (!countdown) {
    return {...waiting, detail: 'The chef will confirm your order shortly.', countdown: null};
  }
  if (countdown.phase === 'CHECKING') {
    return {...waiting, detail: 'Checking with the kitchen…', countdown};
  }
  if (countdown.phase === 'LAST_CHANCE') {
    return {...waiting, title: 'Still waiting', detail: `The chef gets a last ${wholeSeconds(countdown.lastChanceMs)} seconds to accept.`, countdown};
  }
  if (countdown.windowMs === null) {
    return {...waiting, detail: 'The chef will confirm your order shortly.', countdown};
  }
  const minutes = wholeMinutes(countdown.windowMs);
  return {...waiting, detail: `The chef has ${minutes} minute${minutes === 1 ? '' : 's'} to accept your order.`, countdown};
}

function onTheWay(delivery: CustomerDeliveryStatus | null): CustomerOrderJourney {
  if (delivery === 'IN_TRANSIT' || delivery === 'AT_DROPOFF') {
    const presentation = getCustomerDeliveryStatusPresentation(delivery);
    return {kind: 'DELIVERY', delivered: false, title: presentation.label, detail: presentation.detail};
  }
  return {kind: 'DELIVERY', delivered: false, title: 'On the way', detail: 'Your order has been picked up and is coming to you.'};
}
