import React from 'react';
import {useAdvancedFeature} from '../../../core/advanced/advancedFeatures';
import {FoodFactsConflictError, foodFactsApi, type ChefFoodFacts} from '../../foodFacts/api/foodFactsApi';
import {
  EMPTY_FOOD_FACTS,
  allergensAnswered,
  foodFactsEmpty,
  sameFoodFacts,
  type FoodFactsDraft,
} from '../../foodFacts/domain/foodFacts';

export interface ChefFoodFactsModel {
  /** The feature is on and the dish's current facts (if any) are loaded. */
  enabled: boolean;
  draft: FoodFactsDraft;
  setDraft: (next: FoodFactsDraft) => void;
  changed: boolean;
  error: string | null;
  /** True when nothing changed or the save worked. False leaves a message under the section; the dish itself is already saved. */
  save: (menuItemId: string) => Promise<boolean>;
}

export const ALLERGENS_NOT_ANSWERED = 'Choose the allergens, or None of these.';
const CONFLICT = 'These details changed somewhere else. We loaded the latest; check them and save again.';
const FAILED = "Ingredients and allergens didn't save. Try again.";

/**
 * The ingredients and allergens of one dish; `menuItemId` null for a dish that does not exist yet. `onError` also
 * gets each message shown under the section, so the screen can show it where the chef is looking.
 */
export function useChefFoodFacts(menuItemId: string | null, onError?: (message: string) => void): ChefFoodFactsModel {
  const on = useAdvancedFeature('food-facts');
  // What the server holds. A new dish has nothing to load; an existing one stays null until loaded, so a failed load
  // keeps the section hidden and a save can never wipe facts that were not loaded.
  const [saved, setSaved] = React.useState<{draft: FoodFactsDraft; version: number | null; published: boolean} | null>(
    menuItemId ? null : {draft: EMPTY_FOOD_FACTS, version: null, published: true},
  );
  const [draft, setDraft] = React.useState<FoodFactsDraft>(EMPTY_FOOD_FACTS);
  const [error, setError] = React.useState<string | null>(null);

  const apply = React.useCallback((facts: ChefFoodFacts | null) => {
    const next = facts?.draft ?? EMPTY_FOOD_FACTS;
    setSaved({draft: next, version: facts?.version ?? null, published: facts?.published ?? true});
    setDraft(next);
  }, []);

  React.useEffect(() => {
    if (!on || !menuItemId) {
      return undefined;
    }
    let live = true;
    foodFactsApi.chefFacts(menuItemId).then(
      facts => live && apply(facts),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [apply, menuItemId, on]);

  const fail = (message: string) => {
    setError(message);
    onError?.(message);
  };

  const enabled = on && saved !== null;
  // A draft whose publish step did not finish last time still has to go out.
  const changed = enabled && (!sameFoodFacts(draft, saved.draft) || !saved.published);

  const save = async (id: string): Promise<boolean> => {
    if (!changed) {
      return true;
    }
    setError(null);
    if (foodFactsEmpty(draft)) {
      try {
        if (saved.version !== null) {
          await foodFactsApi.remove(id);
        }
        apply(null);
        return true;
      } catch {
        fail(FAILED);
        return false;
      }
    }
    if (!allergensAnswered(draft)) {
      fail(ALLERGENS_NOT_ANSWERED);
      return false;
    }
    try {
      apply(await foodFactsApi.saveAndPublish(id, draft, saved.version));
      return true;
    } catch (cause) {
      if (!(cause instanceof FoodFactsConflictError)) {
        fail(FAILED);
        return false;
      }
      try {
        apply(await foodFactsApi.chefFacts(id));
        fail(CONFLICT);
      } catch {
        // The latest could not be loaded, so do not claim it was.
        fail(FAILED);
      }
      return false;
    }
  };

  return {
    enabled,
    draft,
    setDraft: next => {
      setError(null);
      setDraft(next);
    },
    changed,
    error,
    save,
  };
}
