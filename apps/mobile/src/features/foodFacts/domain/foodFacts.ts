/** The 14 allergens the server knows (FSSAI list, `GET /food-facts/vocabulary`), with the words the app shows. */
export const ALLERGEN_NAMES = {
  MILK: 'Milk',
  GLUTEN_CEREALS: 'Gluten',
  PEANUTS: 'Peanuts',
  TREE_NUTS: 'Tree nuts',
  EGGS: 'Egg',
  FISH: 'Fish',
  CRUSTACEANS: 'Prawn, crab',
  MOLLUSCS: 'Shellfish',
  SOY: 'Soy',
  SESAME: 'Sesame',
  MUSTARD: 'Mustard',
  CELERY: 'Celery',
  LUPIN: 'Lupin',
  SULPHITES: 'Sulphites',
} as const;
export type Allergen = keyof typeof ALLERGEN_NAMES;
/** Screen order: the common ones first. */
export const ALLERGENS = Object.keys(ALLERGEN_NAMES) as Allergen[];
/** Shown before "More…" is tapped. */
export const COMMON_ALLERGENS: readonly Allergen[] = ['MILK', 'GLUTEN_CEREALS', 'PEANUTS', 'TREE_NUTS', 'EGGS'];

export const isAllergen = (value: unknown): value is Allergen =>
  typeof value === 'string' && value in ALLERGEN_NAMES;

export const INGREDIENT_LIMIT = 60;
export const INGREDIENT_NAME_LIMIT = 80;

/** What the chef has picked in the dish form. */
export interface FoodFactsDraft {
  allergens: Allergen[];
  /** The chef says the dish has none of the listed allergens. Never true together with a chosen allergen. */
  noneOfThese: boolean;
  mayContain: Allergen[];
  /** As typed: names separated by commas or new lines. */
  ingredients: string;
}
export const EMPTY_FOOD_FACTS: FoodFactsDraft = {allergens: [], noneOfThese: false, mayContain: [], ingredients: ''};

/** "Rice, urad dal\nghee" → ["Rice", "urad dal", "ghee"]: trimmed, no blanks, no repeats, within the server's limits. */
export function ingredientNames(text: string): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const part of text.split(/[,\n]/)) {
    const name = part.trim().replace(/\s+/g, ' ').slice(0, INGREDIENT_NAME_LIMIT);
    const key = name.toLowerCase();
    if (name && !seen.has(key)) {
      seen.add(key);
      names.push(name);
    }
  }
  return names.slice(0, INGREDIENT_LIMIT);
}

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every(item => b.includes(item));

export function sameFoodFacts(a: FoodFactsDraft, b: FoodFactsDraft): boolean {
  return (
    a.noneOfThese === b.noneOfThese &&
    sameSet(a.allergens, b.allergens) &&
    sameSet(a.mayContain, b.mayContain) &&
    ingredientNames(a.ingredients).join('\n') === ingredientNames(b.ingredients).join('\n')
  );
}

/** Nothing picked and nothing typed: the dish has no facts. */
export function foodFactsEmpty(draft: FoodFactsDraft): boolean {
  return !draft.noneOfThese && !draft.allergens.length && !draft.mayContain.length && !ingredientNames(draft.ingredients).length;
}

/**
 * Food safety (owner's rule, 2 Nov 2026): facts go to customers only once the chef has answered the allergen
 * question, with at least one allergen or "None of these".
 */
export function allergensAnswered(draft: FoodFactsDraft): boolean {
  return draft.noneOfThese || draft.allergens.length > 0;
}

/** One tap on an "It contains" chip. Picking an allergen takes back "None of these", and the other way round. */
export function toggleContains(draft: FoodFactsDraft, allergen: Allergen | 'NONE'): FoodFactsDraft {
  if (allergen === 'NONE') {
    return {...draft, noneOfThese: !draft.noneOfThese, allergens: []};
  }
  const allergens = draft.allergens.includes(allergen)
    ? draft.allergens.filter(item => item !== allergen)
    : [...draft.allergens, allergen];
  // A dish cannot both contain and "may contain" the same thing.
  return {...draft, noneOfThese: false, allergens, mayContain: draft.mayContain.filter(item => item !== allergen)};
}

export function toggleMayContain(draft: FoodFactsDraft, allergen: Allergen): FoodFactsDraft {
  return {
    ...draft,
    mayContain: draft.mayContain.includes(allergen)
      ? draft.mayContain.filter(item => item !== allergen)
      : [...draft.mayContain, allergen],
  };
}

export const allergenList = (allergens: readonly Allergen[]) => allergens.map(item => ALLERGEN_NAMES[item]).join(', ');
