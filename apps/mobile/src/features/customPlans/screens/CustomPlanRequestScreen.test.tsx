import React from 'react';
import {Alert, Text} from 'react-native';
import renderer, {act, type ReactTestInstance} from 'react-test-renderer';
import {AppApiError} from '../../../core/http/apiError';
import type {PlanRequest, PlanRequestMeal} from '../api/customPlanApi';
import * as queries from '../query/customPlanQueries';
import {CustomPlanRequestScreen} from './CustomPlanRequestScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: require('react-native').View,
  useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0}),
}));
jest.mock('../../../design/reducedMotion', () => ({useReducedMotionPreference: () => true}));
jest.mock('@react-navigation/native', () => ({useFocusEffect: jest.fn()}));
jest.mock('../query/customPlanQueries', () => ({
  usePlanRequestQuery: jest.fn(),
  usePlanRequestActions: jest.fn(),
}));

const navigation = {navigate: jest.fn(), popTo: jest.fn(), goBack: jest.fn(), replace: jest.fn()};
const refetch = jest.fn();
const cancel = jest.fn();

const meal = (over: Partial<PlanRequestMeal> = {}): PlanRequestMeal => ({
  id: 'm1',
  isoDayOfWeek: 1,
  mealSlotCode: 'LUNCH',
  chefIdentityId: 'c1',
  kitchenId: 'k1',
  kitchenName: 'Lakshmi Kitchen',
  menuItemId: 'd1',
  itemName: 'Veg Thali',
  quantity: 1,
  unitPrice: '140',
  status: 'ACCEPTED',
  answerBy: null,
  replacementUsed: false,
  suggestion: null,
  ...over,
});
const suggestion = (kind: 'DISH' | 'SLOT' | 'DISH_AND_SLOT' | 'SWAP') => ({
  id: 's1',
  kind,
  menuItemId: null,
  itemName: null,
  unitPrice: null,
  isoDayOfWeek: null,
  mealSlotCode: null,
  swapWithMealId: null,
  note: null,
  status: 'WAITING_CUSTOMER' as const,
});
const request = (over: Partial<PlanRequest> = {}): PlanRequest => ({
  id: 'r1',
  status: 'WAITING',
  closeReason: null,
  billingPeriod: 'WEEKLY',
  weeks: 1,
  deliveryAddressId: 'a1',
  payBy: null,
  weeklyPrice: '140',
  totalPrice: '140',
  currency: 'INR',
  createdAt: '2026-12-01T06:00:00Z',
  meals: [meal()],
  ...over,
});

function given(data: PlanRequest | undefined, state: Record<string, unknown> = {}) {
  jest.mocked(queries.usePlanRequestQuery).mockReturnValue({
    data,
    isLoading: false,
    isError: false,
    isRefetching: false,
    refetch,
    ...state,
  } as never);
  jest.mocked(queries.usePlanRequestActions).mockReturnValue({
    cancel,
    answerSuggestion: jest.fn(),
    replaceChef: jest.fn(),
    pending: false,
  } as never);
}

let tree: renderer.ReactTestRenderer | undefined;
function render() {
  act(() => {
    tree = renderer.create(
      <CustomPlanRequestScreen
        navigation={navigation as never}
        route={{key: 'r', name: 'CustomPlanRequest', params: {requestId: 'r1'}} as never}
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

describe('CustomPlanRequestScreen', () => {
  it('needsYourAnswerListsSuggestionsSwapsAndRejections', () => {
    given(
      request({
        meals: [
          meal({id: 'a', status: 'SUGGESTED', suggestion: suggestion('DISH'), answerBy: '2026-12-02T06:00:00Z'}),
          meal({id: 'b', isoDayOfWeek: 2, status: 'SUGGESTED', suggestion: suggestion('SLOT')}),
          meal({id: 'c', isoDayOfWeek: 3, status: 'SUGGESTED', suggestion: suggestion('DISH_AND_SLOT')}),
          meal({id: 'd', isoDayOfWeek: 4, status: 'SUGGESTED', suggestion: suggestion('SWAP')}),
          meal({id: 'e', isoDayOfWeek: 5, status: 'REJECTED'}),
          meal({
            id: 'f',
            isoDayOfWeek: 6,
            status: 'SWAP_ASKED',
            suggestion: {...suggestion('SWAP'), status: 'WAITING_OTHER_CHEF'},
          }),
          meal({id: 'g', isoDayOfWeek: 6, mealSlotCode: 'DINNER'}),
        ],
      }),
    );
    const t = texts(render());
    expect(t).toContain('Needs your answer');
    expect(t).toContain('Other meals');
    expect(t).toContain('Lakshmi Kitchen suggests another dish');
    expect(t.filter(x => x === 'Lakshmi Kitchen suggests another day or time')).toHaveLength(2);
    expect(t).toContain('Lakshmi Kitchen asks to swap days');
    expect(t).toContain('Lakshmi Kitchen cannot take this meal');
    expect(t.filter(x => x === 'See')).toHaveLength(5);
    expect(t).toContain('Asking the other chef');
    expect(t).toContain('Your request');
    expect(t).toContain('Waiting for chefs');
  });

  it('seeOpensTheMealAnswerScreen', () => {
    given(request({meals: [meal({id: 'a', status: 'REJECTED'})]}));
    const root = render();
    expect(texts(root)).not.toContain('Other meals');
    act(() => byLabel(root, 'See Monday lunch').props.onPress());
    expect(navigation.navigate).toHaveBeenCalledWith('CustomPlanMealAnswer', {requestId: 'r1', mealId: 'a'});
  });

  it('showsAllMealsWhenNothingNeedsAnAnswer', () => {
    given(request());
    const t = texts(render());
    expect(t).not.toContain('Needs your answer');
    expect(t).toContain('All meals');
    expect(t).toContain('Veg Thali');
  });

  it('cancelAsksFirstThenCancels', async () => {
    cancel.mockResolvedValue(undefined);
    given(request());
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const root = render();
    act(() => byLabel(root, 'Cancel request').props.onPress());
    expect(cancel).not.toHaveBeenCalled();
    expect(alert).toHaveBeenCalledWith(
      'Cancel this request?',
      'All chefs will be told. You can build a new plan any time.',
      expect.arrayContaining([
        expect.objectContaining({text: 'Keep it', style: 'cancel'}),
        expect.objectContaining({text: 'Cancel request', style: 'destructive'}),
      ]),
    );
    const buttons = alert.mock.calls[0][2] as {text: string; onPress?: () => void}[];
    await act(async () => {
      buttons.find(b => b.text === 'Cancel request')!.onPress!();
    });
    expect(cancel).toHaveBeenCalledTimes(1);
    alert.mockRestore();
  });

  it('cancelErrorIsShown', async () => {
    cancel.mockRejectedValue(new AppApiError('CONFLICT', 'This request already ended.', 409));
    given(request());
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const root = render();
    act(() => byLabel(root, 'Cancel request').props.onPress());
    const buttons = alert.mock.calls[0][2] as {text: string; onPress?: () => void}[];
    await act(async () => {
      buttons.find(b => b.text === 'Cancel request')!.onPress!();
    });
    expect(texts(root)).toContain('This request already ended.');
    alert.mockRestore();
  });

  it('readyToPayOffersPickADateAndPay', () => {
    given(request({status: 'READY_TO_PAY', payBy: '2026-12-02T06:00:00Z'}));
    const root = render();
    const t = texts(root);
    expect(t).toContain('Ready to start');
    expect(t.some(x => x.startsWith('All chefs accepted. Pay by '))).toBe(true);
    act(() => byLabel(root, 'Pick a date and pay').props.onPress());
    expect(navigation.navigate).toHaveBeenCalledWith('CustomPlanPay', {requestId: 'r1'});
  });

  it('aClosedRequestExplainsWhyAndOffersANewPlan', () => {
    given(request({status: 'CANCELLED', closeReason: 'CUSTOMER_CANCELLED'}));
    const root = render();
    expect(texts(root)).toContain('You cancelled this request.');
    expect(byLabel(root, 'Cancel request')).toBeUndefined();
    act(() => byLabel(root, 'Build a new plan').props.onPress());
    expect(navigation.navigate).toHaveBeenCalledWith('CustomPlanBuilder');
  });

  it('aClosedRequestShowsNoAnswerRows', () => {
    given(
      request({
        status: 'CANCELLED',
        closeReason: 'CUSTOMER_CANCELLED',
        meals: [
          meal({id: 'a', status: 'REJECTED'}),
          meal({id: 'b', isoDayOfWeek: 2, status: 'SUGGESTED', suggestion: suggestion('DISH')}),
        ],
      }),
    );
    const t = texts(render());
    // The only 'Needs your answer' left is the suggested meal's own badge, not a section.
    expect(t.filter(x => x === 'Needs your answer')).toHaveLength(1);
    expect(t).not.toContain('See');
    expect(t).not.toContain('Other meals');
    expect(t).toContain('All meals');
    expect(t.filter(x => x === 'Veg Thali')).toHaveLength(2);
  });

  it('readyToPayWithoutADateReadsAllChefsAccepted', () => {
    given(request({status: 'READY_TO_PAY', payBy: null}));
    expect(texts(render())).toContain('All chefs accepted.');
  });

  it('loadErrorShowsRetry', () => {
    given(undefined, {isError: true});
    const root = render();
    act(() => byLabel(root, 'Try again').props.onPress());
    expect(refetch).toHaveBeenCalled();
  });
});
