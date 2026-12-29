import {useCallback, useEffect, useState} from 'react';
import {useAdvancedFeature} from '../../core/advanced/advancedFeatures';
import {AppApiError} from '../../core/http/apiError';
import {httpClient} from '../../core/http/httpClient';
import type {CompanyCharge} from '../checkout/domain/checkoutTypes';
import {paysNow, teamMealsApi, type TeamMembership} from '../teamMeals/teamMealsApi';

export interface OfficeMealItem {
  menuItemId: string;
  quantity: number;
}

export const officeMealApi = {
  /** What the company would pay towards these dishes now, in paise. Holds nothing. */
  async share(charge: CompanyCharge, items: readonly OfficeMealItem[]): Promise<number> {
    const answer = await httpClient.post<{companySharePaise?: unknown} | null>('/api/v1/advanced/corporate-meals/quote', {...charge, items});
    const share = answer?.companySharePaise;
    if (typeof share !== 'number' || !Number.isSafeInteger(share) || share <= 0) throw new Error('OFFICE_MEAL_INVALID_RESPONSE');
    return share;
  },
};

const REASONS: Record<string, string> = {
  OUTSIDE_MEAL_HOURS: 'Your company pays only at its meal times',
  MEAL_TOO_SMALL: 'This order is too small for your company to pay a part',
  DAILY_MEALS_USED: 'Your company already paid for your meals today',
  COMPANY_BUDGET_USED: 'Your company’s meal money for this month is used up',
  MONTHLY_ALLOWANCE_USED: 'You have used your meal money for this month',
  CHARGE_RESERVATION_EXISTS: 'Your company’s part is still held for a bill you left. It comes back within 10 minutes',
  COMPANY_SUSPENDED: 'Your company is not paying for meals right now',
  COMPANY_TERMS_NOT_SET: 'Your company is not paying for meals right now',
  NOT_IN_A_COMPANY: 'You are no longer in a company',
  INVALID_HEADCOUNT: 'That is more people than your company has seats for',
  TEAM_MEALS_ARE_FOR_MANAGERS: 'Only your company’s meal managers can order team meals',
  COMPANY_SHARE_NOT_ENABLED: 'Office meals can’t be used at checkout yet',
  COMPANY_SHARE_CART_TOO_LARGE: 'Office meals are for up to 50 dishes, 100 of each',
};

export const HELD_NOTE = `${REASONS.CHARGE_RESERVATION_EXISTS}.`;
export const ONE_OF_TWO = 'a coupon and an office meal can’t be used together.';

let checkoutRefuses = false;
/** Tests only. */
export const resetOfficeMealForTests = () => {
  checkoutRefuses = false;
};

/** Why checkout refused the company's part for good, or null when trying again as it is may work. */
export function officeMealRefusal(error: unknown): string | null {
  if (!(error instanceof AppApiError) || !error.status || error.status >= 500 || error.code === 'COMPANY_SHARE_PRICE_CHANGED') return null;
  if (error.code === 'COMPANY_SHARE_NOT_ENABLED') checkoutRefuses = true;
  const reason = REASONS[error.code] ?? (error.code.startsWith('COMPANY_SHARE') ? 'Your company could not pay for this order' : null);
  return reason && `${reason}. Office meal was turned off. Checkout again to pay it all yourself.`;
}

/**
 * The company's part of the meal in this cart. Off to start with, and off again once the cart is gone. Nothing shows
 * unless the person is in a company that pays right now.
 */
export function useOfficeMeal(items: readonly OfficeMealItem[], enabled: boolean) {
  const featureOn = useAdvancedFeature('corporate-meals');
  const active = featureOn && enabled && items.length > 0 && !checkoutRefuses;
  // Stays after the cart became a bill, which names the company.
  const [member, setMember] = useState<TeamMembership | null>(null);
  const [seatLimit, setSeatLimit] = useState(0);
  const [on, setOn] = useState(false);
  /** The typed number of people of a team meal; null for the person's own meal. */
  const [people, setPeople] = useState<string | null>(null);
  const [share, setShare] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [canRetry, setCanRetry] = useState(false);
  const [tries, setTries] = useState(0);
  const [note, setNote] = useState<string | null>(null);

  // shortcut: read once per cart, so a meal time that starts while the cart is open shows on the next visit; add a timer if people miss it.
  useEffect(() => {
    if (!active) {
      setOn(false);
      setPeople(null);
      setShare(null);
      setNote(null);
      return undefined;
    }
    let live = true;
    setMember(null);
    setSeatLimit(0);
    teamMealsApi.me().then(async found => {
      if (!live) return;
      setMember(found);
      if (!found?.manager) return;
      const {seatLimit: seats} = await teamMealsApi.company();
      if (live) setSeatLimit(seats);
    }).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [active]);

  const shown = active && member !== null && paysNow(member);
  const headcount = people === null ? null : Number(people);
  const peopleWrong = headcount !== null && !(headcount >= 2 && headcount <= seatLimit);
  const key = items.map(item => `${item.menuItemId}:${item.quantity}`).sort().join(',');

  useEffect(() => {
    setProblem(null);
    setCanRetry(false);
    if (!shown || peopleWrong) {
      setShare(null);
      return undefined;
    }
    let live = true;
    officeMealApi.share(headcount === null ? {kind: 'MEAL'} : {kind: 'TEAM_MEAL', headcount}, items).then(
      paise => live && setShare(paise),
      error => {
        if (!live) return;
        const reason = error instanceof AppApiError ? REASONS[error.code] : undefined;
        setShare(null);
        setProblem(reason ?? 'Could not be checked right now');
        setCanRetry(!reason);
      },
    );
    return () => {
      live = false;
    };
    // key stands for items; the array itself changes on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, key, headcount, peopleWrong, tries]);

  const turnOff = useCallback((why: string | null = null) => {
    setOn(false);
    setNote(why);
  }, []);
  const isOn = shown && on && share !== null;
  let charge: CompanyCharge | null = null;
  if (isOn) charge = headcount === null ? {kind: 'MEAL'} : {kind: 'TEAM_MEAL', headcount};

  return {
    shown,
    companyName: member?.companyName ?? null,
    mealsLeft: member?.mealsLeftToday ?? 0,
    /** Above 1 only for a manager, who may also order for the team. */
    seatLimit,
    people,
    setPeople,
    share,
    problem: peopleWrong ? `Type a number from 2 to ${seatLimit}` : problem,
    retry: canRetry ? () => setTries(count => count + 1) : null,
    /** Sent with the checkout; null while the company pays nothing. */
    charge,
    turnOn: () => {
      setOn(true);
      setNote(null);
    },
    turnOff,
    /** One line about why it went off. */
    note,
  };
}

export type OfficeMealModel = ReturnType<typeof useOfficeMeal>;
