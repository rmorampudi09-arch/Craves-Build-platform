import React from 'react';
import {StatusBar, StyleSheet, Text} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {CustomerKitchenProfileScreen} from './CustomerKitchenProfileScreen';

let mockStripVisible: boolean;
let mockAvailability: {availableNow: boolean} | null = null;
let mockClosed = false;
const mockMenuCard = jest.fn((_props: {kitchenOffline?: boolean}) => null);

function mockStub() {
  return new Proxy({__esModule: true} as Record<string, unknown>, {
    get: (target, key) => (key in target ? target[key as string] : () => null),
  });
}
jest.mock('../../accountDeletion/state/useDeletionStripVisible', () => ({useDeletionStripVisible: () => mockStripVisible}));
jest.mock('../../../design/reducedMotion', () => ({useReducedMotionPreference: () => false}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: require('react-native').View,
  useSafeAreaInsets: () => ({top: 0, right: 0, bottom: 0, left: 0}),
}));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({navigate: jest.fn(), goBack: jest.fn()}),
  useRoute: () => ({params: {kitchenId: 'k1'}}),
  useFocusEffect: () => undefined,
  useIsFocused: () => true,
}));
jest.mock('../../../app/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (select: (state: unknown) => unknown) => select({cart: {snapshot: null, mutations: {}}}),
}));
jest.mock('../query/kitchenProfileQueries', () => ({
  useCustomerKitchenProfileQuery: () => ({
    data: {
      id: 'k1',
      kitchenName: 'Amma Kitchen',
      displayName: null,
      biography: null,
      location: {areaName: 'Indiranagar', city: 'Bengaluru', state: null},
      joinedAt: null,
      chefPhotoUrl: null,
      kitchenPhotoUrls: ['https://example.com/a.jpg'],
      closed: mockClosed,
      menuItems: [{id: 'd1', itemName: 'Gongura pappu', category: 'MEALS', foodType: 'VEG', preparationTimeMinutes: 20, images: []}],
    },
    error: null,
    isRefetching: false,
    refetch: jest.fn(),
  }),
  useCustomerKitchenAvailabilityQuery: () => ({available: true, data: mockAvailability, refetch: jest.fn()}),
}));
jest.mock('../../favorites/query/customerFavoritesQueries', () => ({
  useCustomerFavoritesQuery: () => ({}),
  useToggleCustomerFavorite: () => ({}),
  isFavoriteMenuItem: () => false,
}));
jest.mock('../../favorites/query/homeFavoriteQueries', () => ({
  useFavoriteKitchensQuery: () => ({items: []}),
  useToggleFavoriteKitchen: () => ({}),
}));
jest.mock('../../reviews/api/publicKitchenReviewsApi', () => ({PUBLIC_KITCHEN_REVIEWS_AVAILABLE: false, publicKitchenReviewsApi: {}}));
jest.mock('expo-blur', () => ({BlurTargetView: require('react-native').View}));
jest.mock('react-native-svg', () => mockStub());
jest.mock('../../cart/components/KitchenSwitchDialog', () => ({askKitchenSwitch: jest.fn()}));
jest.mock('../../cart/components/FloatingCartButton', () => mockStub());
jest.mock('../../customerShell/components/CustomerChefFace', () => mockStub());
jest.mock('../../home/components/KitchenImageCarousel', () => mockStub());
jest.mock('../../favorites/components/CustomerFavoriteHeartButton', () => mockStub());
jest.mock('../components/CustomerKitchenMenuCard', () => ({CustomerKitchenMenuCard: (props: {kitchenOffline?: boolean}) => mockMenuCard(props)}));
jest.mock('../../groupOrders/GroupOrders', () => ({GroupOrdersModal: () => null, useGroupOrdersOn: () => true}));
jest.mock('../../../core/advanced/advancedFeatures', () => ({useAdvancedFeature: () => true}));
jest.mock('../../partyOrders/PartyOrdersFlow', () => mockStub());
jest.mock('../../kitchenLoad/kitchenLoad', () => ({useKitchenLoad: () => ({load: {extraMinutes: 0}})}));
jest.mock('../../reviews/components/ReviewActions', () => mockStub());
jest.mock('../../trustReports/ReportLink', () => mockStub());
jest.mock('../../../shared/components/LiquidGlassSurface', () => ({LiquidGlassSurface: require('react-native').View}));

let tree: renderer.ReactTestRenderer;
const barStyle = () => tree.root.findByType(StatusBar).props.barStyle;

function mount() {
  act(() => {
    tree = renderer.create(<CustomerKitchenProfileScreen />);
  });
}

describe('CustomerKitchenProfileScreen status bar', () => {
  afterEach(() => act(() => tree.unmount()));

  it('goes light over the kitchen photo', () => {
    mockStripVisible = false;
    mount();
    expect(barStyle()).toBe('light-content');
  });

  it('turns dark when the strip appears while the page is open', () => {
    mockStripVisible = false;
    mount();
    mockStripVisible = true;
    act(() => tree.update(<CustomerKitchenProfileScreen />));
    expect(barStyle()).toBe('dark-content');
  });

  it('stays dark while the delete-request strip covers the status bar', () => {
    mockStripVisible = true;
    mount();
    expect(barStyle()).toBe('dark-content');
  });
});

describe('CustomerKitchenProfileScreen for an offline kitchen', () => {
  const words = () => tree.root.findAllByType(Text).map(node => [node.props.children].flat().join(''));
  const show = (availability: typeof mockAvailability, closed = false) => {
    mockStripVisible = false;
    mockAvailability = availability;
    mockClosed = closed;
    mockMenuCard.mockClear();
    mount();
  };
  afterEach(() => {
    act(() => tree.unmount());
    mockAvailability = null;
    mockClosed = false;
  });

  it('offers orders while the kitchen is live', () => {
    show({availableNow: true});
    expect(words()).toEqual(expect.arrayContaining(['Available now', 'Order with friends', 'Plan a party', '20 min']));
    expect(mockMenuCard.mock.calls[0]![0].kitchenOffline).toBe(false);
  });

  it('shows the menu only to look at while the kitchen is paused', () => {
    show({availableNow: false});
    expect(words()).toContain('Not available right now');
    for (const gone of ['Available now', 'Order with friends', 'Plan a party', '20 min']) expect(words()).not.toContain(gone);
    expect(mockMenuCard.mock.calls[0]![0].kitchenOffline).toBe(true);
  });

  it('keeps the colours of the chef face on the page and in the scrolled bar', () => {
    show({availableNow: false});
    const page = tree.root.find(node => typeof node.props.onScroll === 'function');
    act(() => page.props.onScroll({nativeEvent: {contentOffset: {y: 5000}, contentSize: {height: 9000}, layoutMeasurement: {height: 800}}}));
    expect(tree.root.findAll(node => 'fallback' in node.props && 'url' in node.props)).toHaveLength(2);
    const styles = tree.root.findAll(node => Boolean(node.props.style)).map(node => StyleSheet.flatten(node.props.style));
    expect(styles.filter(style => style?.filter || style?.mixBlendMode)).toEqual([]);
  });

  it('treats a closed kitchen as offline until its availability is read', () => {
    show(null, true);
    expect(words()).toContain('Not available right now');
    act(() => tree.unmount());
    show({availableNow: true}, true);
    expect(words()).toContain('Available now');
  });
});
