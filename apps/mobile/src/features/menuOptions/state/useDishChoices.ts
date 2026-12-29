import React from 'react';
import {toAppApiError} from '../../../core/http/apiError';
import {tasteMemoryApi, useDishMemory} from '../../tasteMemory/tasteMemory';
import {menuOptionsApi} from '../api/menuOptionsApi';
import {mealHoursText, missingGroups, picksExtraPaise, servedNow, validPicks} from '../domain/menuOptions';
import {dishPicks, useDishPicks} from './dishPicks';
import {useDishOptions} from './useDishOptions';

const QUOTE_DELAY_MS = 350;
const NO_PICKS: readonly string[] = [];

/** The server's own price for one portion with these picks. `picks` null (not complete yet) asks nothing. */
function useOptionsQuote(menuItemId: string, picks: readonly string[] | null) {
  const key = picks ? `${menuItemId}|${picks.join(',')}` : null;
  const [answer, setAnswer] = React.useState<{key: string; unitPaise: number | null; refusal: string | null} | null>(null);
  React.useEffect(() => {
    if (key === null) {
      return undefined;
    }
    const abort = new AbortController();
    const timer = setTimeout(() => {
      const choiceIds = key.slice(menuItemId.length + 1).split(',').filter(Boolean);
      menuOptionsApi.quote(menuItemId, 1, choiceIds, abort.signal).then(
        quote => abort.signal.aborted || setAnswer({key, unitPaise: quote.unitPricePaise, refusal: null}),
        cause => {
          if (abort.signal.aborted) {
            return;
          }
          const error = toAppApiError(cause);
          // Only a real "no" is worth saying; with no answer the price added up on the phone stays.
          const refused = error.status === 400 || error.status === 409;
          setAnswer({key, unitPaise: null, refusal: refused ? [error.message, error.details.join(', ')].filter(Boolean).join(': ') : null});
        },
      );
    }, QUOTE_DELAY_MS);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [key, menuItemId]);
  return answer && answer.key === key ? answer : null;
}

/** Everything the dish page needs about choices, meal hours and "Remember my choices" for one dish. */
export function useDishChoices({
  menuItemId,
  kitchenId,
  basePaise,
  inCart,
}: {
  menuItemId: string;
  kitchenId: string | null;
  basePaise: number;
  inCart: boolean;
}) {
  const {options, windows, now, failed, reload} = useDishOptions(menuItemId, kitchenId);
  const hasChoices = Boolean(options?.groups.length);
  const memory = useDishMemory(menuItemId, hasChoices);
  const stored = useDishPicks()[menuItemId];
  const [draft, setDraft] = React.useState<{id: string; picks?: string[]; remember?: boolean}>({id: menuItemId});
  const mine = draft.id === menuItemId ? draft : null;

  // Tapped just now, else what this cart already has, else what the customer asked to be remembered.
  const picks = options && hasChoices ? validPicks(options, mine?.picks ?? stored ?? memory.choiceIds ?? NO_PICKS) : [];
  const missing = options ? missingGroups(options, picks)[0] ?? null : null;
  const quote = useOptionsQuote(menuItemId, hasChoices && !missing ? picks : null);
  const remember = mine?.remember ?? memory.choiceIds !== null;
  const mealPeriods = options?.mealPeriods ?? [];

  return {
    options: hasChoices ? options : null,
    picks,
    setPicks: (next: string[]) => {
      setDraft({...mine, id: menuItemId, picks: next});
      // A dish already in the cart has no second Add, so a changed pick counts at once.
      if (inCart) {
        dishPicks.set(menuItemId, next).catch(() => undefined);
      }
    },
    /** The first group that still needs a pick. */
    missing: missing?.name ?? null,
    unitPaise: quote?.unitPaise ?? basePaise + (options ? picksExtraPaise(options, picks) : 0),
    refusal: quote?.refusal ?? null,
    remember: {
      available: memory.available,
      on: remember,
      toggle: () => setDraft({...mine, id: menuItemId, remember: !remember}),
    },
    ...servedNow(mealPeriods, windows, now),
    hoursText: mealHoursText(mealPeriods, windows),
    failed,
    reload,
    /** Keeps the picks with the cart line, and remembers or forgets them when the customer said so. */
    save: () => {
      if (!hasChoices) {
        return;
      }
      dishPicks.set(menuItemId, picks).catch(() => undefined);
      if (memory.available && remember) {
        tasteMemoryApi.remember(menuItemId, picks).catch(() => undefined);
      } else if (memory.available && memory.choiceIds !== null) {
        tasteMemoryApi.forget(menuItemId).catch(() => undefined);
      }
    },
  };
}
