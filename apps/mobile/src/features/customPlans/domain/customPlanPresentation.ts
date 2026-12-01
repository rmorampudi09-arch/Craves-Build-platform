import type {
  PlanLength,
  PlanRequest,
  PlanRequestMeal,
  PlanSlot,
} from '../api/customPlanApi';

type Tone = 'neutral' | 'success' | 'warning' | 'error';

export const PLAN_DAYS = [1, 2, 3, 4, 5, 6] as const;
export const PLAN_SLOTS: readonly PlanSlot[] = ['BREAKFAST', 'LUNCH', 'DINNER'];
export const PLAN_LENGTHS: readonly {value: PlanLength; label: string; weeks: 1 | 2 | 4}[] = [
  {value: 'WEEKLY', label: '1 week', weeks: 1},
  {value: 'FORTNIGHTLY', label: '2 weeks', weeks: 2},
  {value: 'MONTHLY', label: '1 month', weeks: 4},
];

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function dayName(isoDayOfWeek: number, style: 'long' | 'short'): string {
  const name = DAYS[isoDayOfWeek - 1] ?? '';
  return style === 'long' ? name : name.slice(0, 3);
}

export function slotName(slot: string): string {
  return slot.charAt(0).toUpperCase() + slot.slice(1).toLowerCase();
}

export function mealSlotTitle(isoDayOfWeek: number, slot: string, style: 'long' | 'short'): string {
  return `${dayName(isoDayOfWeek, style)} ${slotName(slot).toLowerCase()}`;
}

function lengthOf(length: string) {
  return PLAN_LENGTHS.find(l => l.value === length) ?? PLAN_LENGTHS[0];
}

export function lengthLabel(length: string): string {
  return lengthOf(length).label;
}

export function weeksOf(length: string): 1 | 2 | 4 {
  return lengthOf(length).weeks;
}

export interface DraftMeal {
  isoDayOfWeek: number;
  mealSlotCode: PlanSlot;
  chefIdentityId: string;
  kitchenId: string;
  kitchenName: string;
  menuItemId: string;
  itemName: string;
  unitPrice: number;
  quantity: number;
  imageUrl: string | null;
}

export function draftWeeklyPrice(meals: readonly DraftMeal[]): number {
  return meals.reduce((sum, m) => sum + m.unitPrice * m.quantity, 0);
}

export function draftTotalPrice(meals: readonly DraftMeal[], length: PlanLength): number {
  return draftWeeklyPrice(meals) * weeksOf(length);
}

export function draftSummary(meals: readonly DraftMeal[]): string {
  const chefs = new Set(meals.map(m => m.chefIdentityId)).size;
  return `${meals.length} ${meals.length === 1 ? 'meal' : 'meals'} · ${chefs} ${chefs === 1 ? 'chef' : 'chefs'}`;
}

export function formatDeadline(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return '';
  }
  const hour = d.getHours() % 12 || 12;
  const minute = String(d.getMinutes()).padStart(2, '0');
  const ampm = d.getHours() < 12 ? 'am' : 'pm';
  const day = dayName(((d.getDay() + 6) % 7) + 1, 'short');
  return `${day}, ${d.getDate()} ${MONTHS[d.getMonth()]}, ${hour}:${minute} ${ampm}`;
}

export function timeLeft(iso: string, nowMs: number): string {
  const ms = new Date(iso).getTime() - nowMs;
  if (!(ms > 0)) {
    return 'Time is up';
  }
  const hours = Math.floor(ms / 3600000);
  if (hours >= 1) {
    return `${hours} h left`;
  }
  return `${Math.max(1, Math.floor(ms / 60000))} min left`;
}

export function mealStatusBadge(
  meal: PlanRequestMeal,
  nowMs: number,
  requestOpen: boolean = true,
): {label: string; tone: Tone} {
  if (!requestOpen) {
    // A closed request takes no answers: only the final outcomes keep their badge.
    return meal.status === 'ACCEPTED'
      ? {label: 'Accepted', tone: 'success'}
      : meal.status === 'REJECTED'
        ? {label: 'Said no', tone: 'error'}
        : {label: 'No answer', tone: 'neutral'};
  }
  switch (meal.status) {
    case 'ACCEPTED':
      return {label: 'Accepted', tone: 'success'};
    case 'WAITING_CHEF':
      return {
        label: meal.answerBy ? `Waiting · ${timeLeft(meal.answerBy, nowMs)}` : 'Waiting',
        tone: 'neutral',
      };
    case 'SUGGESTED':
      return {label: 'Needs your answer', tone: 'warning'};
    case 'SWAP_ASKED':
      return {label: 'Asking the other chef', tone: 'neutral'};
    case 'REJECTED':
      return {label: 'Said no', tone: 'error'};
  }
}

export function requestStatusBadge(
  request: Pick<PlanRequest, 'status' | 'closeReason'>,
): {label: string; tone: Tone} {
  switch (request.status) {
    case 'WAITING':
      return {label: 'Waiting for chefs', tone: 'warning'};
    case 'READY_TO_PAY':
      return {label: 'Ready to start', tone: 'success'};
    case 'STARTED':
      return {label: 'Started', tone: 'success'};
    case 'REJECTED':
      return {label: 'Not accepted', tone: 'error'};
    case 'CANCELLED':
      return {label: 'Cancelled', tone: 'neutral'};
    case 'EXPIRED':
      return {label: 'Ended', tone: 'neutral'};
  }
}

export function requestClosedText(closeReason: string | null): string {
  switch (closeReason) {
    case 'CHEF_REJECTED':
      return 'A chef could not take a meal, so this request ended.';
    case 'CUSTOMER_CANCELLED':
      return 'You cancelled this request.';
    case 'CUSTOMER_TIMEOUT':
      return 'This request ended because an answer was not given in time.';
    case 'PAYMENT_TIMEOUT':
      return 'This request ended because it was not paid in time.';
    default:
      return 'This request has ended.';
  }
}

export function needsCustomerAnswer(meal: PlanRequestMeal): boolean {
  return (
    meal.status === 'REJECTED' ||
    (meal.status === 'SUGGESTED' && meal.suggestion?.status === 'WAITING_CUSTOMER')
  );
}

export function progressOf(request: PlanRequest): {
  accepted: number;
  total: number;
  needYou: number;
  earliestAnswerBy: string | null;
} {
  const need = request.meals.filter(needsCustomerAnswer);
  const times = need.map(m => m.answerBy).filter((t): t is string => !!t);
  const earliest = times.reduce<string | null>(
    (best, t) => (best === null || Date.parse(t) < Date.parse(best) ? t : best),
    null,
  );
  return {
    accepted: request.meals.filter(m => m.status === 'ACCEPTED').length,
    total: request.meals.length,
    needYou: need.length,
    earliestAnswerBy: earliest,
  };
}

export function swapPreview(
  request: PlanRequest,
  meal: PlanRequestMeal,
): {
  now: [PlanRequestMeal, PlanRequestMeal];
  after: [{slot: string; meal: PlanRequestMeal}, {slot: string; meal: PlanRequestMeal}];
} | null {
  if (meal.suggestion?.kind !== 'SWAP') {
    return null;
  }
  const other = request.meals.find(m => m.id === meal.suggestion?.swapWithMealId);
  if (!other) {
    return null;
  }
  return {
    now: [meal, other],
    after: [
      {slot: mealSlotTitle(other.isoDayOfWeek, other.mealSlotCode, 'long'), meal},
      {slot: mealSlotTitle(meal.isoDayOfWeek, meal.mealSlotCode, 'long'), meal: other},
    ],
  };
}

export function distanceLabel(meters: number): string {
  const rounded = Math.round(meters / 10) * 10;
  return rounded < 1000 ? `${rounded} m` : `${(meters / 1000).toFixed(1)} km`;
}
