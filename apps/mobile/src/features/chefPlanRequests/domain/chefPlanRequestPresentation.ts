import type {PlanRequestMeal} from '../../customPlans/api/customPlanApi';
import {mealSlotTitle} from '../../customPlans/domain/customPlanPresentation';
import type {ChefPlanRequest, WeekSlotState} from '../api/chefPlanRequestApi';

type Tone = 'neutral' | 'success' | 'warning' | 'error';

export function toAnswerCount(requests: readonly ChefPlanRequest[]): number {
  return requests.filter(r => r.bucket === 'TO_ANSWER').length;
}

export function groupRequests(requests: readonly ChefPlanRequest[]): {
  toAnswer: ChefPlanRequest[];
  waiting: ChefPlanRequest[];
  closed: ChefPlanRequest[];
} {
  return {
    toAnswer: requests.filter(r => r.bucket === 'TO_ANSWER'),
    waiting: requests.filter(r => r.bucket === 'WAITING_OTHERS'),
    closed: requests.filter(r => r.bucket === 'CLOSED'),
  };
}

export function chefRequestSubtitle(request: Pick<ChefPlanRequest, 'meals'>): string {
  const count = request.meals.length;
  const slots = request.meals
    .map(m => mealSlotTitle(m.isoDayOfWeek, m.mealSlotCode, 'short'))
    .join(', ');
  return `${count} ${count === 1 ? 'meal' : 'meals'} a week from you: ${slots}`;
}

export function customerLine(
  request: Pick<ChefPlanRequest, 'customerFirstName' | 'customerArea'>,
): string {
  return request.customerArea
    ? `${request.customerFirstName} · ${request.customerArea}`
    : request.customerFirstName;
}

export function chefMealBadge(
  meal: Pick<PlanRequestMeal, 'status'>,
  _nowMs: number,
): {label: string; tone: Tone} | null {
  switch (meal.status) {
    case 'ACCEPTED':
      return {label: 'You accepted', tone: 'success'};
    case 'SUGGESTED':
    case 'SWAP_ASKED':
      return {label: 'You suggested a change', tone: 'neutral'};
    case 'REJECTED':
      return {label: 'You said no', tone: 'error'};
    case 'WAITING_CHEF':
      return null;
  }
}

export function weekCellLabel(state: WeekSlotState): string {
  switch (state) {
    case 'FREE':
      return 'Free';
    case 'YOURS':
      return 'Yours';
    case 'CURRENT':
      return 'Now';
    case 'SWAPPABLE':
      return 'Swap';
    case 'TAKEN':
      return 'Taken';
  }
}
