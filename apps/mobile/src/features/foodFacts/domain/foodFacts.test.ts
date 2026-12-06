import {
  EMPTY_FOOD_FACTS,
  allergensAnswered,
  foodFactsEmpty,
  ingredientNames,
  sameFoodFacts,
  toggleContains,
  toggleMayContain,
} from './foodFacts';

describe('food facts rules', () => {
  it('reads ingredient names from commas and new lines, without blanks or repeats', () => {
    expect(ingredientNames(' Rice,urad  dal\nghee, , rice ')).toEqual(['Rice', 'urad dal', 'ghee']);
    expect(ingredientNames('x'.repeat(100))[0]).toHaveLength(80);
    expect(ingredientNames(Array.from({length: 70}, (_, i) => `item ${i}`).join(','))).toHaveLength(60);
  });

  it('needs an allergen or "None of these" before the facts count as answered', () => {
    const typed = {...EMPTY_FOOD_FACTS, ingredients: 'Rice'};
    expect(foodFactsEmpty(EMPTY_FOOD_FACTS)).toBe(true);
    expect(foodFactsEmpty(typed)).toBe(false);
    expect(allergensAnswered(typed)).toBe(false);
    expect(allergensAnswered(toggleContains(typed, 'MILK'))).toBe(true);
    expect(allergensAnswered(toggleContains(typed, 'NONE'))).toBe(true);
    // "None of these" alone is an answer, so the facts are not empty.
    expect(foodFactsEmpty(toggleContains(EMPTY_FOOD_FACTS, 'NONE'))).toBe(false);
  });

  it('keeps "None of these" and chosen allergens apart, and "contains" out of "may contain"', () => {
    const milk = toggleContains(EMPTY_FOOD_FACTS, 'MILK');
    expect(toggleContains(milk, 'NONE')).toMatchObject({noneOfThese: true, allergens: []});
    expect(toggleContains(toggleContains(milk, 'NONE'), 'EGGS')).toMatchObject({noneOfThese: false, allergens: ['EGGS']});

    const mayPeanuts = toggleMayContain(EMPTY_FOOD_FACTS, 'PEANUTS');
    expect(toggleContains(mayPeanuts, 'PEANUTS')).toMatchObject({allergens: ['PEANUTS'], mayContain: []});
    expect(toggleMayContain(mayPeanuts, 'PEANUTS').mayContain).toEqual([]);
  });

  it('compares what matters: order and spacing do not make a change', () => {
    const a = {allergens: ['MILK', 'EGGS'] as const, noneOfThese: false, mayContain: [], ingredients: 'Rice, ghee'};
    const b = {allergens: ['EGGS', 'MILK'] as const, noneOfThese: false, mayContain: [], ingredients: ' rice ,ghee'};
    expect(sameFoodFacts({...a, allergens: [...a.allergens]}, {...b, allergens: [...b.allergens]})).toBe(false);
    expect(sameFoodFacts({...a, allergens: [...a.allergens]}, {...b, allergens: [...b.allergens], ingredients: 'Rice,ghee'})).toBe(true);
  });
});
