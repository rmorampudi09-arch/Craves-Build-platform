import React from 'react';
import {Text} from 'react-native';
import renderer, {act, type ReactTestInstance} from 'react-test-renderer';
import type {PlanRequest, PlanRequestMeal} from '../api/customPlanApi';
import * as queries from '../query/customPlanQueries';
import {CustomPlanPayScreen} from './CustomPlanPayScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: require('react-native').View,
  useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0}),
}));
jest.mock('../../../design/reducedMotion', () => ({useReducedMotionPreference: () => true}));
jest.mock('../query/customPlanQueries', () => ({usePlanRequestQuery: jest.fn()}));

const navigation = {navigate: jest.fn(), popTo: jest.fn(), goBack: jest.fn()};

const meal = (id: string, chef: string, day: number): PlanRequestMeal => ({
  id,
  isoDayOfWeek: day,
  mealSlotCode: 'LUNCH',
  chefIdentityId: chef,
  kitchenId: `k-${chef}`,
  kitchenName: `Kitchen ${chef}`,
  menuItemId: `d-${id}`,
  itemName: `Dish ${id}`,
  quantity: 1,
  unitPrice: '150',
  status: 'ACCEPTED',
  answerBy: null,
  replacementUsed: false,
  suggestion: null,
});
const request = (over: Partial<PlanRequest> = {}): PlanRequest => ({
  id: 'r1',
  status: 'READY_TO_PAY',
  closeReason: null,
  billingPeriod: 'FORTNIGHTLY',
  weeks: 2,
  deliveryAddressId: 'a1',
  payBy: '2026-12-02T06:00:00Z',
  weeklyPrice: '450',
  totalPrice: '900',
  currency: 'INR',
  createdAt: '2026-12-01T06:00:00Z',
  meals: [meal('a', 'x', 1), meal('b', 'y', 2), meal('c', 'x', 3)],
  ...over,
});

let tree: renderer.ReactTestRenderer | undefined;
function render(data: PlanRequest) {
  jest.mocked(queries.usePlanRequestQuery).mockReturnValue({data, isError: false, refetch: jest.fn()} as never);
  act(() => {
    tree = renderer.create(
      <CustomPlanPayScreen
        navigation={navigation as never}
        route={{key: 'r', name: 'CustomPlanPay', params: {requestId: 'r1'}} as never}
      />,
    );
  });
  return tree!.root;
}
afterEach(() => {
  act(() => tree?.unmount());
  tree = undefined;
  jest.clearAllMocks();
});
const texts = (root: ReactTestInstance) =>
  root
    .findAllByType(Text)
    .map(n =>
      [n.props.children]
        .flat()
        .filter(c => typeof c === 'string' || typeof c === 'number')
        .join(''),
    );
const byLabel = (root: ReactTestInstance, label: string) =>
  root.findAll(n => typeof n.type !== 'string' && n.props.accessibilityLabel === label)[0];

describe('CustomPlanPayScreen', () => {
  it('oneChefAcceptedSaysYourChef', () => {
    const t = texts(render(request({meals: [meal('a', 'x', 1)]})));
    expect(t).toContain('Your chef accepted your plan');
  });

  it('payScreenExplainsPaymentIsNotOpen', () => {
    const root = render(request());
    const t = texts(root);
    expect(t).toContain('Ready to start');
    expect(t).toContain('All 2 chefs accepted your plan');
    expect(t).toContain('Meals per week');
    expect(t).toContain('₹450');
    expect(t).toContain('2 weeks');
    expect(t).toContain('Delivery');
    expect(t).toContain('Included');
    expect(t).toContain('To pay');
    expect(t.some(x => x.startsWith('Pay by ') && x.endsWith(' or the request ends'))).toBe(true);
    expect(t).toContain(
      'Payment for your own plan is not open yet. Your chefs have accepted; nothing more is needed from you now.',
    );
    const buttons = root.findAll(n => typeof n.type === 'string' && n.props.accessibilityRole === 'button');
    // Only the header back button: no pay button while payment is closed.
    expect(buttons.map(b => String(b.props.accessibilityLabel).toLowerCase().includes('pay'))).not.toContain(true);
  });

  it('payScreenForANonReadyRequestSendsBack', () => {
    const root = render(request({status: 'WAITING'}));
    expect(texts(root)).toContain('This request is not ready to pay.');
    act(() => byLabel(root, 'Back to your request').props.onPress());
    expect(navigation.popTo).toHaveBeenCalledWith('CustomPlanRequest', {requestId: 'r1'});
  });
});
