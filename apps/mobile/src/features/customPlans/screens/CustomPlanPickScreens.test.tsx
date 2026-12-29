import React from 'react';
import {Text} from 'react-native';
import renderer, {act, type ReactTestInstance} from 'react-test-renderer';
import {AppApiError} from '../../../core/http/apiError';
import * as queries from '../query/customPlanQueries';
import * as draftModule from '../state/CustomPlanDraftContext';
import * as profileQueries from '../../kitchenProfile/query/kitchenProfileQueries';
import * as checkout from '../../customerSubscription/state/MealPlanCheckoutContext';
import {CustomPlanPickChefScreen} from './CustomPlanPickChefScreen';
import {CustomPlanPickDishScreen} from './CustomPlanPickDishScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: require('react-native').View,
  useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0}),
}));
jest.mock('../../../design/reducedMotion', () => ({useReducedMotionPreference: () => true}));
jest.mock('../query/customPlanQueries');
jest.mock('../state/CustomPlanDraftContext');
jest.mock('../../kitchenProfile/query/kitchenProfileQueries');
jest.mock('../../customerSubscription/state/MealPlanCheckoutContext');
jest.mock('../../customerAddresses/query/customerAddressQueries', () => ({
  useCustomerAddressesQuery: () => ({refetch: jest.fn()}),
}));

const navigation = {navigate: jest.fn(), popTo: jest.fn(), goBack: jest.fn(), pop: jest.fn()};
const putMeal = jest.fn();
const replaceChef = jest.fn();

const chef = (over: object = {}) => ({
  chefIdentityId: 'chef-1',
  kitchenId: 'k-1',
  kitchenName: 'Lakshmi',
  distanceMeters: 1200,
  full: false,
  blockedMenuItemIds: ['m-blocked'],
  ...over,
});
const dish = (id: string, name: string, price: number) => ({
  id,
  itemName: name,
  description: 'Tasty',
  category: 'Meals',
  foodType: 'VEG',
  price: {amount: price, currency: 'INR'},
  servesCount: null,
  preparationTimeMinutes: null,
  spiceLevel: null,
  images: [{id: 'i', url: '/api/img/1', primary: true, sortOrder: 0}],
});

const requestData = (quantity = 1) => ({
  data: {deliveryAddressId: 'a-req', meals: [{id: 'ml1', quantity}]},
  isLoading: false,
  isError: false,
  refetch: jest.fn(),
});

function givenChefs(opts: {meals?: object[]; chefs?: object[]; address?: object | null} = {}) {
  jest.mocked(queries.usePlanRequestQuery).mockReturnValue(requestData() as never);
  jest.mocked(checkout.useSelectedDeliveryAddress).mockReturnValue({
    address:
      opts.address === undefined
        ? {id: 'a-1', addressLabel: 'HOME', areaName: 'Madhapur'}
        : opts.address,
    addresses: [{id: 'a-req', addressLabel: 'WORK', areaName: 'Gachibowli'}],
    loading: false,
    isError: false,
  } as never);
  jest
    .mocked(draftModule.useCustomPlanDraft)
    .mockReturnValue({meals: opts.meals ?? [], putMeal} as never);
  jest.mocked(queries.useEligibleChefsQuery).mockReturnValue({
    data: opts.chefs ?? [chef()],
    isLoading: false,
    isError: false,
  } as never);
}

function givenDishes(
  data: object[] = [dish('m-1', 'Veg Thali', 140), dish('m-2', 'Biryani', 150), dish('m-blocked', 'Blocked', 99)],
  replacedQuantity = 1,
  closed = false,
) {
  jest.mocked(queries.usePlanRequestQuery).mockReturnValue(requestData(replacedQuantity) as never);
  jest.mocked(draftModule.useCustomPlanDraft).mockReturnValue({meals: [], putMeal} as never);
  jest.mocked(profileQueries.useCustomerKitchenProfileQuery).mockReturnValue({
    data: {closed, menuItems: data},
    isLoading: false,
    isError: false,
  } as never);
  jest.mocked(queries.usePlanRequestActions).mockReturnValue({replaceChef, pending: false} as never);
}

let tree: renderer.ReactTestRenderer | undefined;
function mount(el: React.ReactElement) {
  act(() => {
    tree = renderer.create(el);
  });
  return tree!.root;
}
const chefScreen = (params: object) =>
  mount(
    <CustomPlanPickChefScreen
      navigation={navigation as never}
      route={{key: 'r', name: 'CustomPlanPickChef', params} as never}
    />,
  );
const dishParams = {
  isoDayOfWeek: 3,
  mealSlotCode: 'LUNCH',
  chefIdentityId: 'chef-1',
  kitchenId: 'k-1',
  kitchenName: 'Lakshmi',
  blockedMenuItemIds: ['m-blocked'],
};
const dishScreen = (params: object = dishParams) =>
  mount(
    <CustomPlanPickDishScreen
      navigation={navigation as never}
      route={{key: 'r', name: 'CustomPlanPickDish', params} as never}
    />,
  );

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
const press = (node: ReactTestInstance) =>
  act(() => {
    node.props.onPress();
  });
const lastSlot = () => jest.mocked(queries.useEligibleChefsQuery).mock.calls.at(-1)![0];

describe('CustomPlanPickChefScreen', () => {
  it('slotsAlreadyUsedThatDayAreDisabled', () => {
    givenChefs({
      meals: [
        {isoDayOfWeek: 3, mealSlotCode: 'BREAKFAST'},
        {isoDayOfWeek: 2, mealSlotCode: 'LUNCH'},
      ],
    });
    const root = chefScreen({isoDayOfWeek: 3});
    expect(texts(root)).toContain('Wednesday');
    expect(byLabel(root, 'Breakfast').props.accessibilityState.disabled).toBe(true);
    expect(byLabel(root, 'Lunch').props.accessibilityState.disabled).toBe(false);
    expect(lastSlot()).toEqual({addressId: 'a-1', isoDayOfWeek: 3, mealSlotCode: 'LUNCH'});
    press(byLabel(root, 'Dinner'));
    expect(lastSlot()).toEqual({addressId: 'a-1', isoDayOfWeek: 3, mealSlotCode: 'DINNER'});
    expect(texts(root)).toContain('Chefs near Home, Madhapur who cook dinner on Wednesdays.');
  });

  it('aFullChefCannotBeChosen', () => {
    givenChefs({meals: [{isoDayOfWeek: 3, mealSlotCode: 'BREAKFAST'}], chefs: [chef({full: true})]});
    const root = chefScreen({isoDayOfWeek: 3});
    expect(texts(root)).toContain('Full on Wednesday lunch');
    const row = byLabel(root, 'Lakshmi, Full on Wednesday lunch');
    expect(row.props.accessibilityState.disabled).toBe(true);
    expect(row.props.disabled).toBe(true);
  });

  it('choosingAChefOpensItsDishesWithoutBlockedOnes', () => {
    givenChefs({meals: [{isoDayOfWeek: 3, mealSlotCode: 'BREAKFAST'}]});
    const root = chefScreen({isoDayOfWeek: 3});
    expect(texts(root)).toContain('1.2 km');
    press(byLabel(root, 'Lakshmi, 1.2 km'));
    expect(navigation.navigate).toHaveBeenCalledWith('CustomPlanPickDish', {
      isoDayOfWeek: 3,
      mealSlotCode: 'LUNCH',
      chefIdentityId: 'chef-1',
      kitchenId: 'k-1',
      kitchenName: 'Lakshmi',
      blockedMenuItemIds: ['m-blocked'],
    });
  });

  it('noAddressAsksToChooseOne', () => {
    givenChefs({address: null});
    const root = chefScreen({isoDayOfWeek: 3});
    expect(texts(root)).toContain('Choose a delivery address first.');
    expect(lastSlot()).toBeNull();
    press(byLabel(root, 'Choose address'));
    expect(navigation.navigate).toHaveBeenCalledWith('MealPlanAddress');
  });

  it('replaceModeFixesTheSlotAndNeverTouchesTheDraft', () => {
    givenChefs();
    const root = chefScreen({
      isoDayOfWeek: 3,
      replace: {requestId: 'r1', mealId: 'ml1', mealSlotCode: 'DINNER'},
    });
    expect(byLabel(root, 'Breakfast')).toBeUndefined();
    expect(lastSlot()).toEqual({addressId: 'a-req', isoDayOfWeek: 3, mealSlotCode: 'DINNER'});
    press(byLabel(root, 'Lakshmi, 1.2 km'));
    expect(navigation.navigate.mock.calls[0][1]).toMatchObject({
      mealSlotCode: 'DINNER',
      replace: {requestId: 'r1', mealId: 'ml1'},
    });
    expect(putMeal).not.toHaveBeenCalled();
  });

  it('whileTheAddressesLoadItShowsNoChooseAddressText', () => {
    givenChefs({address: null});
    jest.mocked(checkout.useSelectedDeliveryAddress).mockReturnValue({
      address: null,
      addresses: [],
      loading: true,
      isError: false,
    } as never);
    const root = chefScreen({isoDayOfWeek: 3});
    expect(texts(root)).not.toContain('Choose a delivery address first.');
    expect(byLabel(root, 'Choose address')).toBeUndefined();
  });

  it('anAddressLoadErrorShowsTheBannerWithRetry', () => {
    givenChefs({address: null});
    jest.mocked(checkout.useSelectedDeliveryAddress).mockReturnValue({
      address: null,
      addresses: [],
      loading: false,
      isError: true,
    } as never);
    const root = chefScreen({isoDayOfWeek: 3});
    expect(texts(root).some(x => x.includes('could not be loaded'))).toBe(true);
    expect(texts(root)).not.toContain('Choose a delivery address first.');
  });

  it('replaceModeUsesTheRequestsAddress', () => {
    givenChefs();
    const root = chefScreen({
      isoDayOfWeek: 3,
      replace: {requestId: 'r1', mealId: 'ml1', mealSlotCode: 'DINNER'},
    });
    expect(queries.usePlanRequestQuery).toHaveBeenCalledWith('r1');
    expect(lastSlot()).toEqual({addressId: 'a-req', isoDayOfWeek: 3, mealSlotCode: 'DINNER'});
    expect(texts(root)).toContain('Chefs near Work, Gachibowli who cook dinner on Wednesdays.');
    expect(texts(root)).not.toContain('Choose a delivery address first.');
  });

  it('replaceModeShowsLoadingWhileTheRequestLoads', () => {
    givenChefs({address: null});
    jest
      .mocked(queries.usePlanRequestQuery)
      .mockReturnValue({data: undefined, isLoading: true, isError: false, refetch: jest.fn()} as never);
    const root = chefScreen({
      isoDayOfWeek: 3,
      replace: {requestId: 'r1', mealId: 'ml1', mealSlotCode: 'DINNER'},
    });
    expect(lastSlot()).toBeNull();
    expect(texts(root)).not.toContain('Choose a delivery address first.');
  });

  it('emptyListSaysSo', () => {
    givenChefs({chefs: []});
    expect(texts(chefScreen({isoDayOfWeek: 3}))).toContain(
      'No chef near you cooks this meal on this day yet.',
    );
  });
});

describe('CustomPlanPickDishScreen', () => {
  it('addingADishPutsItInTheDraftAndReturns', () => {
    givenDishes();
    const root = dishScreen();
    const t = texts(root);
    expect(t).toContain('Wednesday lunch');
    expect(t).toContain('Pick one dish');
    expect(t).not.toContain('Blocked');
    expect(t).toContain('Dishes on sale at this kitchen.');
    expect(byLabel(root, 'Add to Wednesday lunch · ₹140')).toBeUndefined();
    press(byLabel(root, 'Add Veg Thali'));
    expect(texts(root)).toContain('Add to Wednesday lunch · ₹140');
    press(byLabel(root, 'Add to Wednesday lunch · ₹140'));
    expect(putMeal).toHaveBeenCalledWith({
      isoDayOfWeek: 3,
      mealSlotCode: 'LUNCH',
      chefIdentityId: 'chef-1',
      kitchenId: 'k-1',
      kitchenName: 'Lakshmi',
      menuItemId: 'm-1',
      itemName: 'Veg Thali',
      unitPrice: 140,
      quantity: 1,
      imageUrl: '/api/img/1',
    });
    expect(navigation.pop).toHaveBeenCalledWith(2);
  });

  it('quantityStaysBetweenOneAndTwenty', () => {
    givenDishes();
    const root = dishScreen();
    press(byLabel(root, 'Add Veg Thali'));
    press(byLabel(root, 'Fewer Veg Thali'));
    expect(byLabel(root, 'Quantity 1')).toBeDefined();
    for (let i = 0; i < 25; i++) {
      press(byLabel(root, 'More Veg Thali'));
    }
    expect(byLabel(root, 'Quantity 20')).toBeDefined();
    expect(texts(root)).toContain('Add to Wednesday lunch · ₹2,800');
    press(byLabel(root, 'Add Biryani'));
    expect(byLabel(root, 'Quantity 1')).toBeDefined();
  });

  it('replaceModeAsksTheNewChefAndOpensTheRequest', async () => {
    givenDishes();
    replaceChef.mockResolvedValue(undefined);
    const root = dishScreen({...dishParams, replace: {requestId: 'r1', mealId: 'ml1'}});
    press(byLabel(root, 'Add Biryani'));
    await act(async () => {
      byLabel(root, 'Ask Lakshmi for this meal · ₹150').props.onPress();
    });
    expect(replaceChef).toHaveBeenCalledWith('ml1', {
      chefIdentityId: 'chef-1',
      menuItemId: 'm-2',
      quantity: 1,
    });
    expect(navigation.popTo).toHaveBeenCalledWith('CustomPlanRequest', {requestId: 'r1'});
    expect(putMeal).not.toHaveBeenCalled();
  });

  it('replaceFailureShowsTheServerMessage', async () => {
    givenDishes();
    replaceChef.mockRejectedValue(new AppApiError('X', 'That chef is full.', 409));
    const root = dishScreen({...dishParams, replace: {requestId: 'r1', mealId: 'ml1'}});
    press(byLabel(root, 'Add Biryani'));
    await act(async () => {
      byLabel(root, 'Ask Lakshmi for this meal · ₹150').props.onPress();
    });
    expect(texts(root)).toContain('That chef is full.');
    expect(navigation.popTo).not.toHaveBeenCalled();
  });

  it('replaceModeStartsAtTheMealsQuantity', async () => {
    givenDishes(undefined, 3);
    replaceChef.mockResolvedValue(undefined);
    const root = dishScreen({...dishParams, replace: {requestId: 'r1', mealId: 'ml1'}});
    press(byLabel(root, 'Add Biryani'));
    expect(byLabel(root, 'Quantity 3')).toBeDefined();
    expect(texts(root)).toContain('Ask Lakshmi for this meal · ₹450');
    await act(async () => {
      byLabel(root, 'Ask Lakshmi for this meal · ₹450').props.onPress();
    });
    expect(replaceChef).toHaveBeenCalledWith('ml1', {
      chefIdentityId: 'chef-1',
      menuItemId: 'm-2',
      quantity: 3,
    });
  });

  it('noDishLeftShowsTheEmptyText', () => {
    givenDishes([dish('m-blocked', 'Blocked', 99)]);
    const root = dishScreen();
    expect(texts(root)).toContain('This kitchen has no dish for this meal right now.');
  });
});

it('offers no dish from a kitchen its chef has closed', () => {
  givenDishes(undefined, 1, true);
  const shown = dishScreen().findAllByType(Text).map(node => [node.props.children].flat().join(''));
  expect(shown).toContain('This kitchen has no dish for this meal right now.');
  expect(shown).not.toContain('Biryani');
});
