import React from 'react';
import {Text} from 'react-native';
import renderer, {act, type ReactTestInstance} from 'react-test-renderer';
import {AppApiError} from '../../../core/http/apiError';
import type {ChefPlanRequest} from '../api/chefPlanRequestApi';
import {ChefPlanSwapQuestionScreen} from './ChefPlanSwapQuestionScreen';

const mockNavigate = jest.fn();
const mockPopTo = jest.fn();
const mockToast = jest.fn();
const mockRefetch = jest.fn(async () => undefined);
const mockAnswerSwap = jest.fn(async (_id: string, _answer: string) => undefined);
let mockRequest: ChefPlanRequest | undefined;

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: require('react-native').View,
  useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0}),
}));
jest.mock('../../../design/reducedMotion', () => ({useReducedMotionPreference: () => true}));
jest.mock('../../chefShell/components/ui/ChefToast', () => ({
  ...jest.requireActual('../../chefShell/components/ui/ChefToast'),
  useChefToast: () => ({show: mockToast}),
}));
jest.mock('../query/chefPlanRequestQueries', () => ({
  useChefPlanRequestQuery: () => ({
    data: mockRequest,
    isLoading: false,
    isError: false,
    refetch: mockRefetch,
  }),
  useChefPlanRequestActions: () => ({answerSwap: mockAnswerSwap, pending: false}),
}));

const request = (extra: Partial<ChefPlanRequest> = {}) =>
  ({
    requestId: 'r1',
    bucket: 'TO_ANSWER',
    status: 'WAITING',
    customerFirstName: 'Priya',
    customerArea: 'Madhapur',
    billingPeriod: 'FORTNIGHTLY',
    weeks: 2,
    answerBy: null,
    meals: [
      {
        id: 'm1',
        isoDayOfWeek: 4,
        mealSlotCode: 'LUNCH',
        menuItemId: 'd0',
        itemName: 'Chicken Curry Meal',
        quantity: 1,
        unitPrice: 140,
        status: 'ACCEPTED',
        suggestion: null,
      },
    ],
    swapQuestions: [
      {
        suggestionId: 's1',
        mealId: 'm1',
        fromIsoDayOfWeek: 4,
        fromMealSlotCode: 'LUNCH',
        toIsoDayOfWeek: 3,
        toMealSlotCode: 'LUNCH',
        answerBy: new Date(Date.now() + 5 * 3600000).toISOString(),
      },
    ],
    ...extra,
  }) as unknown as ChefPlanRequest;

let tree: renderer.ReactTestRenderer;
const textOf = (node: ReactTestInstance) =>
  [node.props.children].flat().filter(c => typeof c === 'string').join('');
const texts = () => tree.root.findAllByType(Text).map(textOf);
const render = () => {
  act(() => {
    tree = renderer.create(
      <ChefPlanSwapQuestionScreen
        navigation={{navigate: mockNavigate, popTo: mockPopTo, goBack: jest.fn()} as never}
        route={{key: 'k', name: 'ChefPlanSwapQuestion', params: {requestId: 'r1', suggestionId: 's1'}} as never}
      />,
    );
  });
};
const find = (label: string) =>
  tree.root.findAll(
    n =>
      n.props.accessibilityLabel === label &&
      typeof n.props.onPress === 'function' &&
      n.parent?.props.accessibilityLabel !== label,
  );
const press = async (label: string) => {
  await act(async () => {
    find(label)[0].props.onPress();
  });
};

describe('ChefPlanSwapQuestionScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRequest = request();
  });
  afterEach(() => act(() => tree?.unmount()));

  it('asksToMoveFromOneSlotToTheOther', () => {
    render();
    const all = texts();
    expect(all).toEqual(
      expect.arrayContaining([
        'Swap question',
        'Priya · Madhapur asks',
        'Can you cook on Wednesday lunch instead of Thursday lunch?',
        'You accepted',
        'Thursday lunch',
        'New day',
        'Wednesday lunch',
        'Same dish, same price, every week of the plan. If you say no, your Thursday meal stays as it is. No answer in time counts as no.',
      ]),
    );
    expect(all.filter(t => t === 'Chicken Curry Meal × 1')).toHaveLength(2);
    expect(all.some(t => t.startsWith('Answer by '))).toBe(true);
    expect(find('Yes, move to Wednesday')).toHaveLength(1);
    expect(find('No, keep Thursday')).toHaveLength(1);
  });

  it('yesAnswersYesAndGoesBack', async () => {
    render();
    await press('Yes, move to Wednesday');
    expect(mockAnswerSwap).toHaveBeenCalledWith('s1', 'YES');
    expect(mockToast).toHaveBeenCalledWith('Moved');
    expect(mockPopTo).toHaveBeenCalledWith('ChefPlanRequests');
  });

  it('noAnswersNo', async () => {
    render();
    await press('No, keep Thursday');
    expect(mockAnswerSwap).toHaveBeenCalledWith('s1', 'NO');
    expect(mockToast).toHaveBeenCalledWith('Kept as it was');
    expect(mockPopTo).toHaveBeenCalledWith('ChefPlanRequests');
  });

  it('aClosedQuestionSaysSo', async () => {
    mockRequest = request({swapQuestions: []});
    render();
    expect(texts()).toContain('This swap question is closed.');
    expect(find('Yes, move to Wednesday')).toHaveLength(0);
    await press('Back to requests');
    expect(mockPopTo).toHaveBeenCalledWith('ChefPlanRequests');
  });

  it('fullKitchenErrorIsShown', async () => {
    mockAnswerSwap.mockRejectedValueOnce(
      new AppApiError('CHEF_FULL', 'Your kitchen is full that day.', 409),
    );
    render();
    await press('Yes, move to Wednesday');
    expect(texts()).toContain('Your kitchen is full that day.');
    expect(mockRefetch).toHaveBeenCalled();
    expect(mockPopTo).not.toHaveBeenCalled();
    expect(mockToast).not.toHaveBeenCalled();
  });

  it('aSecondPressWhileSendingIsIgnored', async () => {
    let release: () => void = () => undefined;
    mockAnswerSwap.mockImplementationOnce(() => new Promise<undefined>(r => (release = () => r(undefined))));
    render();
    await act(async () => {
      find('Yes, move to Wednesday')[0].props.onPress();
      find('No, keep Thursday')[0].props.onPress();
    });
    expect(mockAnswerSwap).toHaveBeenCalledTimes(1);
    await act(async () => release());
  });
});
