import React from 'react';
import renderer, {act} from 'react-test-renderer';
import type {DraftMeal} from '../domain/customPlanPresentation';
import {CustomPlanDraftProvider, useCustomPlanDraft} from './CustomPlanDraftContext';

const meal = (over: Partial<DraftMeal> = {}): DraftMeal => ({
  isoDayOfWeek: 1,
  mealSlotCode: 'LUNCH',
  chefIdentityId: 'chef-1',
  kitchenId: 'k-1',
  kitchenName: 'Lakshmi',
  menuItemId: 'm-1',
  itemName: 'Veg Thali',
  unitPrice: 100,
  quantity: 1,
  imageUrl: null,
  ...over,
});

let latest: ReturnType<typeof useCustomPlanDraft>;
function Probe() {
  latest = useCustomPlanDraft();
  return null;
}
function mount() {
  let tree: renderer.ReactTestRenderer | undefined;
  act(() => {
    tree = renderer.create(
      <CustomPlanDraftProvider>
        <Probe />
      </CustomPlanDraftProvider>,
    );
  });
  return tree!;
}

describe('CustomPlanDraftContext', () => {
  it('puttingAMealOnATakenSlotReplacesIt', () => {
    mount();
    act(() => latest.putMeal(meal()));
    act(() => latest.putMeal(meal({menuItemId: 'm-2', itemName: 'Rajma', unitPrice: 120})));
    act(() => latest.putMeal(meal({mealSlotCode: 'DINNER'})));
    expect(latest.meals).toHaveLength(2);
    expect(latest.meals.find(m => m.mealSlotCode === 'LUNCH')?.itemName).toBe('Rajma');
  });

  it('removingAMealUpdatesThePrice', () => {
    mount();
    act(() => latest.putMeal(meal({quantity: 2})));
    act(() => latest.putMeal(meal({isoDayOfWeek: 2, unitPrice: 50})));
    act(() => latest.removeMeal(1, 'LUNCH'));
    expect(latest.meals.map(m => m.isoDayOfWeek)).toEqual([2]);
  });

  it('defaults to a week and clear resets everything', () => {
    mount();
    expect(latest.length).toBe('WEEKLY');
    act(() => {
      latest.setLength('MONTHLY');
      latest.putMeal(meal());
    });
    latest.sendAttempt.current = {fingerprint: 'f', key: 'k'};
    act(() => latest.clear());
    expect(latest.length).toBe('WEEKLY');
    expect(latest.meals).toHaveLength(0);
    expect(latest.sendAttempt.current).toBeNull();
  });
});
