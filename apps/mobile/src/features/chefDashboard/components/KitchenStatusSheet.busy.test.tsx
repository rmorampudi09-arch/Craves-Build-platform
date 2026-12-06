import React from 'react';
import {Text} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {formatTimeOfDay} from '../../chefShell/domain/chefFormat';
import {formatCustomerKitchenPrepRange} from '../../kitchenProfile/kitchenProfilePresentation';
import type {CustomerKitchenMenuItemSummary} from '../../kitchenProfile/api/kitchenProfileApi';
import {KitchenStatusSheet, type KitchenStatusSheetProps} from './KitchenStatusSheet';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: require('react-native').View,
  useSafeAreaInsets: () => ({top: 0, right: 0, bottom: 0, left: 0}),
}));
jest.mock('../../../design/reducedMotion', () => ({useReducedMotionPreference: () => true}));

const UNTIL = new Date(2026, 11, 6, 21, 0).toISOString();
const noop = () => undefined;
const base: KitchenStatusSheetProps = {
  visible: true,
  onClose: noop,
  status: 'open',
  closedReason: null,
  pausedUntil: null,
  opensAt: null,
  hoursToday: null,
  pauseAvailable: true,
  busy: false,
  onPause: noop,
  onResume: noop,
  onOpen: noop,
  onCloseKitchen: noop,
  onChangeHours: noop,
};
let tree: renderer.ReactTestRenderer;
const mount = (props: Partial<KitchenStatusSheetProps>) =>
  act(() => {
    tree = renderer.create(<KitchenStatusSheet {...base} {...props} />);
  });
const radio = (label: string) =>
  tree.root.findAll(node => node.props.accessibilityLabel === label && node.props.accessibilityRole === 'radio')[0];
const lines = () => tree.root.findAllByType(Text).map(node => [node.props.children].flat().join(''));

describe('Kitchen status: busy time', () => {
  afterEach(() => act(() => tree.unmount()));

  it('offers Off, +10, +20 and +30 while open, marks the one in force and says until when', () => {
    const onSet = jest.fn();
    mount({busyTime: {minutes: 20, until: UNTIL, saving: false, error: null, onSet}});

    expect(radio('Add 20 minutes')!.props.accessibilityState.checked).toBe(true);
    expect(radio('Busy time off')!.props.accessibilityState.checked).toBe(false);
    expect(lines()).toContain(
      `You stay open. Customers see 20 min more on every dish until ${formatTimeOfDay(new Date(UNTIL))}.`,
    );

    act(() => radio('Add 30 minutes')!.props.onPress());
    expect(onSet).toHaveBeenCalledWith(30);
  });

  it('is not offered while paused or closed, or where the feature is off', () => {
    mount({status: 'paused', busyTime: {minutes: 0, until: null, saving: false, error: null, onSet: noop}});
    expect(radio('Busy time off')).toBeUndefined();
    act(() => tree.unmount());

    mount({});
    expect(radio('Busy time off')).toBeUndefined();
  });

  it('shows the reason when the busy time did not save', () => {
    mount({busyTime: {minutes: 0, until: null, saving: false, error: 'Add a dish to your menu before setting extra preparation time', onSet: noop}});
    expect(lines()).toContain('Add a dish to your menu before setting extra preparation time');
  });
});

describe('customer kitchen page times', () => {
  it('adds the busy minutes to the time range', () => {
    const at = (preparationTimeMinutes: number | null) => ({preparationTimeMinutes}) as CustomerKitchenMenuItemSummary;
    expect(formatCustomerKitchenPrepRange([at(10), at(30)], 20)).toBe('30–50 min');
    expect(formatCustomerKitchenPrepRange([at(10), at(30)])).toBe('10–30 min');
    expect(formatCustomerKitchenPrepRange([at(null)], 20)).toBeNull();
  });
});
