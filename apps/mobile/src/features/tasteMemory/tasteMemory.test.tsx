import React from 'react';
import {Text} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {menuOptionsApi} from '../menuOptions/api/menuOptionsApi';
import {CustomerTasteScreen} from './CustomerTasteScreen';
import {EMPTY_TASTE, parseRememberedDishes, parseTasteProfile, tasteMemoryApi} from './tasteMemory';

jest.mock('../../core/advanced/advancedFeatures', () => ({useAdvancedFeature: () => true}));
jest.mock('../customerSettings/screens/CustomerSettingsLegacyScreens', () => ({
  ChildScaffold: ({children, footer}: {children: React.ReactNode; footer: React.ReactNode}) => [children, footer],
}));
jest.mock('../customerOrders/components/CustomerOrderMenuItemImage', () => ({CustomerOrderMenuItemImage: () => null}));
jest.mock('../dishDetail/query/dishDetailQueries', () => ({
  useCustomerDishDetailQuery: () => ({data: {itemName: 'Chicken biryani'}, isError: false}),
}));

let tree: renderer.ReactTestRenderer;
const texts = () => tree.root.findAllByType(Text).map(node => [node.props.children].flat().join(''));
const press = async (name: string) => {
  const target = tree.root.find(node => typeof node.props.onPress === 'function' && [node.props.accessibilityLabel, node.props.label].includes(name));
  await act(async () => target.props.onPress());
};
const mount = async () => {
  await act(async () => {
    tree = renderer.create(<CustomerTasteScreen />);
  });
};

beforeEach(() => {
  jest.restoreAllMocks();
  jest.spyOn(tasteMemoryApi, 'profile').mockResolvedValue({spice: 'MILD', oil: null, note: ''});
  jest.spyOn(tasteMemoryApi, 'dishes').mockResolvedValue([{menuItemId: 'dish-1', choiceIds: ['full']}]);
  jest.spyOn(menuOptionsApi, 'lookup').mockResolvedValue([
    {
      menuItemId: 'dish-1',
      version: 1,
      mealPeriods: [],
      groups: [{id: 'size', name: 'Size', minSelect: 1, maxSelect: 1, choices: [{id: 'full', name: 'Full', priceDeltaPaise: 0, available: true}]}],
    },
  ]);
});
afterEach(() => act(() => tree?.unmount()));

it('reads odd answers as nothing saved', () => {
  expect(parseTasteProfile(null)).toBeNull();
  expect(parseTasteProfile({spice: 'EXTRA', oil: 'LESS', note: 'x'.repeat(300)})).toEqual({spice: null, oil: 'LESS', note: 'x'.repeat(200)});
  expect(parseTasteProfile({})).toEqual(EMPTY_TASTE);
  expect(parseRememberedDishes([{menuItemId: 'a', choiceIds: ['x', 4]}, {}, null])).toEqual([{menuItemId: 'a', choiceIds: ['x']}]);
  expect(parseRememberedDishes('odd')).toEqual([]);
});

it('saves a changed taste, and a second tap takes a pick off', async () => {
  const save = jest.spyOn(tasteMemoryApi, 'saveProfile').mockImplementation(async profile => profile);
  await mount();
  await press('Spicy');
  await press('Less');
  await press('Less');
  await press('Save');
  expect(save).toHaveBeenCalledWith({spice: 'SPICY', oil: null, note: ''});
  expect(texts()).toContain('Saved');
});

it('lists remembered dishes with their choices, and keeps one that could not be forgotten', async () => {
  const forget = jest.spyOn(tasteMemoryApi, 'forget').mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(undefined);
  await mount();
  expect(texts()).toEqual(expect.arrayContaining(['Chicken biryani', 'Full']));
  await press('Forget Chicken biryani');
  expect(texts()).toEqual(expect.arrayContaining(['Chicken biryani', 'That dish was not forgotten. Check your connection and try again.']));
  await press('Forget Chicken biryani');
  expect(forget).toHaveBeenLastCalledWith('dish-1');
  expect(texts()).not.toContain('Chicken biryani');
});

it('offers to try again when nothing could be read', async () => {
  jest.mocked(tasteMemoryApi.profile).mockRejectedValueOnce(new Error('offline'));
  await mount();
  expect(texts()).not.toContain('Spice');
  const retry = tree.root.find(node => typeof node.props.onRetry === 'function');
  await act(async () => retry.props.onRetry());
  expect(texts()).toContain('Spice');
});
