import {parseChefAcceptance} from '../../../shared/chefAcceptance/chefAcceptance';
import {getCustomerOrderJourney} from './customerOrderJourney';

type Status = Parameters<typeof getCustomerOrderJourney>[0]['status'];
type Acceptance = Parameters<typeof getCustomerOrderJourney>[0]['chefAcceptance'];

const order = (status: Status, chefAcceptance: Acceptance = null, checkoutId: string | null = 'co-1') => ({
  status,
  prepTimeMinutes: 15,
  chefAcceptance,
  checkoutId,
});

const T0 = Date.parse('2026-12-01T10:00:00Z');
const at = (s: number) => new Date(T0 + s * 1000).toISOString();
const acceptance = (windowS: number, lastS: number, extra: Record<string, unknown> = {}) =>
  parseChefAcceptance(
    {
      requestedAt: at(0),
      expiresAt: at(windowS + lastS),
      ...(lastS ? {lastChanceAt: at(windowS)} : {}),
      ...extra,
    },
    T0,
  );

describe('getCustomerOrderJourney', () => {
  it('keeps the map blurred on the three kitchen steps until pickup', () => {
    expect(getCustomerOrderJourney(order('PAYMENT_PENDING'), null)).toMatchObject({kind: 'KITCHEN', step: -1});
    expect(getCustomerOrderJourney(order('CHEF_ACCEPTANCE_PENDING'), null)).toMatchObject({kind: 'KITCHEN', step: 0});
    expect(getCustomerOrderJourney(order('PREPARING'), null)).toMatchObject({
      kind: 'KITCHEN',
      step: 1,
      detail: 'The chef is cooking now. Ready in about 15 min.',
    });
    expect(getCustomerOrderJourney(order('READY_FOR_PICKUP'), 'AT_PICKUP')).toMatchObject({kind: 'KITCHEN', step: 2});
  });

  it('opens the map once the delivery partner has the food', () => {
    expect(getCustomerOrderJourney(order('OUT_FOR_DELIVERY'), null)).toMatchObject({kind: 'DELIVERY', title: 'On the way'});
    expect(getCustomerOrderJourney(order('READY_FOR_PICKUP'), 'PICKED_UP')).toMatchObject({kind: 'DELIVERY'});
    expect(getCustomerOrderJourney(order('OUT_FOR_DELIVERY'), 'AT_DROPOFF')).toMatchObject({
      kind: 'DELIVERY',
      title: 'Arriving at your location',
    });
    expect(getCustomerOrderJourney(order('DELIVERED'), null)).toMatchObject({kind: 'DELIVERY', delivered: true});
  });

  it('shows no map for closed orders', () => {
    expect(getCustomerOrderJourney(order('CHEF_REJECTED'), null).kind).toBe('CLOSED');
    expect(getCustomerOrderJourney(order('REFUNDED'), null).kind).toBe('CLOSED');
  });

  it('pendingWithoutTimesKeepsTodaysText', () => {
    expect(getCustomerOrderJourney(order('PAID'), null, T0)).toEqual({
      kind: 'KITCHEN', step: 0, title: 'Waiting for the chef', detail: 'The chef will confirm your order shortly.', countdown: null,
    });
  });

  it('pendingInTheWindowNamesTheMinutes', () => {
    const j = getCustomerOrderJourney(order('PAID', acceptance(300, 30)), null, T0 + 28000);
    expect(j).toMatchObject({title: 'Waiting for the chef', detail: 'The chef has 5 minutes to accept your order.'});
    expect(j.kind === 'KITCHEN' && j.countdown?.phase).toBe('WINDOW');
  });

  it('aOneMinuteWindowIsSingular', () => {
    expect(getCustomerOrderJourney(order('CHEF_ACCEPTANCE_PENDING', acceptance(60, 0)), null, T0)).toMatchObject({
      detail: 'The chef has 1 minute to accept your order.',
    });
  });

  it('lastChanceSaysStillWaiting', () => {
    expect(getCustomerOrderJourney(order('PAID', acceptance(300, 30)), null, T0 + 310000)).toMatchObject({
      title: 'Still waiting',
      detail: 'The chef gets a last 30 seconds to accept.',
    });
  });

  it('pastTheDeadlineSaysChecking', () => {
    expect(getCustomerOrderJourney(order('PAID', acceptance(300, 30)), null, T0 + 400000)).toMatchObject({
      title: 'Waiting for the chef',
      detail: 'Checking with the kitchen…',
    });
  });

  it('mealPlanOrdersGetNoCountdown', () => {
    expect(getCustomerOrderJourney(order('PAID', acceptance(300, 30), null), null, T0)).toMatchObject({
      detail: 'The chef will confirm your order shortly.',
      countdown: null,
    });
  });

  it('aTimeOutReadsOrderCancelled', () => {
    const a = acceptance(300, 30, {rejectionCode: 'CHEF_ACCEPTANCE_TIMEOUT'});
    for (const status of ['CHEF_REJECTED', 'REFUND_PENDING', 'REFUNDED'] as const) {
      expect(getCustomerOrderJourney(order(status, a), null, T0)).toEqual({
        kind: 'CLOSED', tone: 'danger', title: 'Order cancelled', detail: 'The chef did not accept in time.', timedOut: true,
      });
    }
  });

  it('aDeclineKeepsChefDeclined', () => {
    expect(
      getCustomerOrderJourney(order('CHEF_REJECTED', acceptance(300, 30, {rejectionCode: 'CHEF_DECLINED'})), null, T0),
    ).toMatchObject({title: 'Chef declined', timedOut: false});
  });

  it('refundFailedKeepsItsText', () => {
    expect(
      getCustomerOrderJourney(order('REFUND_FAILED', acceptance(300, 30, {rejectionCode: 'CHEF_ACCEPTANCE_TIMEOUT'})), null, T0),
    ).toMatchObject({title: 'Refund needs attention', timedOut: true});
  });

  it('aTimedOutMealPlanOrderKeepsChefDeclined', () => {
    const a = acceptance(300, 30, {rejectionCode: 'CHEF_ACCEPTANCE_TIMEOUT'});
    const texts = {
      CHEF_REJECTED: ['Chef declined', 'The chef could not take this order.'],
      REFUND_PENDING: ['Refund in progress', 'Your refund is being processed.'],
      REFUNDED: ['Refunded', 'Your payment has been refunded.'],
    } as const;
    for (const status of ['CHEF_REJECTED', 'REFUND_PENDING', 'REFUNDED'] as const) {
      expect(getCustomerOrderJourney(order(status, a, null), null, T0)).toMatchObject({
        title: texts[status][0], detail: texts[status][1], timedOut: false,
      });
    }
  });
});
