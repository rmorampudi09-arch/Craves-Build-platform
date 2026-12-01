import React from 'react';
import type {PlanLength, PlanSlot} from '../api/customPlanApi';
import type {DraftMeal} from '../domain/customPlanPresentation';

export interface CustomPlanDraftValue {
  length: PlanLength;
  setLength: (length: PlanLength) => void;
  meals: readonly DraftMeal[];
  /** Replaces a meal on the same day and slot. */
  putMeal: (meal: DraftMeal) => void;
  removeMeal: (isoDayOfWeek: number, mealSlotCode: PlanSlot) => void;
  clear: () => void;
  /** Outlives the Review screen so a retry of the same request reuses its idempotency key. */
  sendAttempt: React.RefObject<{fingerprint: string; key: string} | null>;
}

const CustomPlanDraftContext = React.createContext<CustomPlanDraftValue | null>(null);

// shortcut: the draft is in memory only and is lost when the app closes; persist if owners ask.
export function CustomPlanDraftProvider({children}: React.PropsWithChildren) {
  const [length, setLength] = React.useState<PlanLength>('WEEKLY');
  const [meals, setMeals] = React.useState<readonly DraftMeal[]>([]);
  const sendAttempt = React.useRef<{fingerprint: string; key: string} | null>(null);
  const value = React.useMemo<CustomPlanDraftValue>(
    () => ({
      length,
      setLength,
      meals,
      putMeal: meal =>
        setMeals(current => [
          ...current.filter(
            m => m.isoDayOfWeek !== meal.isoDayOfWeek || m.mealSlotCode !== meal.mealSlotCode,
          ),
          meal,
        ]),
      removeMeal: (isoDayOfWeek, mealSlotCode) =>
        setMeals(current =>
          current.filter(m => m.isoDayOfWeek !== isoDayOfWeek || m.mealSlotCode !== mealSlotCode),
        ),
      clear: () => {
        setLength('WEEKLY');
        setMeals([]);
        sendAttempt.current = null;
      },
      sendAttempt,
    }),
    [length, meals],
  );
  return (
    <CustomPlanDraftContext.Provider value={value}>{children}</CustomPlanDraftContext.Provider>
  );
}

export function useCustomPlanDraft(): CustomPlanDraftValue {
  const value = React.useContext(CustomPlanDraftContext);
  if (!value) {
    throw new Error('useCustomPlanDraft must be used inside CustomPlanDraftProvider');
  }
  return value;
}
