import React from 'react';
import {Text} from 'react-native';
import renderer, {act, type ReactTestInstance} from 'react-test-renderer';
import type {ChefPlanRequest} from '../api/chefPlanRequestApi';
import {ChefPlanRequestsScreen} from './ChefPlanRequestsScreen';

const mockNavigate = jest.fn();
let mockData: ChefPlanRequest[] = [];
const mockRefetch = jest.fn(async () => undefined);

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({navigate: mockNavigate, goBack: jest.fn()}),
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: require('react-native').View,
  useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0}),
}));
jest.mock('../../../design/reducedMotion', () => ({useReducedMotionPreference: () => true}));
jest.mock('../query/chefPlanRequestQueries', () => ({
  useChefPlanRequestsQuery: () => ({
    data: mockData,
    isLoading: false,
    isError: false,
    isRefetching: false,
    refetch: mockRefetch,
  }),
}));

const meal = (status: string) => ({
  id: `m-${status}`,
  isoDayOfWeek: 1,
  mealSlotCode: 'LUNCH',
  status,
});
const request = (id: string, bucket: ChefPlanRequest['bucket'], extra: Partial<ChefPlanRequest> = {}) =>
  ({
    requestId: id,
    bucket,
    status: 'WAITING',
    customerFirstName: `Cust${id}`,
    customerArea: 'Madhapur',
    billingPeriod: 'WEEKLY',
    weeks: 1,
    weeklyAmount: 780,
    totalAmount: 780,
    answerBy: new Date(Date.now() + 5 * 3600000).toISOString(),
    meals: [meal('WAITING_CHEF')],
    swapQuestions: [],
    ...extra,
  }) as unknown as ChefPlanRequest;

let tree: renderer.ReactTestRenderer;
const textOf = (node: ReactTestInstance) =>
  [node.props.children].flat().filter(c => typeof c === 'string').join('');
const texts = () => tree.root.findAllByType(Text).map(textOf);
const render = () => {
  act(() => {
    tree = renderer.create(<ChefPlanRequestsScreen />);
  });
};
const press = (label: RegExp) =>
  act(() =>
    tree.root
      .findAll(n => typeof n.props.accessibilityLabel === 'string' && label.test(n.props.accessibilityLabel) && typeof n.props.onPress === 'function')[0]
      .props.onPress(),
  );

describe('ChefPlanRequestsScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockData = [];
  });
  afterEach(() => act(() => tree?.unmount()));

  it('listGroupsRequestsIntoThreeSections', () => {
    mockData = [request('A', 'CLOSED'), request('B', 'WAITING_OTHERS'), request('C', 'TO_ANSWER')];
    render();
    const all = texts();
    const order = ['Needs your answer', 'Waiting for others', 'Closed'].map(t => all.indexOf(t));
    expect(order.every(i => i >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(all).toContain('You accepted');
    expect(all).toContain('Waiting for other chefs and payment. Nothing to cook yet.');
    expect(all).toContain('Ended');
    expect(all).toContain('This request is closed.');
    expect(all).toContain('₹780 per week');
    expect(all).toContain('1 week');
    expect(
      tree.root.findAll(n => typeof n.props.accessibilityLabel === 'string' && /^CustC.*left, ₹780 per week$/.test(n.props.accessibilityLabel)).length,
    ).toBeGreaterThan(0);
    press(/CustC/);
    expect(mockNavigate).toHaveBeenCalledWith('ChefPlanRequest', {requestId: 'C'});
  });

  it('hides a section that is empty', () => {
    mockData = [request('C', 'TO_ANSWER')];
    render();
    expect(texts()).not.toContain('Closed');
    expect(texts()).not.toContain('Waiting for others');
  });

  it('aSwapOnlyRequestOpensTheSwapQuestion', () => {
    mockData = [
      request('S', 'TO_ANSWER', {
        meals: [meal('SWAP_ASKED')] as never,
        swapQuestions: [{suggestionId: 'sug-1', mealId: 'm-SWAP_ASKED'}] as never,
      }),
    ];
    render();
    expect(texts()).toContain('Swap question');
    press(/CustS/);
    expect(mockNavigate).toHaveBeenCalledWith('ChefPlanSwapQuestion', {requestId: 'S', suggestionId: 'sug-1'});
  });

  it('emptyListExplains', () => {
    render();
    expect(texts()).toContain('No plan requests yet');
    expect(texts()).toContain('When a customer asks you to cook on their days, it shows here.');
  });
});
