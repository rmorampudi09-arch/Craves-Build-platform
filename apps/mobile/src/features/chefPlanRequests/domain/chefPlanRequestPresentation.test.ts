import type {ChefPlanRequest} from '../api/chefPlanRequestApi';
import {
  chefMealBadge,
  chefRequestSubtitle,
  customerLine,
  groupRequests,
  toAnswerCount,
  weekCellLabel,
} from './chefPlanRequestPresentation';

const meal = (id: string, day: number, slot: 'LUNCH' | 'DINNER', status = 'WAITING_CHEF') =>
  ({
    id,
    isoDayOfWeek: day,
    mealSlotCode: slot,
    status,
    answerBy: null,
    suggestion: null,
  }) as never;
const req = (
  requestId: string,
  bucket: ChefPlanRequest['bucket'],
  meals: unknown[] = [meal('m1', 1, 'LUNCH')],
  customerArea: string | null = 'Madhapur',
) => ({requestId, bucket, customerFirstName: 'Asha', customerArea, meals}) as ChefPlanRequest;

describe('chef plan request presentation', () => {
  it('countsRequestsToAnswer', () => {
    expect(
      toAnswerCount([req('a', 'TO_ANSWER'), req('b', 'CLOSED'), req('c', 'TO_ANSWER')]),
    ).toBe(2);
    expect(toAnswerCount([])).toBe(0);
  });

  it('groupsByBucket', () => {
    const groups = groupRequests([
      req('a', 'CLOSED'),
      req('b', 'TO_ANSWER'),
      req('c', 'WAITING_OTHERS'),
      req('d', 'TO_ANSWER'),
    ]);
    expect(groups.toAnswer.map(r => r.requestId)).toEqual(['b', 'd']);
    expect(groups.waiting.map(r => r.requestId)).toEqual(['c']);
    expect(groups.closed.map(r => r.requestId)).toEqual(['a']);
  });

  it('subtitleNamesTheChefsMeals', () => {
    expect(chefRequestSubtitle(req('a', 'TO_ANSWER'))).toBe('1 meal a week from you: Mon lunch');
    expect(
      chefRequestSubtitle(
        req('a', 'TO_ANSWER', [meal('m1', 1, 'LUNCH'), meal('m2', 3, 'LUNCH')]),
      ),
    ).toBe('2 meals a week from you: Mon lunch, Wed lunch');
  });

  it('weekCellLabels', () => {
    expect(
      (['FREE', 'YOURS', 'CURRENT', 'SWAPPABLE', 'TAKEN'] as const).map(weekCellLabel),
    ).toEqual(['Free', 'Yours', 'Now', 'Swap', 'Taken']);
  });

  it('badges', () => {
    expect(chefMealBadge(meal('m', 1, 'LUNCH', 'ACCEPTED'), 0)).toEqual({
      label: 'You accepted',
      tone: 'success',
    });
    expect(chefMealBadge(meal('m', 1, 'LUNCH', 'SUGGESTED'), 0)?.label).toBe(
      'You suggested a change',
    );
    expect(chefMealBadge(meal('m', 1, 'LUNCH', 'SWAP_ASKED'), 0)?.tone).toBe('neutral');
    expect(chefMealBadge(meal('m', 1, 'LUNCH', 'REJECTED'), 0)).toEqual({
      label: 'You said no',
      tone: 'error',
    });
    expect(chefMealBadge(meal('m', 1, 'LUNCH'), 0)).toBeNull();
  });

  it('customerLine', () => {
    expect(customerLine(req('a', 'TO_ANSWER'))).toBe('Asha · Madhapur');
    expect(customerLine(req('a', 'TO_ANSWER', [], null))).toBe('Asha');
  });
});
