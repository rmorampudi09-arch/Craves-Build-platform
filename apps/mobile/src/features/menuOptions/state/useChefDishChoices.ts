import React from 'react';
import {useAdvancedFeature} from '../../../core/advanced/advancedFeatures';
import {toAppApiError} from '../../../core/http/apiError';
import {menuOptionsApi} from '../api/menuOptionsApi';
import {EMPTY_CHOICES, choicesDraft, choicesInput, sameChoices, type ChefChoicesDraft} from '../domain/chefChoices';
import type {DishOptions} from '../domain/menuOptions';

export interface ChefDishChoicesModel {
  /** The feature is on and the dish's current choices (if any) are loaded. */
  enabled: boolean;
  draft: ChefChoicesDraft;
  setDraft: (next: ChefChoicesDraft) => void;
  changed: boolean;
  error: string | null;
  /** True when nothing changed or the save worked. False leaves a message under the section; the dish itself is already saved. */
  save: (menuItemId: string) => Promise<boolean>;
}

const CONFLICT = 'These choices changed somewhere else. We loaded the latest; check them and save again.';
const FAILED = "The choices didn't save. Try again.";

/** The choices and meals of one dish; `menuItemId` null for a dish that does not exist yet. Works like useChefFoodFacts. */
export function useChefDishChoices(menuItemId: string | null, onError?: (message: string) => void): ChefDishChoicesModel {
  const on = useAdvancedFeature('menu-options');
  // An existing dish stays null until loaded, so a failed load hides the section and a save can never wipe what it has.
  const [saved, setSaved] = React.useState<{draft: ChefChoicesDraft; version: number} | null>(
    menuItemId ? null : {draft: EMPTY_CHOICES, version: 0},
  );
  const [draft, setDraft] = React.useState<ChefChoicesDraft>(EMPTY_CHOICES);
  const [error, setError] = React.useState<string | null>(null);

  const apply = React.useCallback((options: DishOptions) => {
    const next = choicesDraft(options);
    setSaved({draft: next, version: options.version});
    setDraft(next);
  }, []);

  React.useEffect(() => {
    if (!on || !menuItemId) {
      return undefined;
    }
    let live = true;
    menuOptionsApi.chefDish(menuItemId).then(
      options => live && apply(options),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [apply, menuItemId, on]);

  const enabled = on && saved !== null;
  const changed = enabled && !sameChoices(draft, saved.draft);

  const save = async (id: string): Promise<boolean> => {
    if (!changed) {
      return true;
    }
    setError(null);
    const fail = (message: string) => {
      setError(message);
      onError?.(message);
      return false;
    };
    try {
      apply(await menuOptionsApi.saveChefDish(id, choicesInput(draft), saved.version));
      return true;
    } catch (cause) {
      const refused = toAppApiError(cause);
      if (refused.code !== 'VERSION_MISMATCH') {
        return fail(refused.status === 400 ? refused.details[0] ?? refused.message : FAILED);
      }
      try {
        apply(await menuOptionsApi.chefDish(id));
        return fail(CONFLICT);
      } catch {
        return fail(FAILED);
      }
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
