import React from 'react';
import {Alert, Text} from 'react-native';
import renderer, {act, type ReactTestInstance} from 'react-test-renderer';
import {AppApiError} from '../../../core/http/apiError';
import type {PlanRequest, PlanRequestMeal, PlanRequestSuggestion} from '../api/customPlanApi';
import * as queries from '../query/customPlanQueries';
import {CustomPlanMealAnswerScreen} from './CustomPlanMealAnswerScreen';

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

const navigation = {navigate: jest.fn(), popTo: jest.fn(), goBack: jest.fn()};
const refetch = jest.fn();
const answerSuggestion = jest.fn();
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
  quantity: 2,
  unitPrice: '140',
  status: 'SUGGESTED',
  answerBy: '2026-12-02T06:00:00Z',
  replacementUsed: false,
  suggestion: null,
  ...over,
});
const suggestion = (over: Partial<PlanRequestSuggestion> = {}): PlanRequestSuggestion => ({
  id: 's1',
  kind: 'DISH',
  menuItemId: 'd2',
  itemName: 'Paneer Thali',
  unitPrice: '160',
  isoDayOfWeek: null,
  mealSlotCode: null,
  swapWithMealId: null,
  note: 'Fresh paneer today',
  status: 'WAITING_CUSTOMER',
  ...over,
});
const request = (meals: PlanRequestMeal[], over: Partial<PlanRequest> = {}): PlanRequest => ({
  id: 'r1',
  status: 'WAITING',
  closeReason: null,
  billingPeriod: 'WEEKLY',
  weeks: 1,
  deliveryAddressId: 'a1',
  payBy: null,
  weeklyPrice: '600',
  totalPrice: '600',
  currency: 'INR',
  createdAt: '2026-12-01T06:00:00Z',
  meals,
  ...over,
});

function given(data: PlanRequest | undefined) {
  jest.mocked(queries.usePlanRequestQuery).mockReturnValue({
    data,
    isError: false,
    isRefetching: false,
    refetch,
  } as never);
  jest.mocked(queries.usePlanRequestActions).mockReturnValue({
    cancel,
    answerSuggestion,
    replaceChef: jest.fn(),
    pending: false,
  } as never);
}

let tree: renderer.ReactTestRenderer | undefined;
function render(mealId = 'm1') {
  act(() => {
    tree = renderer.create(
      <CustomPlanMealAnswerScreen
        navigation={navigation as never}
        route={{key: 'r', name: 'CustomPlanMealAnswer', params: {requestId: 'r1', mealId}} as never}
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

describe('CustomPlanMealAnswerScreen', () => {
  it('aDishSuggestionShowsAskedAndOfferedWithThePriceChange', () => {
    given(request([meal({suggestion: suggestion()})]));
    const t = texts(render());
    expect(t).toContain('Monday lunch');
    expect(t).toContain('Lakshmi Kitchen suggests a change');
    expect(t).toContain('"Fresh paneer today"');
    expect(t.some(x => x.startsWith('Answer by '))).toBe(true);
    expect(t).toContain('You asked');
    expect(t).toContain('Chef offers');
    expect(t).toContain('Veg Thali');
    expect(t).toContain('Paneer Thali');
    expect(t).toContain('Plan price now');
    expect(t).toContain('With Paneer Thali');
    expect(t).toContain('₹600 a week');
    expect(t).toContain('₹640 a week');
    expect(t).toContain('Cancel whole request');
  });

  it('acceptingADishSuggestionCallsAccept', async () => {
    answerSuggestion.mockResolvedValue(undefined);
    given(request([meal({suggestion: suggestion()})]));
    const root = render();
    await act(async () => {
      byLabel(root, 'Accept Paneer Thali').props.onPress();
    });
    expect(answerSuggestion).toHaveBeenCalledWith('m1', 'ACCEPT');
    expect(navigation.popTo).toHaveBeenCalledWith('CustomPlanRequest', {requestId: 'r1'});
  });

  it('aSlotOnlySuggestionAcceptsTheNewSlot', () => {
    given(
      request([
        meal({
          suggestion: suggestion({
            kind: 'SLOT',
            menuItemId: null,
            itemName: null,
            unitPrice: null,
            isoDayOfWeek: 2,
            mealSlotCode: 'DINNER',
          }),
        }),
      ]),
    );
    const root = render();
    expect(byLabel(root, 'Accept Tuesday dinner')).toBeDefined();
    expect(texts(root)).not.toContain('Plan price now');
  });

  it('chooseAnotherChefIsHiddenAfterTheOneReplacement', () => {
    given(request([meal({suggestion: suggestion()})]));
    let root = render();
    act(() => byLabel(root, 'Choose another chef for Monday').props.onPress());
    expect(navigation.navigate).toHaveBeenCalledWith('CustomPlanPickChef', {
      isoDayOfWeek: 1,
      replace: {requestId: 'r1', mealId: 'm1', mealSlotCode: 'LUNCH'},
    });
    act(() => tree?.unmount());
    given(request([meal({replacementUsed: true, suggestion: suggestion()})]));
    root = render();
    expect(byLabel(root, 'Choose another chef for Monday')).toBeUndefined();
  });

  const swapRequest = () =>
    request([
      meal({
        suggestion: suggestion({
          kind: 'SWAP',
          menuItemId: null,
          itemName: null,
          unitPrice: null,
          note: null,
          swapWithMealId: 'm2',
        }),
      }),
      meal({
        id: 'm2',
        isoDayOfWeek: 3,
        mealSlotCode: 'DINNER',
        kitchenId: 'k2',
        kitchenName: 'Anand Kitchen',
        itemName: 'Dosa',
        status: 'ACCEPTED',
        suggestion: null,
      }),
    ]);

  it('aSwapShowsNowAndAfter', () => {
    given(swapRequest());
    const t = texts(render());
    expect(t).toContain('Swap days?');
    expect(t).toContain('Lakshmi Kitchen cannot cook on Monday');
    expect(t).toContain('They ask to cook on Wednesday dinner instead.');
    expect(t).toContain('Your plan now');
    expect(t).toContain('After swap');
    expect(t.filter(x => x === 'Monday lunch')).toHaveLength(2);
    expect(t.filter(x => x === 'Wednesday dinner')).toHaveLength(2);
    expect(t).toContain(
      'Same dishes, same price. If you agree, we ask Anand Kitchen to move. If they say no, your plan stays as it is and Lakshmi Kitchen must accept Monday or say no.',
    );
  });

  it('aSwapWithANewDishShowsTheDishAndThePrice', () => {
    const base = swapRequest();
    base.meals[0].suggestion = {
      ...base.meals[0].suggestion!,
      menuItemId: 'd2',
      itemName: 'Paneer Thali',
      unitPrice: '160',
    };
    given(base);
    const t = texts(render());
    expect(t).toContain('Paneer Thali');
    expect(t.some(x => x.startsWith('Same dishes, same price.'))).toBe(false);
    expect(t).toContain(
      'Lakshmi Kitchen also changes the dish to Paneer Thali. If you agree, we ask Anand Kitchen to move. If they say no, your plan stays as it is and Lakshmi Kitchen must accept Monday or say no.',
    );
    expect(t).toContain('Plan price now');
    expect(t).toContain('With Paneer Thali');
    expect(t).toContain('₹640 a week');
  });

  it('keepMyPlanDeclinesTheSwap', async () => {
    answerSuggestion.mockResolvedValue(undefined);
    given(swapRequest());
    const root = render();
    await act(async () => {
      byLabel(root, 'Agree and ask Anand Kitchen').props.onPress();
    });
    expect(answerSuggestion).toHaveBeenLastCalledWith('m1', 'ACCEPT');
    await act(async () => {
      byLabel(root, 'Keep my plan as it is').props.onPress();
    });
    expect(answerSuggestion).toHaveBeenLastCalledWith('m1', 'DECLINE');
  });

  it('aRejectedMealOffersAnotherChefWithTheDeadline', () => {
    given(
      request([
        meal({status: 'REJECTED'}),
        meal({id: 'm2', isoDayOfWeek: 2}),
        meal({id: 'm3', isoDayOfWeek: 3}),
      ]),
    );
    const root = render();
    const t = texts(root);
    expect(t).toContain('Monday lunch');
    expect(t).toContain('Lakshmi Kitchen cannot take this meal.');
    expect(t).toContain('Said no');
    expect(t).toContain('Pick another chef for this meal');
    expect(t).toContain('You can replace the chef once. Your 2 other meals stay as they are while you choose.');
    expect(
      t.some(
        x =>
          x.startsWith('If you do not choose by ') &&
          x.endsWith(', the whole request is cancelled and all chefs are told.'),
      ),
    ).toBe(true);
    act(() => byLabel(root, 'Choose another chef').props.onPress());
    expect(navigation.navigate).toHaveBeenCalledWith('CustomPlanPickChef', {
      isoDayOfWeek: 1,
      replace: {requestId: 'r1', mealId: 'm1', mealSlotCode: 'LUNCH'},
    });
  });

  it('cancelWholeRequestAsksFirst', async () => {
    cancel.mockResolvedValue(undefined);
    given(request([meal({status: 'REJECTED'})]));
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const root = render();
    act(() => byLabel(root, 'Cancel whole request').props.onPress());
    expect(cancel).not.toHaveBeenCalled();
    expect(alert.mock.calls[0][0]).toBe('Cancel this request?');
    const buttons = alert.mock.calls[0][2] as {text: string; onPress?: () => void}[];
    await act(async () => {
      buttons.find(b => b.text === 'Cancel request')!.onPress!();
    });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(navigation.popTo).toHaveBeenCalledWith('CustomPlanRequest', {requestId: 'r1'});
    alert.mockRestore();
  });

  it('aMealThatNoLongerNeedsAnAnswerSaysSo', () => {
    given(request([meal({status: 'ACCEPTED'})]));
    const root = render();
    expect(texts(root)).toContain('This meal no longer needs your answer.');
    act(() => byLabel(root, 'Back to your request').props.onPress());
    expect(navigation.popTo).toHaveBeenCalledWith('CustomPlanRequest', {requestId: 'r1'});
  });

  it('aConflictShowsTheMessageAndRefreshes', async () => {
    answerSuggestion.mockRejectedValue(new AppApiError('CONFLICT', 'The chef already changed this.', 409));
    given(request([meal({suggestion: suggestion()})]));
    const root = render();
    await act(async () => {
      byLabel(root, 'Accept Paneer Thali').props.onPress();
    });
    expect(texts(root)).toContain('The chef already changed this.');
    expect(refetch).toHaveBeenCalled();
    expect(navigation.popTo).not.toHaveBeenCalled();
  });
});
