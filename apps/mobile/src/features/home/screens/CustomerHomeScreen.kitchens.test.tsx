import React from 'react';
import {Text} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {CustomerHomeScreen} from './CustomerHomeScreen';
import type {HomeKitchenCardModel} from '../../chefDiscovery/chefDiscoveryPresentation';
import {discoveryFilterReducer} from '../../discoveryFilters/state/discoveryFilterSlice';

function mockStub() {
  return new Proxy({__esModule: true} as Record<string, unknown>, {
    get: (target, key) => (key in target ? target[key as string] : () => null),
  });
}
const mockNavigate = jest.fn();
const mockKitchenQuery = jest.fn((options: Record<string, unknown>) => mockAnswer(options));
let mockKitchens: Record<string, unknown>[] = [];
let mockDishes: Record<string, unknown>[] = [];
let mockFailed = false;
let mockFilters = discoveryFilterReducer(undefined, {type: 'init'});
let mockSelectCategory: (category: string | null) => void = () => undefined;
const mockAnswer = (_options: Record<string, unknown>) => ({
  data: mockFailed ? undefined : {pages: [{kitchens: mockKitchens}]},
  error: mockFailed ? new Error('down') : null,
  hasNextPage: false,
  isFetchingNextPage: false,
  isPending: false,
  isRefetching: false,
  isSuccess: !mockFailed,
  locationRequired: false,
  refetch: jest.fn(),
  fetchNextPage: jest.fn(),
});
jest.mock('../../accountDeletion/state/useDeletionStripVisible', () => ({useDeletionStripVisible: () => false}));
jest.mock('../../../design/reducedMotion', () => ({useReducedMotionPreference: () => false}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: require('react-native').View,
  useSafeAreaInsets: () => ({top: 0, right: 0, bottom: 0, left: 0}),
}));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({navigate: mockNavigate}),
  useFocusEffect: (effect: () => void | (() => void)) => require('react').useEffect(effect, [effect]),
}));
jest.mock('@tanstack/react-query', () => ({useQueryClient: () => ({invalidateQueries: jest.fn()})}));
const mockLocation = {addressId: 'a1', displayName: 'Tolichowki', label: 'HOME', latitude: 17.4, longitude: 78.4};
jest.mock('../../../app/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (select: (state: unknown) => unknown) =>
    select({auth: {identity: {id: 'u1'}}, customerShell: {selectedLocation: mockLocation}, discoveryFilters: mockFilters}),
}));
jest.mock('../../../app/navigation/CustomerBottomNavController', () => ({useCustomerBottomNavScroll: () => ({onScroll: jest.fn()})}));
jest.mock('../../customerShell/hooks/useCustomerHeaderState', () => ({browsingLocationLabel: () => '', useCustomerHeaderState: () => ({})}));
jest.mock('../../favorites/query/homeFavoriteQueries', () => ({
  useFavoriteKitchensQuery: () => ({identityId: 'u1', items: []}),
  useToggleFavoriteKitchen: () => ({mutate: jest.fn()}),
}));
jest.mock('../../dishLabels/state/nearbyDishLabels', () => ({useNearbyDishLabels: () => ({pending: false, labels: null})}));
jest.mock('../../discoverySearch/hooks/useDiscoverySearchSession', () => ({
  useDiscoverySearchSession: () => ({query: '', draft: '', scrollOffset: 0, clear: jest.fn(), saveScrollOffset: jest.fn()}),
}));
jest.mock('../query/homeFeedQueries', () => ({
  useHomeNearbyDishesQuery: () => ({data: {pages: [{menuItems: mockDishes}]}, error: null, isPending: false, hasNextPage: false, refetch: jest.fn(), fetchNextPage: jest.fn()}),
}));
jest.mock('../../chefDiscovery/query/nearbyChefDiscoveryQueries', () => ({
  useKitchenListRefresh: () => undefined,
  useNearbyChefDiscoveryQuery: (options: Record<string, unknown>) => mockKitchenQuery(options),
}));
jest.mock('../api/launchAlertApi', () => ({launchAlertErrorText: () => '', useLaunchAlert: () => ({})}));
jest.mock('../components/HomeCategoryRail', () => ({
  CATEGORY_RAIL_PINNED_LIFT: 0,
  HomeCategoryRail: ({onSelect}: {onSelect: typeof mockSelectCategory}) => {
    mockSelectCategory = onSelect;
    return null;
  },
}));
jest.mock('../components/PromoCarousel', () => mockStub());
jest.mock('../components/HomeKitchenCard', () => ({HomeKitchenCard: () => null}));
jest.mock('../components/CloudFill', () => ({CLOUD_FILL_MS: 400, CloudFill: () => null}));
jest.mock('../components/HomeFoodTypeMenu', () => mockStub());
jest.mock('../components/HomeComingSoonPage', () => ({HomeComingSoonPage: () => null}));
jest.mock('../query/homeBannerQueries', () => ({homeBannerQueryKey: []}));
jest.mock('react-native-svg', () => mockStub());
jest.mock('../../customerEmptyStates/components/CustomerEmptyState', () => mockStub());
jest.mock('../../customerEmptyStates/customerEmptyStateAdapters', () => ({customerEmptyStateAdapters: {}}));
jest.mock('../../customerShell/components/CustomerHeader', () => mockStub());
jest.mock('../../customerShell/components/CustomerLocationSelector', () => mockStub());

const kitchen = (id: string, availableNow = true) => ({id, kitchenName: id, displayName: null, description: null, distanceMeters: 1, activeMenuItemCount: 1, availableNow});
const dish = (kitchenId: string, price: number, foodType = 'VEG') => ({
  id: `${kitchenId}-${price}`, kitchenId, itemName: `Dish ${kitchenId}`, description: null, category: 'MEALS', foodType, price, currency: 'INR',
  preparationTimeMinutes: 20, spiceLevel: null, distanceMeters: 1, primaryImageUrl: null, kitchenName: kitchenId, kitchenDisplayName: null,
});

let tree: renderer.ReactTestRenderer;
const mount = () => act(() => {
  tree = renderer.create(<CustomerHomeScreen />);
});
const {HomeKitchenCard} = jest.requireMock('../components/HomeKitchenCard') as {HomeKitchenCard: React.ComponentType};
const cards = () => tree.root.findAllByType(HomeKitchenCard).map(node => node.props as {kitchen: HomeKitchenCardModel; onPress: (id: string) => void});
const names = () => cards().map(card => card.kitchen.kitchenName);
const words = () => tree.root.findAllByType(Text).map(node => [node.props.children].flat().join(''));
const {HomeComingSoonPage} = jest.requireMock('../components/HomeComingSoonPage') as {HomeComingSoonPage: React.ComponentType};
const ALL_OFFLINE = 'No kitchen is available right now. You can still open one to see its menu.';

function filter(values: Record<string, unknown>) {
  const none = {diets: [], cuisineIds: [], dietTags: [], minPrice: null, maxPrice: null, maxPreparationTimeMinutes: null, spiceLevel: null, sort: 'RECOMMENDED'};
  const {discoveryFilterActions} = jest.requireActual('../../discoveryFilters/state/discoveryFilterSlice');
  mockFilters = discoveryFilterReducer(undefined, discoveryFilterActions.filtersApplied({surface: 'HOME', scopeKey: 'u1:a1', filters: {...none, ...values}}));
}

describe('kitchens on Home', () => {
  beforeEach(() => {
    mockKitchens = [kitchen('near'), kitchen('far'), kitchen('closed', false)];
    mockDishes = [dish('near', 200), dish('far', 90)];
    mockFailed = false;
    mockFilters = discoveryFilterReducer(undefined, {type: 'init'});
    mockKitchenQuery.mockClear();
    mockNavigate.mockClear();
  });
  afterEach(() => act(() => tree.unmount()));

  it('lists kitchens, live ones first, and no dishes', () => {
    mount();
    expect(words()).toContain('Kitchens near you');
    expect(names()).toEqual(['near', 'far', 'closed']);
    expect(cards()[0]!.kitchen.startingPriceLabel).toBe('Starts from ₹200');
    expect(words().some(text => text.includes('Dish '))).toBe(false);
    expect(words()).not.toContain(ALL_OFFLINE);
    act(() => cards()[2]!.onPress('closed'));
    expect(mockNavigate).toHaveBeenCalledWith('CustomerKitchenProfile', {kitchenId: 'closed'});
  });

  it('says so when every kitchen is closed, not that there are none', () => {
    mockKitchens = [kitchen('closed', false)];
    mount();
    expect(words()).toContain(ALL_OFFLINE);
    expect(names()).toEqual(['closed']);
    expect(tree.root.findAllByType(HomeComingSoonPage)).toHaveLength(0);
  });

  it('keeps the no-kitchens page for an area without any kitchen', () => {
    mockKitchens = [];
    mount();
    expect(tree.root.findAllByType(HomeComingSoonPage)).toHaveLength(1);
  });

  it('asks the server for the kitchens that cook the chosen food', () => {
    mount();
    act(() => mockSelectCategory('Biryani'));
    expect(mockKitchenQuery).toHaveBeenLastCalledWith(expect.not.objectContaining({category: 'Biryani'}));
    expect(mockKitchenQuery).toHaveBeenCalledWith(expect.objectContaining({category: 'Biryani', radiusMeters: 5_000, size: 20}));
  });

  it('puts the cheapest live kitchen first when sorted by price', () => {
    filter({sort: 'PRICE_LOW_TO_HIGH'});
    mockDishes = [dish('far', 90), dish('near', 200)];
    mount();
    expect(names()).toEqual(['far', 'near', 'closed']);
  });

  it('with two food types keeps only kitchens that have a matching dish', () => {
    filter({diets: ['VEG', 'EGG']});
    mockDishes = [dish('near', 200, 'NON_VEG'), dish('far', 90, 'EGG')];
    mount();
    expect(names()).toEqual(['far']);
  });

  it('offers to clear the filters when no kitchen matches, not a coming-soon message', () => {
    filter({maxPrice: 10});
    mockKitchenQuery.mockImplementation(options => (options.maxPrice ? {...mockAnswer(options), data: {pages: [{kitchens: []}]}} : mockAnswer(options)));
    mount();
    expect(words()).toContain('No matching kitchens');
    mockKitchenQuery.mockImplementation(mockAnswer);
  });

  it('shows the error with Try again when the kitchens cannot be loaded', () => {
    mockFailed = true;
    mount();
    expect(words()).toContain('Kitchens could not be loaded');
    expect(names()).toEqual([]);
  });
});
