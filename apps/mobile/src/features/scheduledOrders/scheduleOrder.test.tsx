import React from 'react';
import {Text} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {AppApiError} from '../../core/http/apiError';
import {scheduledOrdersApi, type ScheduleRequest} from './api/scheduledOrdersApi';
import {BookedTimeCard, ScheduleCard} from './components/ScheduleCard';
import {bookedLabel, scheduleDays, slotLabel} from './domain/scheduleSlots';
import {useCheckoutSchedule} from './state/useCheckoutSchedule';

jest.mock('./api/scheduledOrdersApi', () => ({
  scheduledOrdersApi: {getCapability: jest.fn(), get: jest.fn(), create: jest.fn(), withdraw: jest.fn()},
}));
jest.mock('../chefShell/components/ui/ChefSheet', () => ({
  ChefSheet: ({visible, children, footer}: {visible: boolean; children: React.ReactNode; footer: React.ReactNode}) => (visible ? [children, footer] : null),
}));

const api = jest.mocked(scheduledOrdersApi);
// 11:10 am in India on Tuesday 22 December.
const NOW = Date.parse('2026-12-22T05:40:00Z');
const at = (time: string) => `2026-12-${time}:00.000Z`;
const booking = (requestedFulfilmentAt: string, status: ScheduleRequest['status'] = 'PENDING_CHEF_CONFIRMATION') =>
  ({requestedFulfilmentAt, status}) as ScheduleRequest;
const none = () => new AppApiError('SCHEDULE_REQUEST_NOT_FOUND', 'No schedule', 404);
const capability = (next = {}) =>
  ({
    checkoutId: 'checkout-1',
    supported: true,
    effectiveMinLeadMinutes: 60,
    effectiveMaxHorizonMinutes: 2880,
    paymentGate: 'PAYMENT_BEFORE_CHEF_CONFIRMATION' as const,
    blockers: [],
    ...next,
  });

let tree: renderer.ReactTestRenderer;
function Checkout({id = 'checkout-1'}: {id?: string | null}) {
  return <ScheduleCard disabled={false} schedule={useCheckoutSchedule(id)} />;
}
const mount = async (element: React.ReactElement) => {
  await act(async () => {
    tree = renderer.create(element);
  });
};
const texts = () => tree.root.findAllByType(Text).map(node => [node.props.children].flat().join(''));
const press = async (name: string) => {
  const target = tree.root.find(node => typeof node.props.onPress === 'function' && node.props.label === name);
  await act(async () => target.props.onPress());
};

beforeEach(() => {
  jest.useFakeTimers({now: NOW});
  Object.values(api).forEach(mock => (mock as jest.Mock).mockReset());
  api.getCapability.mockResolvedValue(capability());
  api.get.mockRejectedValue(none());
  api.create.mockResolvedValue(booking(at('22T07:00')));
  api.withdraw.mockResolvedValue(booking(at('22T07:00'), 'CANCELLED'));
});
afterEach(() => {
  act(() => tree?.unmount());
  jest.useRealTimers();
});

describe('the times', () => {
  it('are half hours in India, not sooner than the lead time and not later than the furthest day', () => {
    const days = scheduleDays(60, 2880, NOW);
    expect(days.map(day => day.label)).toEqual(['Today', 'Tomorrow', 'Thu 24 Dec']);
    // 11:10 am + 60 minutes + 10 minutes to pay.
    expect(slotLabel(days[0].slots[0])).toBe('12:30 pm');
    expect(slotLabel(days[0].slots[days[0].slots.length - 1])).toBe('11:00 pm');
    expect(slotLabel(days[1].slots[0])).toBe('6:00 am');
    expect(slotLabel(days[2].slots[days[2].slots.length - 1])).toBe('11:00 am');
    expect(scheduleDays(60, 30, NOW)).toEqual([]);
  });

  it('are named by day', () => {
    expect(bookedLabel(at('22T07:30'), NOW)).toBe('Today, 1:00 pm');
    expect(bookedLabel(at('23T18:29'), NOW)).toBe('Tomorrow, 11:59 pm');
    expect(bookedLabel(at('25T08:00'), NOW)).toBe('Fri 25 Dec, 1:30 pm');
  });
});

describe('at checkout', () => {
  it('books the picked time and keeps showing it', async () => {
    await mount(<Checkout />);
    await press('Pick a time');
    await press('Tomorrow');
    await press('1:00 pm');
    await press('Book Tomorrow, 1:00 pm');
    expect(api.create).toHaveBeenCalledWith('checkout-1', expect.any(String), {requestedFulfilmentAt: at('23T07:30'), requestedTimezone: 'Asia/Kolkata'});
    expect(api.withdraw).not.toHaveBeenCalled();
    expect(texts()).toContain('Tomorrow, 1:00 pm. The chef confirms the time after you pay');
  });

  it('takes the booking back for Deliver now', async () => {
    api.get.mockResolvedValue(booking(at('22T07:30')));
    await mount(<Checkout />);
    await press('Deliver now');
    expect(api.withdraw).toHaveBeenCalledWith('checkout-1');
    expect(api.create).not.toHaveBeenCalled();
    expect(texts()).toContain('Choose a day and time');
  });

  it('shows what the server still holds when a change fails', async () => {
    api.create.mockRejectedValue(new AppApiError('SCHEDULE_TIME_OUTSIDE_CONFIGURED_WINDOW', 'Outside', 400));
    await mount(<Checkout />);
    await press('Pick a time');
    await press('12:30 pm');
    await press('Book Today, 12:30 pm');
    expect(texts()).toEqual(expect.arrayContaining(['Choose a day and time', 'That time is not open for booking any more. Pick another one.']));
  });

  it.each([
    ['not supported', () => api.getCapability.mockResolvedValue(capability({supported: false, blockers: ['KITCHEN_NOT_CONFIGURED']}))],
    ['paid after the chef agrees', () => api.getCapability.mockResolvedValue(capability({paymentGate: 'PAYMENT_AFTER_ALL_CHEFS_CONFIRM'}))],
    ['not reachable', () => api.getCapability.mockRejectedValue(new Error('offline'))],
    ['not readable', () => api.get.mockRejectedValue(new Error('offline'))],
  ])('stays hidden when booking is %s', async (_, arrange) => {
    arrange();
    await mount(<Checkout />);
    expect(tree.toJSON()).toBeNull();
  });
});

it('shows the booked time on an order, and nothing without one', async () => {
  api.get.mockResolvedValue(booking(at('22T07:30'), 'CONFIRMED'));
  await mount(<BookedTimeCard checkoutId="checkout-1" />);
  expect(texts()).toEqual(['Booked for Today, 1:00 pm', 'The chef confirmed this time']);
  act(() => tree.unmount());
  api.get.mockRejectedValue(none());
  await mount(<BookedTimeCard checkoutId="checkout-1" />);
  expect(tree.toJSON()).toBeNull();
});
