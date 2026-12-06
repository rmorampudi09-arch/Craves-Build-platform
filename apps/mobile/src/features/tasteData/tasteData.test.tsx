import React from 'react';
import {Alert, Switch, Text} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {apiClient} from '../../core/http/apiClient';
import {ERASE_CONFIRM, PickedForYouRow, YourDataCard, parsePicks, tasteDataApi, type PickableDish} from './tasteData';

let mockOn = true;
jest.mock('../../core/advanced/advancedFeatures', () => ({useAdvancedFeature: () => mockOn}));
jest.mock('../../core/http/apiClient', () => ({apiClient: {get: jest.fn(), put: jest.fn(), post: jest.fn(), delete: jest.fn()}}));

const api = apiClient as unknown as Record<'get' | 'put' | 'post' | 'delete', jest.Mock>;
const id = (n: number) => `11111111-1111-4111-8111-1111111111${String(n).padStart(2, '0')}`;
const dish = (n: number, itemName: string): PickableDish => ({
  id: id(n),
  kitchenId: id(90),
  itemName,
  price: 180,
  primaryImageUrl: null,
  kitchenName: 'sai kitchen',
  kitchenDisplayName: 'sai',
});

let tree: renderer.ReactTestRenderer;
const lines = () => tree.root.findAllByType(Text).map(node => [node.props.children].flat().join(''));
const labelled = (label: string) =>
  tree.root.findAll(node => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function')[0];

describe('picked for you and your data', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockOn = true;
  });
  afterEach(() => tree && act(() => tree.unmount()));

  it('keeps only dishes with a reason, shows the strongest reason, and nothing without consent', () => {
    expect(
      parsePicks({
        personalized: true,
        items: [
          {menuItemId: id(1), reasons: ['SAVED_KITCHEN', 'ORDERED_DISH']},
          {menuItemId: id(2), reasons: []},
          {menuItemId: id(3), reasons: ['SAVED_KITCHEN']},
        ],
      }),
    ).toEqual([
      {menuItemId: id(1), reason: 'You ordered it before'},
      {menuItemId: id(3), reason: 'From a kitchen you saved'},
    ]);
    expect(parsePicks({personalized: false, items: [{menuItemId: id(1), reasons: ['SAVED_DISH']}]})).toEqual([]);
    expect(parsePicks(null)).toEqual([]);
  });

  it('sends at most 20 nearby dishes and shows at most 8 picks', async () => {
    api.post.mockResolvedValue({
      data: {personalized: true, items: Array.from({length: 12}, (_, i) => ({menuItemId: id(i), reasons: ['SAVED_DISH']}))},
    });
    const picks = await tasteDataApi.picks(Array.from({length: 30}, (_, i) => ({id: id(i), kitchenId: id(90)})));
    expect(api.post.mock.calls[0]![1].items).toHaveLength(20);
    expect(picks).toHaveLength(8);
  });

  it('shows the row with each reason, and nothing when the server picked nothing or picks are off', async () => {
    const onOpenDish = jest.fn();
    api.post.mockResolvedValue({data: {personalized: true, items: [{menuItemId: id(2), reasons: ['ORDERED_DISH']}]}});
    await act(async () => {
      tree = renderer.create(<PickedForYouRow dishes={[dish(1, 'Egg curry'), dish(2, 'Chicken biryani')]} focused onOpenDish={onOpenDish} />);
    });
    expect(lines()).toEqual(['Picked for you', 'From what you saved and ordered', 'You ordered it before', 'Chicken biryani', '₹180 · sai']);
    act(() => labelled('Chicken biryani, ₹180. You ordered it before')!.props.onPress());
    expect(onOpenDish).toHaveBeenCalledWith(id(2));
    act(() => tree.unmount());

    api.post.mockResolvedValue({data: {personalized: false, items: [{menuItemId: id(2), reasons: []}]}});
    await act(async () => {
      tree = renderer.create(<PickedForYouRow dishes={[dish(2, 'Chicken biryani')]} focused onOpenDish={onOpenDish} />);
    });
    expect(tree.toJSON()).toBeNull();
    act(() => tree.unmount());

    mockOn = false;
    api.post.mockClear();
    await act(async () => {
      tree = renderer.create(<PickedForYouRow dishes={[dish(2, 'Chicken biryani')]} focused onOpenDish={onOpenDish} />);
    });
    expect(tree.toJSON()).toBeNull();
    expect(api.post).not.toHaveBeenCalled();
  });

  it('turns picks on, keeping the other consent as it was', async () => {
    api.get.mockResolvedValue({data: {personalization: false, productAnalytics: true}});
    api.put.mockResolvedValue({data: {personalization: true, productAnalytics: true}});
    await act(async () => {
      tree = renderer.create(<YourDataCard />);
    });
    expect(tree.root.findByType(Switch).props.value).toBe(false);
    await act(async () => {
      tree.root.findByType(Switch).props.onValueChange(true);
    });
    expect(api.put).toHaveBeenCalledWith('/api/v1/advanced/my-taste-data/consent', {personalization: true, productAnalytics: true});
    expect(tree.root.findByType(Switch).props.value).toBe(true);
  });

  it('deletes taste data only after the person confirms, with the confirm header', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    api.get.mockResolvedValue({data: {personalization: true, productAnalytics: false}});
    api.delete.mockResolvedValue({data: {}});
    await act(async () => {
      tree = renderer.create(<YourDataCard />);
    });
    act(() => labelled('Delete my taste data')!.props.onPress());
    expect(alert.mock.calls[0]![1]).toBe(ERASE_CONFIRM);
    expect(api.delete).not.toHaveBeenCalled();

    api.get.mockResolvedValue({data: {personalization: false, productAnalytics: false}});
    await act(async () => {
      (alert.mock.calls[0]![2] as {onPress?: () => void}[])[1]!.onPress!();
    });
    expect(api.delete).toHaveBeenCalledWith('/api/v1/advanced/my-taste-data', {headers: {'X-Confirm-Erase': 'ERASE'}});
    expect(lines()).toContain('Your taste data is deleted.');
    expect(tree.root.findByType(Switch).props.value).toBe(false);
  });

  it('shows no card when the setting cannot be read', async () => {
    api.get.mockRejectedValue(new Error('offline'));
    await act(async () => {
      tree = renderer.create(<YourDataCard />);
    });
    expect(tree.toJSON()).toBeNull();
  });
});
