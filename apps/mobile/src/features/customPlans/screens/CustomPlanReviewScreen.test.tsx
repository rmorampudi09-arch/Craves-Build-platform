import React from 'react';
import {Text} from 'react-native';
import renderer, {act, type ReactTestInstance} from 'react-test-renderer';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {AppApiError} from '../../../core/http/apiError';
import {customPlanApi} from '../api/customPlanApi';
import type {DraftMeal} from '../domain/customPlanPresentation';
import {CustomPlanDraftProvider, useCustomPlanDraft} from '../state/CustomPlanDraftContext';
import {useSelectedDeliveryAddress} from '../../customerSubscription/state/MealPlanCheckoutContext';
import {CustomPlanReviewScreen} from './CustomPlanReviewScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: require('react-native').View,
  useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0}),
}));
jest.mock('../../../design/reducedMotion', () => ({useReducedMotionPreference: () => true}));
jest.mock('../api/customPlanApi', () => ({
  ...jest.requireActual('../api/customPlanApi'),
  customPlanApi: {create: jest.fn()},
}));
jest.mock('../query/customPlanQueries', () => ({
  ...jest.requireActual('../query/customPlanQueries'),
  useCustomPlansConfig: () => ({enabled: true, config: {chefAnswerHours: 12}}),
}));
jest.mock('../../customerAddresses/query/customerAddressQueries', () => ({
  useCustomerAddressesQuery: () => ({refetch: jest.fn()}),
}));
jest.mock('../../customerSubscription/state/MealPlanCheckoutContext', () => ({
  useSelectedDeliveryAddress: jest.fn(),
}));

const create = customPlanApi.create as jest.Mock;
const address = {id: 'addr-1', addressLabel: 'Home', areaName: 'Madhapur', city: 'Hyderabad'};

const meal = (over: Partial<DraftMeal> = {}): DraftMeal => ({
  isoDayOfWeek: 1,
  mealSlotCode: 'LUNCH',
  chefIdentityId: 'chef-1',
  kitchenId: 'k-1',
  kitchenName: 'Lakshmi',
  menuItemId: 'm-1',
  itemName: 'Veg Thali',
  unitPrice: 140,
  quantity: 1,
  imageUrl: null,
  ...over,
});

const navigation = {navigate: jest.fn(), popTo: jest.fn(), goBack: jest.fn(), reset: jest.fn()};

let draft: ReturnType<typeof useCustomPlanDraft>;
function Seed({meals}: {meals: DraftMeal[]}) {
  draft = useCustomPlanDraft();
  const {putMeal} = draft;
  React.useEffect(() => {
    meals.forEach(putMeal);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}

let tree: renderer.ReactTestRenderer | undefined;
function render(meals: DraftMeal[]) {
  act(() => {
    tree = renderer.create(
      <QueryClientProvider client={new QueryClient()}>
        <CustomPlanDraftProvider>
          <Seed meals={meals} />
          <CustomPlanReviewScreen
            navigation={navigation as never}
            route={{key: 'r', name: 'CustomPlanReview'} as never}
          />
        </CustomPlanDraftProvider>
      </QueryClientProvider>,
    );
  });
  return tree!.root;
}
const rerender = (meals: DraftMeal[]) => {
  act(() => tree?.unmount());
  return render(meals);
};

beforeEach(() => {
  (useSelectedDeliveryAddress as jest.Mock).mockReturnValue({address});
  create.mockResolvedValue({id: 'req-1'});
});
afterEach(() => {
  act(() => tree?.unmount());
  tree = undefined;
  jest.clearAllMocks();
});

const texts = (root: ReactTestInstance) =>
  root
    .findAllByType(Text)
    .map(n => [n.props.children].flat().filter(c => typeof c === 'string' || typeof c === 'number').join(''));
const byLabel = (root: ReactTestInstance, label: string) =>
  root.findAll(n => typeof n.type !== 'string' && n.props.accessibilityLabel === label)[0];
const send = async (root: ReactTestInstance, label: string) => {
  await act(async () => {
    byLabel(root, label).props.onPress();
  });
};

const TWO = [
  meal({isoDayOfWeek: 2, mealSlotCode: 'DINNER', menuItemId: 'm-3', itemName: 'Roti', chefIdentityId: 'chef-2', quantity: 2}),
  meal(),
  meal({isoDayOfWeek: 1, mealSlotCode: 'BREAKFAST', menuItemId: 'm-2', itemName: 'Idli'}),
];
const SEND = 'Send request to 2 chefs';

describe('CustomPlanReviewScreen', () => {
  it('oneChefGetsNotGet', () => {
    expect(texts(render([meal()])).join('|')).toContain('1 chef gets 12 hours to answer.');
  });

  it('listsMealsInDayAndSlotOrder', () => {
    const t = texts(render(TWO));
    const rows = t.filter(x => x.includes(' · ') && /Idli|Veg Thali|Roti/.test(x));
    expect(rows.map(r => r.split(' · ')[1])).toEqual(['Idli', 'Veg Thali', 'Roti']);
    expect(t).toContain('Check your request');
    expect(t).toContain('1 week · 3 meals a week');
    expect(t).toContain('× 2');
    expect(t).toContain('You do not pay now. 2 chefs get 12 hours to answer. You pay only after every chef accepts. If one chef says no, you can pick another chef once.');
    expect(t).toContain('You pay later');
  });

  it('oneMealSaysMealNotMeals', () => {
    expect(texts(render([meal()]))).toContain('1 week · 1 meal a week');
  });

  it('aDoublePressOnSendMakesOneRequest', async () => {
    let release!: (v: unknown) => void;
    create.mockReturnValue(new Promise(r => (release = r)));
    const root = render(TWO);
    await act(async () => {
      byLabel(root, SEND).props.onPress();
      byLabel(root, SEND).props.onPress();
    });
    expect(create).toHaveBeenCalledTimes(1);
    await act(async () => release({id: 'req-1'}));
  });

  it('whileTheAddressesLoadItSaysLoadingNotChooseOne', () => {
    (useSelectedDeliveryAddress as jest.Mock).mockReturnValue({address: null, loading: true, isError: false});
    const t = texts(render(TWO));
    expect(t).toContain('Loading…');
    expect(t).not.toContain('Choose a delivery address');
  });

  it('anAddressLoadErrorOffersRetry', () => {
    (useSelectedDeliveryAddress as jest.Mock).mockReturnValue({address: null, loading: false, isError: true});
    const root = render(TWO);
    expect(texts(root)).toContain('Your addresses could not be loaded.');
    expect(texts(root)).not.toContain('Choose a delivery address');
  });

  it('sendsTheDraftWithTheChosenAddress', async () => {
    const root = render(TWO);
    await send(root, SEND);
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0]).toEqual({
      deliveryAddressId: 'addr-1',
      billingPeriod: 'WEEKLY',
      meals: [
        {isoDayOfWeek: 1, mealSlotCode: 'BREAKFAST', chefIdentityId: 'chef-1', menuItemId: 'm-2', quantity: 1},
        {isoDayOfWeek: 1, mealSlotCode: 'LUNCH', chefIdentityId: 'chef-1', menuItemId: 'm-1', quantity: 1},
        {isoDayOfWeek: 2, mealSlotCode: 'DINNER', chefIdentityId: 'chef-2', menuItemId: 'm-3', quantity: 2},
      ],
    });
    expect(create.mock.calls[0][1]).toBeTruthy();
  });

  it('aRetryReusesTheSameKey', async () => {
    create.mockRejectedValueOnce(new AppApiError('X', 'nope'));
    const root = render(TWO);
    await send(root, SEND);
    await send(root, SEND);
    expect(create).toHaveBeenCalledTimes(2);
    expect(create.mock.calls[1][1]).toBe(create.mock.calls[0][1]);
  });

  it('aChangedDraftGetsANewKey', async () => {
    create.mockRejectedValue(new AppApiError('X', 'nope'));
    const root = render(TWO);
    await send(root, SEND);
    act(() => draft.putMeal(meal({isoDayOfWeek: 3, menuItemId: 'm-9', itemName: 'Dosa'})));
    await send(root, SEND);
    expect(create.mock.calls[1][1]).not.toBe(create.mock.calls[0][1]);
  });

  it('successClearsTheDraftAndOpensTheRequest', async () => {
    const root = render(TWO);
    await send(root, SEND);
    expect(navigation.reset).toHaveBeenCalledWith({
      index: 1,
      routes: [{name: 'MealPlans'}, {name: 'CustomPlanRequest', params: {requestId: 'req-1'}}],
    });
    expect(draft.meals).toHaveLength(0);
  });

  it('failureKeepsTheDraftAndShowsTheMessage', async () => {
    create.mockRejectedValueOnce(new AppApiError('FULL', 'That chef is full.'));
    const root = render(TWO);
    await send(root, SEND);
    expect(texts(root).some(t => t.includes('That chef is full.'))).toBe(true);
    expect(draft.meals).toHaveLength(3);
    expect(navigation.reset).not.toHaveBeenCalled();
  });

  it('noAddressDisablesSend', () => {
    (useSelectedDeliveryAddress as jest.Mock).mockReturnValue({address: null});
    const root = rerender([meal()]);
    expect(texts(root)).toContain('Choose a delivery address');
    expect(byLabel(root, 'Send request to 1 chef').props.disabled).toBe(true);
  });
});
