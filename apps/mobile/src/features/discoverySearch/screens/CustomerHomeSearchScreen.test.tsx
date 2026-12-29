import React from 'react';
import {FlatList, Text} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {DiscoverySearchInput} from '../components/DiscoverySearchInput';
import {CustomerHomeSearchScreen} from './CustomerHomeSearchScreen';

const mockNavigate = jest.fn();
let mockSmart: object | null;
let mockAskOn: boolean;
let mockDishesFailed: boolean;
const mockRefetchDishes = jest.fn(async () => undefined);
const mockPage = {items: []};
let mockKitchens: object | undefined;
jest.mock('@react-navigation/native', () => ({useNavigation: () => ({navigate: mockNavigate, goBack: jest.fn()})}));
jest.mock('../../../app/store/hooks', () => ({
  useAppSelector: (select: (state: unknown) => unknown) =>
    select({customerShell: {selectedLocation: {label: 'Home', latitude: 17.4, longitude: 78.4}}}),
}));
jest.mock('../../../shared/components/ScreenShell', () => ({ScreenShell: 'ScreenShell'}));
jest.mock('../../../shared/components/LifecycleStates', () => ({TerminalState: 'TerminalState'}));
jest.mock('../../chefDiscovery/query/nearbyChefDiscoveryQueries', () => ({useNearbyChefDiscoveryQuery: () => ({data: mockKitchens, isPending: false, refetch: jest.fn(async () => undefined)})}));
jest.mock('../../home/query/homeFeedQueries', () => ({
  useHomeNearbyDishesQuery: () => ({data: {pages: [mockPage]}, isPending: false, isError: mockDishesFailed, refetch: mockRefetchDishes}),
}));
jest.mock('../../home/homePresentation', () => ({
  formatDistance: () => '1.2 km',
  flattenNearbyDishPages: () => [{id: 'plain-1', itemName: 'Plain dal', kitchenName: 'sai', distanceMeters: 1200}],
  filterHomeDishes: (dishes: unknown[], query: string) => (query === 'zzz' ? [] : dishes),
}));
jest.mock('../../smartSearch/FoundDishRow', () => ({FoundDishRow: 'FoundDishRow'}));
jest.mock('../../smartSearch/smartSearch', () => ({useSmartSearch: () => mockSmart, useAskCravesOn: () => mockAskOn}));

let tree: renderer.ReactTestRenderer;
const search = async (words: string) => {
  await act(async () => {
    tree = renderer.create(<CustomerHomeSearchScreen />);
  });
  await act(async () => tree.root.findByType(DiscoverySearchInput).props.onChangeText(words));
};
const texts = () => tree.root.findAllByType(Text).map(node => [node.props.children].flat().join(''));

beforeEach(() => {
  mockNavigate.mockClear();
  mockSmart = null;
  mockAskOn = false;
  mockDishesFailed = false;
  mockKitchens = undefined;
});
afterEach(() => act(() => tree.unmount()));

it('shows what was understood and the dishes found by meaning instead of the name matches', async () => {
  mockSmart = {lookingFor: ['light meals', 'dinner'], dishes: [{menuItemId: 'dish-1'}, {menuItemId: 'dish-2'}]};
  mockAskOn = true;
  await search('light dinner');
  expect(texts()).toEqual(expect.arrayContaining(['Looking for', 'Light meals', 'Dinner', 'Ask Craves instead']));
  expect(texts()).toContain('Showing dishes that deliver to Home. Not what you meant? Try fewer words.');
  expect(texts()).not.toContain('Plain dal');
  expect(tree.root.findAll(node => (node.type as unknown) === 'FoundDishRow')).toHaveLength(2);
});

it('keeps the normal search without them, and hides Ask Craves when it is off', async () => {
  await search('dal');
  expect(texts()).toContain('Plain dal');
  expect(texts()).not.toContain('Ask Craves instead');
  expect(tree.root.findByType(FlatList).props.data).toHaveLength(2);
});

it('offers Ask Craves with the same words when nothing matches', async () => {
  mockAskOn = true;
  await search('zzz');
  const empty = tree.root.find(node => (node.type as unknown) === 'TerminalState');
  expect(empty.props.actionLabel).toBe('Ask Craves instead');
  act(() => empty.props.onAction());
  expect(mockNavigate).toHaveBeenCalledWith('CustomerAskCraves', {text: 'zzz'});
});

it('says the search failed, not that nothing matches, when the dishes did not load', async () => {
  mockDishesFailed = true;
  await search('zzz');
  const failed = tree.root.find(node => (node.type as unknown) === 'TerminalState');
  expect(failed.props.title).toBe('Search didn’t work');
  act(() => failed.props.onAction());
  expect(mockRefetchDishes).toHaveBeenCalled();
});

it('says which kitchens are not available right now', async () => {
  const kitchen = (id: string, availableNow: boolean) => ({id, kitchenName: `sai ${id}`, displayName: null, description: null, distanceMeters: 1200, availableNow});
  mockKitchens = {pages: [{kitchens: [kitchen('open', true), kitchen('closed', false)]}]};
  await search('sai');
  expect(texts()).toEqual(expect.arrayContaining(['Kitchen · 1.2 km away', 'Kitchen · 1.2 km away · Not available right now']));
});
