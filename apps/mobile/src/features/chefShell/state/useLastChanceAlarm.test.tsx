import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {useLastChanceAlarm} from './useLastChanceAlarm';
import {appSounds} from '../../../shared/sound/appSounds';
import {chefHaptics} from '../../../shared/haptics/chefHaptics';

jest.mock('../../../shared/sound/appSounds', () => ({appSounds: {play: jest.fn()}}));
jest.mock('../../../shared/haptics/chefHaptics', () => ({chefHaptics: {lastChanceBeat: jest.fn()}}));

const T0 = Date.parse('2026-12-01T10:00:00Z');
const acceptance = {
  requestedAt: '2026-12-01T10:00:00Z',
  expiresAt: '2026-12-01T10:05:30Z',
  lastChanceAt: '2026-12-01T10:05:00Z',
  clockOffsetMs: 0,
};
const order = (over: Record<string, unknown> = {}) =>
  ({id: 'o1', status: 'CHEF_ACCEPTANCE_PENDING', chefAcceptance: acceptance, ...over}) as never;

function Probe({orders, active}: {orders: never[]; active: boolean}) {
  useLastChanceAlarm(orders, active);
  return null;
}
const mount = (orders: never[], active = true) => {
  let tree!: renderer.ReactTestRenderer;
  act(() => { tree = renderer.create(<Probe orders={orders} active={active} />); });
  return tree;
};
const beats = () => jest.mocked(chefHaptics.lastChanceBeat).mock.calls.length;
const advance = (ms: number) => act(() => { jest.advanceTimersByTime(ms); });

describe('last chance alarm', () => {
  beforeEach(() => { jest.useFakeTimers(); jest.setSystemTime(T0 + 5 * 60_000 + 1000); jest.clearAllMocks(); });
  afterEach(() => jest.useRealTimers());

  it('beatsAtOnceAndEveryThreeSecondsInTheLastChance', () => {
    mount([order()]);
    expect(beats()).toBe(1);
    expect(appSounds.play).toHaveBeenCalledWith('chefNewOrder');
    advance(3000);
    expect(beats()).toBe(2);
    advance(3000);
    expect(beats()).toBe(3);
  });
  it('doesNothingBeforeTheLastChance', () => {
    jest.setSystemTime(T0 + 60_000);
    mount([order()]);
    advance(10_000);
    expect(beats()).toBe(0);
    expect(appSounds.play).not.toHaveBeenCalled();
  });
  it('alarmStopsWhenNoOrderIsInItsLastChance', () => {
    const tree = mount([order()]);
    expect(beats()).toBe(1);
    act(() => { tree.update(<Probe orders={[order({status: 'CHEF_ACCEPTED'})]} active />); });
    advance(10_000);
    expect(beats()).toBe(1);
    // deadline passes for a still pending order: also silent
    jest.setSystemTime(T0 + 5 * 60_000 + 29_000);
    mount([order()]);
    advance(2000);
    const after = beats();
    advance(10_000);
    expect(beats()).toBe(after);
  });
  it('alarmStopsInTheBackground', () => {
    const tree = mount([order()]);
    act(() => { tree.update(<Probe orders={[order()]} active={false} />); });
    const n = beats();
    advance(10_000);
    expect(beats()).toBe(n);
  });
  it('alarmStopsOnUnmount', () => {
    const tree = mount([order()]);
    act(() => { tree.unmount(); });
    advance(10_000);
    expect(beats()).toBe(1);
  });
  it('ordersOnTheOldTimingNeverRing', () => {
    mount([order({chefAcceptance: undefined})]);
    advance(10_000);
    expect(beats()).toBe(0);
  });
  it('alarmStartsWhenAnOrderEntersTheLastChance', () => {
    jest.setSystemTime(T0 + 60_000);
    mount([order()]);
    advance(239_000);
    expect(beats()).toBe(0);
    advance(1000);
    expect(beats()).toBe(1);
    advance(3000);
    expect(beats()).toBe(2);
  });
});
