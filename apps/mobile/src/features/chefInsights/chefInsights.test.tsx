import React from 'react';
import {Text} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {apiClient} from '../../core/http/apiClient';
import {HowMuchToCookCard, InsightTiles, hourRange, insightDays, parseChefInsights, parseForecast} from './chefInsights';

let mockOn = true;
jest.mock('../../core/advanced/advancedFeatures', () => ({useAdvancedFeature: () => mockOn}));
jest.mock('../../core/http/apiClient', () => ({apiClient: {get: jest.fn()}}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: require('react-native').View,
  useSafeAreaInsets: () => ({top: 0, right: 0, bottom: 0, left: 0}),
}));
jest.mock('../../design/reducedMotion', () => ({useReducedMotionPreference: () => true}));

const get = apiClient.get as jest.Mock;
// Sunday 6 Dec 2026, 1 pm.
const NOW = new Date(2026, 11, 6, 13, 0);
const day = (d: number, m = 11) => new Date(2026, m, d);
const hours = (busiest: number) => Array.from({length: 24}, (_, hour) => (hour === busiest ? 5 : hour === 12 ? 2 : 0));
const forecast = (dishes: {name: string; averagePortions: number; low: number; high: number}[]) => ({
  data: {date: '2026-12-07', basedOnWeeks: 8, dishes: dishes.map((dish, i) => ({menuItemId: `dish-${i}`, ...dish}))},
});

let tree: renderer.ReactTestRenderer;
const lines = () => tree.root.findAllByType(Text).map(node => [node.props.children].flat().join(''));
const labelled = (label: string) =>
  tree.root.findAll(node => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function')[0];

describe('chef insights', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockOn = true;
  });
  afterEach(() => tree && act(() => tree.unmount()));

  it('asks for the Earnings period, never past today and never more than 92 days', () => {
    // The last 7 days: `to` on Earnings is the start of tomorrow.
    expect(insightDays(day(30, 10), day(7), NOW)).toEqual({from: '2026-11-30', to: '2026-12-06'});
    // A custom period that runs into next week stops today.
    expect(insightDays(day(1), day(20), NOW)).toEqual({from: '2026-12-01', to: '2026-12-06'});
    // A very long custom period keeps its last 92 days.
    expect(insightDays(new Date(2026, 0, 1), day(7), NOW)).toEqual({from: '2026-09-06', to: '2026-12-06'});
  });

  it('reads the busiest hour and names it the way people say it', () => {
    expect(parseChefInsights({totals: {orders: 9, repeatCustomers: 3, uniqueCustomers: 7}, ordersByHour: hours(19)})).toEqual({
      orders: 9,
      repeatCustomers: 3,
      uniqueCustomers: 7,
      busiestHour: 19,
    });
    expect(parseChefInsights({totals: {orders: 0}, ordersByHour: []})!.busiestHour).toBeNull();
    expect(parseChefInsights({})).toBeNull();
    expect(hourRange(19)).toBe('7–8 pm');
    expect(hourRange(11)).toBe('11 am–12 pm');
    expect(hourRange(23)).toBe('11 pm–12 am');
    expect(hourRange(0)).toBe('12–1 am');
  });

  it('keeps dishes that sell about one portion or more, most first', () => {
    expect(
      parseForecast(
        forecast([
          {name: 'Curd rice', averagePortions: 0.4, low: 0, high: 1},
          {name: 'Egg curry', averagePortions: 2.4, low: 1, high: 4},
          {name: 'Chicken biryani', averagePortions: 6.6, low: 4, high: 9},
        ]).data,
      ),
    ).toEqual([
      {menuItemId: 'dish-2', name: 'Chicken biryani', about: 7, low: 4, high: 9},
      {menuItemId: 'dish-1', name: 'Egg curry', about: 2, low: 1, high: 4},
    ]);
    expect(parseForecast({})).toBeNull();
  });

  it('shows the two tiles for a period with orders and nothing for one without', async () => {
    get.mockResolvedValue({data: {totals: {orders: 9, repeatCustomers: 3, uniqueCustomers: 7}, ordersByHour: hours(19)}});
    await act(async () => {
      tree = renderer.create(<InsightTiles from={day(30, 10)} now={NOW} to={day(7)} />);
    });
    expect(get).toHaveBeenCalledWith('/api/v1/advanced/chef-insights/summary', {params: {from: '2026-11-30', to: '2026-12-06'}});
    expect(lines()).toEqual(expect.arrayContaining(['3 of 7', 'Customers came back', '7–8 pm', 'Busiest time']));
    act(() => tree.unmount());

    get.mockResolvedValue({data: {totals: {orders: 0, repeatCustomers: 0, uniqueCustomers: 0}, ordersByHour: []}});
    await act(async () => {
      tree = renderer.create(<InsightTiles from={day(6)} now={NOW} to={day(7)} />);
    });
    expect(tree.toJSON()).toBeNull();
  });

  it("shows tomorrow's top three, opens every dish, and loads another day when its chip is tapped", async () => {
    get.mockResolvedValue(
      forecast([
        {name: 'Chicken biryani', averagePortions: 6.6, low: 4, high: 9},
        {name: 'Egg curry', averagePortions: 2.4, low: 1, high: 4},
        {name: 'Dosa', averagePortions: 2, low: 1, high: 3},
        {name: 'Idli', averagePortions: 1.2, low: 0, high: 2},
      ]),
    );
    await act(async () => {
      tree = renderer.create(<HowMuchToCookCard day={1} now={NOW} />);
    });
    expect(get).toHaveBeenCalledWith('/api/v1/advanced/demand-forecast/dishes', {params: {date: '2026-12-07'}});
    expect(lines().slice(0, 7)).toEqual(['How much to cook tomorrow', 'Chicken biryani', 'about 7', 'Egg curry', 'about 2', 'Dosa', 'about 2']);

    await act(async () => {
      labelled('How much to cook tomorrow. Opens every dish for the next 7 days.')!.props.onPress();
    });
    expect(lines()).toEqual(expect.arrayContaining(['Based on your last 8 Mondays.', 'Idli', 'Fewest 4 · most 9']));

    await act(async () => {
      labelled('Wed')!.props.onPress();
    });
    expect(get).toHaveBeenLastCalledWith('/api/v1/advanced/demand-forecast/dishes', {params: {date: '2026-12-09'}});
    expect(lines()).toContain('Based on your last 8 Wednesdays.');
  });

  it('shows no card when nothing sells enough that day or the feature is off', async () => {
    get.mockResolvedValue(forecast([{name: 'Curd rice', averagePortions: 0.4, low: 0, high: 1}]));
    await act(async () => {
      tree = renderer.create(<HowMuchToCookCard day={0} now={NOW} />);
    });
    expect(tree.toJSON()).toBeNull();
    act(() => tree.unmount());

    mockOn = false;
    get.mockClear();
    await act(async () => {
      tree = renderer.create(<HowMuchToCookCard day={0} now={NOW} />);
    });
    expect(tree.toJSON()).toBeNull();
    expect(get).not.toHaveBeenCalled();
  });
});
