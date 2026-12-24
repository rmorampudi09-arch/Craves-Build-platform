import React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import renderer, {act} from 'react-test-renderer';
import {AppApiError} from '../../../core/http/apiError';
import {tasteMemoryApi} from '../../tasteMemory/tasteMemory';
import {menuOptionsApi} from '../api/menuOptionsApi';
import type {DishOptions} from '../domain/menuOptions';
import {dishPicks, markCheckoutRefusesOptions} from './dishPicks';
import {useDishChoices} from './useDishChoices';

let mockOn = true;
jest.mock('../../../core/advanced/advancedFeatures', () => ({useAdvancedFeature: () => mockOn}));
jest.mock('../api/menuOptionsApi', () => ({menuOptionsApi: {dish: jest.fn(), mealHours: jest.fn(), quote: jest.fn()}}));

const DISH = 'dish-1';
const OPTIONS: DishOptions = {
  menuItemId: DISH,
  version: 1,
  mealPeriods: [],
  groups: [
    {
      id: 'size',
      name: 'Size',
      minSelect: 1,
      maxSelect: 1,
      choices: [
        {id: 'half', name: 'Half', priceDeltaPaise: 0, available: true},
        {id: 'full', name: 'Full', priceDeltaPaise: 6000, available: true},
      ],
    },
  ],
};
let model: ReturnType<typeof useDishChoices>;
let tree: renderer.ReactTestRenderer;
function Probe({inCart}: {inCart: boolean}) {
  model = useDishChoices({menuItemId: DISH, kitchenId: 'kitchen-1', basePaise: 10_000, inCart});
  return null;
}
const mount = async (inCart = false) => {
  await act(async () => {
    tree = renderer.create(<Probe inCart={inCart} />);
  });
};
const settle = () => act(async () => jest.advanceTimersByTimeAsync(400));

beforeEach(() => {
  jest.useFakeTimers({now: Date.parse('2026-12-22T06:00:00Z')});
  jest.clearAllMocks();
  mockOn = true;
  dishPicks.resetForTests();
  jest.mocked(menuOptionsApi.dish).mockResolvedValue(OPTIONS);
  jest.mocked(menuOptionsApi.quote).mockResolvedValue({unitPricePaise: 16_500} as never);
  jest.spyOn(tasteMemoryApi, 'dish').mockResolvedValue(null);
  jest.spyOn(tasteMemoryApi, 'remember').mockResolvedValue(undefined);
  jest.spyOn(tasteMemoryApi, 'forget').mockResolvedValue(undefined);
});
afterEach(() => {
  act(() => tree.unmount());
  jest.useRealTimers();
});

it('asks for the required group, then shows the server’s price', async () => {
  await mount();
  expect(model.missing).toBe('Size');
  expect(menuOptionsApi.quote).not.toHaveBeenCalled();
  act(() => model.setPicks(['full']));
  expect(model.missing).toBeNull();
  expect(model.unitPaise).toBe(16_000);
  await settle();
  expect(menuOptionsApi.quote).toHaveBeenCalledWith(DISH, 1, ['full'], expect.anything());
  expect(model.unitPaise).toBe(16_500);
});

it('keeps its own price without an answer, and shows a real refusal', async () => {
  jest.mocked(menuOptionsApi.quote).mockRejectedValueOnce(new Error('offline'));
  await mount();
  act(() => model.setPicks(['full']));
  await settle();
  expect(model).toMatchObject({unitPaise: 16_000, refusal: null});
  jest.mocked(menuOptionsApi.quote).mockRejectedValueOnce(new AppApiError('CHOICE_UNAVAILABLE', 'Half is off today', 409));
  act(() => model.setPicks(['half']));
  await settle();
  expect(model.refusal).toBe('Half is off today');
});

it('starts with what was remembered and forgets it when the customer says so', async () => {
  jest.mocked(tasteMemoryApi.dish).mockResolvedValue({menuItemId: DISH, choiceIds: ['full', 'gone']});
  await mount();
  await act(async () => undefined);
  expect(model.picks).toEqual(['full']);
  expect(model.remember).toMatchObject({available: true, on: true});
  await act(async () => model.save());
  expect(tasteMemoryApi.remember).toHaveBeenCalledWith(DISH, ['full']);
  expect(AsyncStorage.setItem).toHaveBeenLastCalledWith(expect.any(String), JSON.stringify({[DISH]: ['full']}));
  act(() => model.remember.toggle());
  await act(async () => model.save());
  expect(tasteMemoryApi.forget).toHaveBeenCalledWith(DISH);
});

it('keeps a changed pick at once when the dish is already in the cart', async () => {
  await mount(true);
  await act(async () => model.setPicks(['half']));
  expect(AsyncStorage.setItem).toHaveBeenLastCalledWith(expect.any(String), JSON.stringify({[DISH]: ['half']}));
});

it('closes the dish outside its meal hours and says when it is served', async () => {
  jest.mocked(menuOptionsApi.dish).mockResolvedValue({...OPTIONS, mealPeriods: ['BREAKFAST']});
  jest.mocked(menuOptionsApi.mealHours).mockResolvedValue([
    {period: 'BREAKFAST', startsAt: '07:00', endsAt: '10:00', days: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY']},
  ]);
  await mount();
  await act(async () => undefined);
  // 11:30 am in India.
  expect(model).toMatchObject({served: false, hoursText: expect.stringContaining('7:00 to 10:00 am')});
});

it('offers no choices when the feature is off or checkout refused them', async () => {
  await mount();
  act(() => markCheckoutRefusesOptions());
  expect(model).toMatchObject({options: null, missing: null, unitPaise: 10_000});
  act(() => tree.unmount());
  mockOn = false;
  await mount();
  expect(model.options).toBeNull();
  expect(menuOptionsApi.dish).toHaveBeenCalledTimes(1);
});
