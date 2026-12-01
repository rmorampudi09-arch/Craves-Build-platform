import React from 'react';
import {Text} from 'react-native';
import renderer, {act, type ReactTestInstance} from 'react-test-renderer';
import {AppApiError} from '../../../core/http/apiError';
import type {ChefPlanRequest} from '../api/chefPlanRequestApi';
import {ChefPlanRequestScreen} from './ChefPlanRequestScreen';

const mockNavigate = jest.fn();
const mockToast = jest.fn();
const mockRefetch = jest.fn(async () => undefined);
const mockAccept = jest.fn(async (_id: string) => undefined);
const mockReject = jest.fn(async (_id: string) => undefined);
const mockSuggest = jest.fn(async (_id: string, _input: unknown) => undefined);
let mockRequest: ChefPlanRequest | undefined;

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({navigate: mockNavigate, goBack: jest.fn()}),
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: require('react-native').View,
  useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0}),
}));
jest.mock('../../../design/reducedMotion', () => ({useReducedMotionPreference: () => true}));
jest.mock('../../chefShell/components/ui/ChefToast', () => ({
  ...jest.requireActual('../../chefShell/components/ui/ChefToast'),
  useChefToast: () => ({show: mockToast}),
}));
jest.mock('../../chefMenu/state/useChefMenuModel', () => ({
  useChefMenuModel: () => ({
    items: [
      {id: 'd0', itemName: 'Paneer', available: true, images: []},
      {id: 'd1', itemName: 'Veg Thali', available: true, images: []},
    ],
  }),
}));
jest.mock('../query/chefPlanRequestQueries', () => ({
  useChefPlanRequestQuery: () => ({
    data: mockRequest,
    isLoading: false,
    isError: false,
    refetch: mockRefetch,
  }),
  useChefPlanWeekQuery: () => ({data: [], isLoading: false, isError: false, refetch: jest.fn()}),
  useChefPlanRequestActions: () => ({
    accept: mockAccept,
    reject: mockReject,
    suggest: mockSuggest,
    answerSwap: jest.fn(),
    pending: false,
  }),
}));

const meal = (id: string, status: string) => ({
  id,
  isoDayOfWeek: 1,
  mealSlotCode: 'LUNCH',
  menuItemId: 'd0',
  itemName: 'Paneer',
  quantity: 2,
  unitPrice: 140,
  status,
  suggestion: null,
});
const request = (extra: Partial<ChefPlanRequest> = {}) =>
  ({
    requestId: 'r1',
    bucket: 'TO_ANSWER',
    status: 'WAITING',
    customerFirstName: 'Priya',
    customerArea: 'Madhapur',
    billingPeriod: 'FORTNIGHTLY',
    weeks: 2,
    weeklyAmount: 300,
    totalAmount: 600,
    answerBy: new Date(Date.now() + 5 * 3600000).toISOString(),
    meals: [meal('m1', 'WAITING_CHEF')],
    swapQuestions: [],
    ...extra,
  }) as unknown as ChefPlanRequest;

let tree: renderer.ReactTestRenderer;
const textOf = (node: ReactTestInstance) =>
  [node.props.children].flat().filter(c => typeof c === 'string').join('');
const texts = () => tree.root.findAllByType(Text).map(textOf);
const render = () => {
  act(() => {
    tree = renderer.create(
      <ChefPlanRequestScreen
        navigation={{navigate: mockNavigate, goBack: jest.fn()} as never}
        route={{key: 'k', name: 'ChefPlanRequest', params: {requestId: 'r1'}} as never}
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
const dialog = () => tree.root.findAll(n => n.props.confirmLabel !== undefined && n.props.title)[0];

describe('ChefPlanRequestScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRequest = request();
  });
  afterEach(() => act(() => tree?.unmount()));

  it('aWaitingMealHasAcceptSuggestReject', () => {
    render();
    const all = texts();
    expect(all).toEqual(
      expect.arrayContaining([
        'Plan request',
        'Priya · Madhapur',
        '2 weeks',
        'Starts within a week after every chef accepts',
        'Your meals each week',
        'Monday lunch',
        'Paneer × 2',
      ]),
    );
    expect(all.some(t => /h left$/.test(t))).toBe(true);
    for (const label of ['Accept Monday lunch', 'Suggest a change for Monday lunch', 'Reject Monday lunch']) {
      expect(find(label)).toHaveLength(1);
    }
    expect(all).toEqual(
      expect.arrayContaining(['Your meals per week', '₹300', '₹600']),
    );
    expect(all.join('|')).toContain("Other chefs cook this customer's other days.");
  });

  it('acceptCallsTheApiAndShowsAToast', async () => {
    render();
    await press('Accept Monday lunch');
    expect(mockAccept).toHaveBeenCalledWith('m1');
    expect(mockToast).toHaveBeenCalledWith('Accepted');
  });

  it('rejectAsksFirst', async () => {
    render();
    await press('Reject Monday lunch');
    expect(mockReject).not.toHaveBeenCalled();
    expect(dialog().props).toMatchObject({
      visible: true,
      title: 'Reject this meal?',
      message: 'The customer can pick another chef once. If they do not, their whole plan ends.',
      confirmLabel: 'Reject',
      cancelLabel: 'Keep',
    });
    await act(async () => {
      dialog().props.onConfirm();
    });
    expect(mockReject).toHaveBeenCalledWith('m1');
    expect(mockToast).toHaveBeenCalledWith('Rejected');
  });

  it('anAnsweredMealShowsItsBadgeAndNoButtons', () => {
    mockRequest = request({meals: [meal('m1', 'ACCEPTED')] as never});
    render();
    expect(texts()).toContain('You accepted');
    expect(find('Accept Monday lunch')).toHaveLength(0);
    expect(find('Reject Monday lunch')).toHaveLength(0);
  });

  it('aConflictRefreshesTheRequest', async () => {
    mockAccept.mockRejectedValueOnce(new AppApiError('MEAL_NOT_OPEN', 'Already answered.', 409));
    render();
    await press('Accept Monday lunch');
    expect(mockRefetch).toHaveBeenCalled();
    expect(texts()).toContain('Already answered.');
  });

  it('aFailedAcceptAlsoShowsAToast', async () => {
    mockAccept.mockRejectedValueOnce(new AppApiError('MEAL_NOT_OPEN', 'Already answered.', 409));
    render();
    await press('Accept Monday lunch');
    expect(texts()).toContain('Already answered.');
    expect(mockToast).toHaveBeenCalledWith('Already answered.');
  });

  it('aSecondPressOnAcceptIsIgnored', async () => {
    let release!: () => void;
    mockAccept.mockImplementationOnce(() => new Promise<undefined>(r => (release = () => r(undefined))));
    render();
    await act(async () => {
      find('Accept Monday lunch')[0].props.onPress();
      find('Accept Monday lunch')[0].props.onPress();
    });
    expect(mockAccept).toHaveBeenCalledTimes(1);
    await act(async () => release());
  });

  it('hidesSuggestAfterSuggestionAlreadyUsed', async () => {
    mockSuggest.mockRejectedValueOnce(
      new AppApiError('SUGGESTION_ALREADY_USED', 'You already suggested.', 409),
    );
    render();
    await press('Suggest a change for Monday lunch');
    await press('Veg Thali');
    await press('Send suggestion');
    expect(mockRefetch).toHaveBeenCalled();
    expect(find('Suggest a change for Monday lunch')).toHaveLength(0);
    expect(find('Accept Monday lunch')).toHaveLength(1);
  });

  it('suggestSendsAndToasts', async () => {
    render();
    await press('Suggest a change for Monday lunch');
    await press('Veg Thali');
    await press('Send suggestion');
    expect(mockSuggest).toHaveBeenCalledWith('m1', {menuItemId: 'd1'});
    expect(mockToast).toHaveBeenCalledWith('Suggestion sent');
  });

  it('aSwapQuestionOpensTheAnswerScreen', async () => {
    mockRequest = request({
      swapQuestions: [{suggestionId: 's1', mealId: 'm1'}] as never,
    });
    render();
    expect(texts()).toContain('Swap question');
    await press('Answer');
    expect(mockNavigate).toHaveBeenCalledWith('ChefPlanSwapQuestion', {
      requestId: 'r1',
      suggestionId: 's1',
    });
  });

  it('aClosedRequestHasNoButtons', () => {
    mockRequest = request({bucket: 'CLOSED', status: 'REJECTED', answerBy: null});
    render();
    expect(texts()).toContain('This request is closed.');
    for (const label of ['Accept Monday lunch', 'Suggest a change for Monday lunch', 'Reject Monday lunch']) {
      expect(find(label)).toHaveLength(0);
    }
    expect(texts().some(t => /left$/.test(t))).toBe(false);
  });
});
