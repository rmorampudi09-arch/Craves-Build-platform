import React from 'react';
import {Text, TextInput} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {AppApiError} from '../../core/http/apiError';
import {apiClient} from '../../core/http/apiClient';
import {AddToListSheet, FoodListsTab} from './FoodListsUi';
import {foodListFailureText, foodListsApi, parseFoodListDetail} from './foodListsApi';

jest.mock('../../core/advanced/advancedFeatures', () => ({useAdvancedFeature: () => true}));
jest.mock('../../core/http/apiClient', () => ({
  apiClient: {get: jest.fn(), post: jest.fn(), put: jest.fn(), patch: jest.fn(), delete: jest.fn()},
}));
jest.mock('react-native-safe-area-context', () => ({useSafeAreaInsets: () => ({top: 0, right: 0, bottom: 0, left: 0})}));
jest.mock('../../design/reducedMotion', () => ({useReducedMotionPreference: () => true}));

const LIST = '11111111-1111-4111-8111-111111111101';
const DISH = '11111111-1111-4111-8111-111111111201';
const OTHER = '11111111-1111-4111-8111-111111111202';
const BASE = '/api/v1/advanced/food-lists';
const summary = {id: LIST, name: 'Sunday lunch', itemCount: 2, version: 3};
const detail = {
  ...summary,
  items: [
    {menuItemId: DISH, itemName: 'Chicken biryani', availability: 'AVAILABLE', pricePaise: 18000},
    {menuItemId: OTHER, itemName: 'Egg curry', availability: 'UNAVAILABLE', pricePaise: null},
  ],
};
const api = apiClient as unknown as Record<'get' | 'post' | 'put' | 'patch' | 'delete', jest.Mock>;

let tree: renderer.ReactTestRenderer;
const lines = () => tree.root.findAllByType(Text).map(node => [node.props.children].flat().join(''));
const labelled = (label: string) =>
  tree.root.findAll(node => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function')[0];
const press = async (label: string) => {
  await act(async () => {
    labelled(label)!.props.onPress();
  });
};

describe('food lists', () => {
  beforeEach(() => jest.clearAllMocks());
  afterEach(() => tree && act(() => tree.unmount()));

  it('reads a list, keeps unknown availability as unknown and refuses a broken dish row', () => {
    expect(parseFoodListDetail(detail)!.items).toEqual([
      {menuItemId: DISH, itemName: 'Chicken biryani', availability: 'AVAILABLE', pricePaise: 18000},
      {menuItemId: OTHER, itemName: 'Egg curry', availability: 'UNAVAILABLE', pricePaise: null},
    ]);
    expect(parseFoodListDetail({...summary, items: [{menuItemId: DISH, availability: 'LATER'}]})!.items[0]).toMatchObject({
      itemName: 'Dish',
      availability: 'UNKNOWN',
    });
    expect(parseFoodListDetail({...summary, items: [{menuItemId: 'nope'}]})).toBeNull();
  });

  it("sends the list's version when renaming and shows the server's words for its limits", async () => {
    api.patch.mockResolvedValue({data: {...detail, name: 'Lunch', version: 4}});
    await expect(foodListsApi.rename(LIST, ' Lunch ', 3)).resolves.toMatchObject({name: 'Lunch', version: 4});
    expect(api.patch).toHaveBeenCalledWith(`${BASE}/${LIST}`, {name: 'Lunch'}, {headers: {'If-Match': '"3"'}});

    const limit = new AppApiError('LIST_LIMIT_REACHED', 'Request failed', 409, undefined, false, false, [], undefined, 'You can keep up to 50 lists');
    expect(foodListFailureText(limit, 'fallback')).toBe('You can keep up to 50 lists');
    expect(foodListFailureText(new Error('offline'), 'fallback')).toBe('fallback');
  });

  it('shows the lists, opens one with its dishes and removes a dish from it', async () => {
    const onOpenDish = jest.fn();
    api.get.mockImplementation((url: string) => Promise.resolve({data: url === BASE ? [summary] : detail}));
    await act(async () => {
      tree = renderer.create(<FoodListsTab onOpenDish={onOpenDish} />);
    });
    expect(lines()).toEqual(expect.arrayContaining(['Sunday lunch', '2 dishes', 'New list']));

    await press('Sunday lunch, 2 dishes');
    expect(lines()).toEqual(expect.arrayContaining(['All lists', 'Chicken biryani', '₹180', 'Egg curry', 'Not available now']));
    await press('Chicken biryani');
    expect(onOpenDish).toHaveBeenCalledWith(DISH);

    api.delete.mockResolvedValue({data: {...detail, itemCount: 1, version: 4, items: [detail.items[0]]}});
    await press('Remove Egg curry from this list');
    expect(api.delete).toHaveBeenCalledWith(`${BASE}/${LIST}/items/${OTHER}`);
    expect(lines()).not.toContain('Egg curry');

    await press('All lists');
    expect(lines()).toEqual(expect.arrayContaining(['Sunday lunch', '1 dish']));
  });

  it('makes a new list from the Lists tab', async () => {
    api.get.mockResolvedValue({data: []});
    api.post.mockResolvedValue({data: {id: LIST, name: 'Light dinners', itemCount: 0, version: 0, items: []}});
    await act(async () => {
      tree = renderer.create(<FoodListsTab onOpenDish={jest.fn()} />);
    });
    await press('New list');
    act(() => tree.root.findByType(TextInput).props.onChangeText('Light dinners'));
    await press('Create list');
    expect(api.post).toHaveBeenCalledWith(BASE, {name: 'Light dinners'});
    expect(lines()).toEqual(expect.arrayContaining(['Light dinners', '0 dishes']));
  });

  it('adds a dish to a chosen list from the dish page and says so', async () => {
    api.get.mockResolvedValue({data: [summary]});
    api.put.mockResolvedValue({data: detail});
    await act(async () => {
      tree = renderer.create(<AddToListSheet menuItemId={DISH} onClose={jest.fn()} visible />);
    });
    await press('Add to Sunday lunch');
    expect(api.put).toHaveBeenCalledWith(`${BASE}/${LIST}/items/${DISH}`, {});
    expect(lines()).toContain('Added to Sunday lunch');
  });

  it("shows the server's reason when a list is full", async () => {
    api.get.mockResolvedValue({data: [summary]});
    api.put.mockRejectedValue(
      new AppApiError('LIST_FULL', 'Request failed', 409, undefined, false, false, [], undefined, 'A list holds up to 200 dishes'),
    );
    await act(async () => {
      tree = renderer.create(<AddToListSheet menuItemId={DISH} onClose={jest.fn()} visible />);
    });
    await press('Add to Sunday lunch');
    expect(lines()).toContain('A list holds up to 200 dishes');
  });
});
