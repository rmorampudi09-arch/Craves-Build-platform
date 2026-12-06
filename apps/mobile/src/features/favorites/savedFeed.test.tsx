import React from 'react';
import {Text} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {SavedDishExtras, SavedRegulars, opensAgainText, parseSavedFeed} from './savedFeed';

jest.mock('../../core/advanced/advancedFeatures', () => ({useAdvancedFeature: () => true}));
jest.mock('../../core/http/apiClient', () => ({apiClient: {get: jest.fn()}}));

const id = (n: number) => `11111111-1111-4111-8111-1111111111${String(n).padStart(2, '0')}`;
const NOW = new Date(2026, 11, 6, 13, 0);
const laterToday = new Date(2026, 11, 6, 18, 0).toISOString();

const FEED = {
  dishes: [
    {menuItemId: id(1), available: true, familiarity: {timesOrdered: 4}},
    {
      menuItemId: id(2),
      available: false,
      familiarity: {timesOrdered: 1},
      recovery: {
        kitchenName: 'sai',
        nextAvailabilityAt: laterToday,
        alternatives: [
          {menuItemId: id(11), name: 'Chicken biryani', pricePaise: 18000},
          {menuItemId: id(12), name: 'Egg curry', pricePaise: 5050},
          {menuItemId: id(13), name: 'Omlette'},
          {menuItemId: id(14), name: 'Fourth dish', pricePaise: 100},
          {menuItemId: 'not-an-id', name: 'Broken'},
        ],
      },
    },
    {menuItemId: 'broken'},
  ],
  kitchens: [],
  regulars: [
    {kitchenId: id(21), exists: true, name: 'Relangi mavayya kitchen', deliveredOrders: 6, lastOrderedAt: new Date(2026, 9, 14).toISOString()},
    {kitchenId: id(22), exists: false, name: 'Gone kitchen', deliveredOrders: 2},
    {kitchenId: id(23), exists: true, name: 'test kitchen 24', deliveredOrders: 1},
  ],
};

let tree: renderer.ReactTestRenderer;
const lines = () => tree.root.findAllByType(Text).map(node => [node.props.children].flat().join(''));
const labelled = (label: string) =>
  tree.root.findAll(node => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function')[0];

describe('saved feed', () => {
  afterEach(() => tree && act(() => tree.unmount()));

  it('keeps what it understands and drops broken rows, missing kitchens and a fourth alternative', () => {
    const feed = parseSavedFeed(FEED)!;
    expect([...feed.dishes.keys()]).toEqual([id(1), id(2)]);
    expect(feed.dishes.get(id(1))).toMatchObject({available: true, timesOrdered: 4, recovery: null});
    expect(feed.dishes.get(id(2))!.recovery!.alternatives.map(item => item.name)).toEqual(['Chicken biryani', 'Egg curry', 'Omlette']);
    expect(feed.regulars.map(kitchen => kitchen.name)).toEqual(['Relangi mavayya kitchen', 'test kitchen 24']);
    expect(parseSavedFeed({dishes: []})).toBeNull();
  });

  it('says when a kitchen opens again: a time for today, a date for another day, nothing when unknown or past', () => {
    expect(opensAgainText(laterToday, NOW)).toBe('at 6:00 pm');
    expect(opensAgainText(new Date(2026, 11, 7, 9, 30).toISOString(), NOW)).toBe('on 7 Dec');
    expect(opensAgainText(new Date(2026, 11, 6, 9, 0).toISOString(), NOW)).toBe('');
    expect(opensAgainText(null, NOW)).toBe('');
  });

  it('shows the order count from two orders up, and nothing for a dish with nothing to add', () => {
    const feed = parseSavedFeed(FEED)!;
    act(() => {
      tree = renderer.create(<SavedDishExtras extra={feed.dishes.get(id(1))} onOpenDish={jest.fn()} />);
    });
    expect(lines()).toEqual(['You ordered it 4 times']);
    act(() => tree.unmount());

    act(() => {
      tree = renderer.create(<SavedDishExtras extra={{...feed.dishes.get(id(1))!, timesOrdered: 1}} onOpenDish={jest.fn()} />);
    });
    expect(tree.toJSON()).toBeNull();
    act(() => tree.unmount());

    act(() => {
      tree = renderer.create(<SavedDishExtras extra={undefined} onOpenDish={jest.fn()} />);
    });
    expect(tree.toJSON()).toBeNull();
  });

  it("offers what the kitchen cooks now for a dish that is not cooking, and opens the dish that is tapped", () => {
    const onOpenDish = jest.fn();
    const feed = parseSavedFeed(FEED)!;
    act(() => {
      tree = renderer.create(<SavedDishExtras extra={feed.dishes.get(id(2))} onOpenDish={onOpenDish} />);
    });
    expect(lines().join('|')).toContain('Cooking now at sai|Chicken biryani|₹180|Egg curry|₹50.50|Omlette');
    act(() => labelled('Egg curry')!.props.onPress());
    expect(onOpenDish).toHaveBeenCalledWith(id(12));
  });

  it('lists regulars with their orders and a Save button, and nothing when there are none', () => {
    const onSave = jest.fn();
    const feed = parseSavedFeed(FEED)!;
    act(() => {
      tree = renderer.create(<SavedRegulars onOpenKitchen={jest.fn()} onSave={onSave} regulars={feed.regulars} saving={false} />);
    });
    expect(lines()).toEqual(
      expect.arrayContaining(['Your regulars', 'Relangi mavayya kitchen', '6 orders · last on 14 Oct', 'test kitchen 24', '1 order']),
    );
    act(() => labelled('Save test kitchen 24')!.props.onPress());
    expect(onSave).toHaveBeenCalledWith(id(23));
    act(() => tree.unmount());

    act(() => {
      tree = renderer.create(<SavedRegulars onOpenKitchen={jest.fn()} onSave={onSave} regulars={[]} saving={false} />);
    });
    expect(tree.toJSON()).toBeNull();
  });
});
