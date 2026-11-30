import type {PlanRequest, PlanRequestMeal} from '../api/customPlanApi';
import {
  PLAN_DAYS,
  PLAN_LENGTHS,
  PLAN_SLOTS,
  dayName,
  distanceLabel,
  draftSummary,
  draftTotalPrice,
  draftWeeklyPrice,
  formatDeadline,
  lengthLabel,
  mealSlotTitle,
  mealStatusBadge,
  needsCustomerAnswer,
  progressOf,
  requestClosedText,
  requestStatusBadge,
  slotName,
  swapPreview,
  timeLeft,
  weeksOf,
  type DraftMeal,
} from './customPlanPresentation';

const local = (y: number, m: number, d: number, h: number, min: number) =>
  new Date(y, m, d, h, min);
const iso = (date: Date) => date.toISOString();

function meal(over: Partial<PlanRequestMeal> = {}): PlanRequestMeal {
  return {
    id: 'm1',
    isoDayOfWeek: 1,
    mealSlotCode: 'LUNCH',
    chefIdentityId: 'c1',
    kitchenId: 'k1',
    kitchenName: 'Kitchen 1',
    menuItemId: 'i1',
    itemName: 'Dal',
    quantity: 1,
    unitPrice: '140',
    status: 'WAITING_CHEF',
    answerBy: null,
    replacementUsed: false,
    suggestion: null,
    ...over,
  };
}

function request(meals: PlanRequestMeal[]): PlanRequest {
  return {
    id: 'r1',
    status: 'WAITING',
    closeReason: null,
    billingPeriod: 'WEEKLY',
    weeks: 1,
    deliveryAddressId: 'a1',
    payBy: null,
    weeklyPrice: '0',
    totalPrice: '0',
    currency: 'INR',
    createdAt: '2026-12-01T00:00:00.000Z',
    meals,
  };
}

function draft(over: Partial<DraftMeal>): DraftMeal {
  return {
    isoDayOfWeek: 1,
    mealSlotCode: 'LUNCH',
    chefIdentityId: 'c1',
    kitchenId: 'k1',
    kitchenName: 'K',
    menuItemId: 'i1',
    itemName: 'Dal',
    unitPrice: 140,
    quantity: 1,
    imageUrl: null,
    ...over,
  };
}

describe('customPlanPresentation', () => {
  it('lists days, slots and lengths', () => {
    expect(PLAN_DAYS).toEqual([1, 2, 3, 4, 5, 6]);
    expect(PLAN_SLOTS).toEqual(['BREAKFAST', 'LUNCH', 'DINNER']);
    expect(PLAN_LENGTHS.map(l => [l.value, l.label, l.weeks])).toEqual([
      ['WEEKLY', '1 week', 1],
      ['FORTNIGHTLY', '2 weeks', 2],
      ['MONTHLY', '1 month', 4],
    ]);
  });

  it('names days, slots and meal slots', () => {
    expect(dayName(3, 'long')).toBe('Wednesday');
    expect(dayName(3, 'short')).toBe('Wed');
    expect(dayName(7, 'short')).toBe('Sun');
    expect(dayName(9, 'long')).toBe('');
    expect(slotName('LUNCH')).toBe('Lunch');
    expect(slotName('SNACK')).toBe('Snack');
    expect(mealSlotTitle(3, 'LUNCH', 'long')).toBe('Wednesday lunch');
    expect(mealSlotTitle(3, 'LUNCH', 'short')).toBe('Wed lunch');
  });

  it('labels lengths', () => {
    expect(lengthLabel('FORTNIGHTLY')).toBe('2 weeks');
    expect(lengthLabel('MONTHLY')).toBe('1 month');
    expect(lengthLabel('x')).toBe('1 week');
    expect(weeksOf('MONTHLY')).toBe(4);
    expect(weeksOf('x')).toBe(1);
  });

  it('draftPricesMultiplyQuantityAndWeeks', () => {
    const meals = [draft({}), draft({isoDayOfWeek: 2, unitPrice: 160, quantity: 2})];
    expect(draftWeeklyPrice(meals)).toBe(460);
    expect(draftTotalPrice(meals, 'FORTNIGHTLY')).toBe(920);
  });

  it('summarises a draft', () => {
    const meals = [
      draft({isoDayOfWeek: 1}),
      draft({isoDayOfWeek: 2}),
      draft({isoDayOfWeek: 3, chefIdentityId: 'c2'}),
    ];
    expect(draftSummary(meals)).toBe('3 meals · 2 chefs');
    expect(draftSummary([draft({})])).toBe('1 meal · 1 chef');
  });

  it('deadlineFormatsMorningNoonAndMidnight', () => {
    expect(formatDeadline(iso(local(2026, 11, 2, 11, 10)))).toBe('Wed, 2 Dec, 11:10 am');
    expect(formatDeadline(iso(local(2026, 11, 2, 12, 0)))).toBe('Wed, 2 Dec, 12:00 pm');
    expect(formatDeadline(iso(local(2026, 11, 2, 0, 5)))).toBe('Wed, 2 Dec, 12:05 am');
    expect(formatDeadline(iso(local(2026, 11, 2, 17, 45)))).toBe('Wed, 2 Dec, 5:45 pm');
    expect(formatDeadline('nonsense')).toBe('');
  });

  it('timeLeftRoundsDownHoursAndShowsMinutesUnderAnHour', () => {
    const base = local(2026, 11, 2, 9, 0);
    const deadline = (min: number) => iso(new Date(base.getTime() + min * 60000));
    expect(timeLeft(deadline(14 * 60 + 50), base.getTime())).toBe('14 h left');
    expect(timeLeft(deadline(60), base.getTime())).toBe('1 h left');
    expect(timeLeft(deadline(40), base.getTime())).toBe('40 min left');
    expect(timeLeft(deadline(0.2), base.getTime())).toBe('1 min left');
    expect(timeLeft(deadline(0), base.getTime())).toBe('Time is up');
    expect(timeLeft(deadline(-5), base.getTime())).toBe('Time is up');
    expect(timeLeft('nonsense', 0)).toBe('Time is up');
  });

  it('badges meal status', () => {
    const now = Date.parse('2026-12-02T00:00:00Z');
    expect(mealStatusBadge(meal({status: 'ACCEPTED'}), now)).toEqual({label: 'Accepted', tone: 'success'});
    expect(mealStatusBadge(meal(), now)).toEqual({label: 'Waiting', tone: 'neutral'});
    expect(mealStatusBadge(meal({answerBy: '2026-12-02T05:00:00Z'}), now)).toEqual({
      label: 'Waiting · 5 h left',
      tone: 'neutral',
    });
    expect(mealStatusBadge(meal({status: 'SUGGESTED'}), now)).toEqual({label: 'Needs your answer', tone: 'warning'});
    expect(mealStatusBadge(meal({status: 'SWAP_ASKED'}), now)).toEqual({label: 'Asking the other chef', tone: 'neutral'});
    expect(mealStatusBadge(meal({status: 'REJECTED'}), now)).toEqual({label: 'Said no', tone: 'error'});
  });

  it('aClosedRequestsMealsGetNeutralBadges', () => {
    const now = Date.parse('2026-12-02T00:00:00Z');
    const noAnswer = {label: 'No answer', tone: 'neutral'};
    expect(mealStatusBadge(meal({status: 'ACCEPTED'}), now, false)).toEqual({label: 'Accepted', tone: 'success'});
    expect(mealStatusBadge(meal({status: 'REJECTED'}), now, false)).toEqual({label: 'Said no', tone: 'error'});
    expect(mealStatusBadge(meal({status: 'SUGGESTED'}), now, false)).toEqual(noAnswer);
    expect(mealStatusBadge(meal({status: 'WAITING_CHEF'}), now, false)).toEqual(noAnswer);
    expect(mealStatusBadge(meal({status: 'SWAP_ASKED'}), now, false)).toEqual(noAnswer);
  });

  it('badges request status and closed text', () => {
    const badge = (status: PlanRequest['status']) => requestStatusBadge({status, closeReason: null});
    expect(badge('WAITING')).toEqual({label: 'Waiting for chefs', tone: 'warning'});
    expect(badge('READY_TO_PAY')).toEqual({label: 'Ready to start', tone: 'success'});
    expect(badge('STARTED')).toEqual({label: 'Started', tone: 'success'});
    expect(badge('REJECTED')).toEqual({label: 'Not accepted', tone: 'error'});
    expect(badge('CANCELLED')).toEqual({label: 'Cancelled', tone: 'neutral'});
    expect(badge('EXPIRED')).toEqual({label: 'Ended', tone: 'neutral'});
    expect(requestClosedText('CHEF_REJECTED')).toBe('A chef could not take a meal, so this request ended.');
    expect(requestClosedText('CUSTOMER_CANCELLED')).toBe('You cancelled this request.');
    expect(requestClosedText('CUSTOMER_TIMEOUT')).toBe('This request ended because an answer was not given in time.');
    expect(requestClosedText('PAYMENT_TIMEOUT')).toBe('This request ended because it was not paid in time.');
    expect(requestClosedText(null)).toBe('This request has ended.');
  });

  it('needsCustomerAnswer', () => {
    const suggestion = (status: 'WAITING_CUSTOMER' | 'WAITING_OTHER_CHEF') => ({
      id: 's',
      kind: 'DISH' as const,
      menuItemId: null,
      itemName: null,
      unitPrice: null,
      isoDayOfWeek: null,
      mealSlotCode: null,
      swapWithMealId: null,
      note: null,
      status,
    });
    expect(needsCustomerAnswer(meal({status: 'SUGGESTED', suggestion: suggestion('WAITING_CUSTOMER')}))).toBe(true);
    expect(needsCustomerAnswer(meal({status: 'SUGGESTED', suggestion: suggestion('WAITING_OTHER_CHEF')}))).toBe(false);
    expect(needsCustomerAnswer(meal({status: 'REJECTED'}))).toBe(true);
    expect(needsCustomerAnswer(meal({status: 'ACCEPTED'}))).toBe(false);
  });

  it('progressCountsAcceptedAndNeedsYou', () => {
    const r = request([
      meal({id: 'a', status: 'ACCEPTED'}),
      meal({id: 'b', status: 'REJECTED', answerBy: '2026-12-03T00:00:00Z'}),
      meal({id: 'c', status: 'REJECTED', answerBy: '2026-12-02T00:00:00Z'}),
      meal({id: 'd'}),
    ]);
    expect(progressOf(r)).toEqual({
      accepted: 1,
      total: 4,
      needYou: 2,
      earliestAnswerBy: '2026-12-02T00:00:00Z',
    });
    expect(progressOf(request([meal()])).earliestAnswerBy).toBeNull();
  });

  const swap = (id: string, other: string, day: number, slot: 'LUNCH' | 'DINNER') =>
    meal({
      id,
      isoDayOfWeek: day,
      mealSlotCode: slot,
      itemName: id,
      status: 'SUGGESTED',
      suggestion: {
        id: 's',
        kind: 'SWAP',
        menuItemId: null,
        itemName: null,
        unitPrice: null,
        isoDayOfWeek: null,
        mealSlotCode: null,
        swapWithMealId: other,
        note: null,
        status: 'WAITING_CUSTOMER',
      },
    });

  it('swapPreviewExchangesTheTwoSlots', () => {
    const mine = swap('mine', 'other', 1, 'LUNCH');
    const other = meal({id: 'other', isoDayOfWeek: 3, mealSlotCode: 'DINNER', itemName: 'other'});
    expect(swapPreview(request([mine, other]), mine)).toEqual({
      now: [mine, other],
      after: [
        {slot: 'Wednesday dinner', meal: mine},
        {slot: 'Monday lunch', meal: other},
      ],
    });
    expect(swapPreview(request([mine, other]), other)).toBeNull();
  });

  it('swapPreviewIsNullWhenTheOtherMealIsGone', () => {
    const mine = swap('mine', 'gone', 1, 'LUNCH');
    expect(swapPreview(request([mine]), mine)).toBeNull();
  });

  it('labels distance', () => {
    expect(distanceLabel(850)).toBe('850 m');
    expect(distanceLabel(853)).toBe('850 m');
    expect(distanceLabel(1234)).toBe('1.2 km');
    expect(distanceLabel(996)).toBe('1.0 km');
  });
});
