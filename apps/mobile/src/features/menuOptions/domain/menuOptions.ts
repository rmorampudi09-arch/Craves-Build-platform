export const MEAL_PERIODS = ['BREAKFAST', 'LUNCH', 'SNACKS', 'DINNER', 'LATE_NIGHT'] as const;
export type MealPeriod = (typeof MEAL_PERIODS)[number];
export const MEAL_NAMES: Record<MealPeriod, string> = {
  BREAKFAST: 'Breakfast',
  LUNCH: 'Lunch',
  SNACKS: 'Snacks',
  DINNER: 'Dinner',
  LATE_NIGHT: 'Late night',
};

/** Monday first, the way the chef sees a week. */
export const WEEK_DAYS = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'] as const;
export type WeekDay = (typeof WEEK_DAYS)[number];
export const dayName = (day: WeekDay) => day.charAt(0) + day.slice(1, 3).toLowerCase();

export interface OptionChoice {
  id: string;
  name: string;
  priceDeltaPaise: number;
  available: boolean;
}
export interface OptionGroup {
  id: string;
  name: string;
  minSelect: number;
  maxSelect: number;
  choices: OptionChoice[];
}
export interface DishOptions {
  menuItemId: string;
  groups: OptionGroup[];
  /** The meals the dish is sold at; empty means whenever the kitchen is open. */
  mealPeriods: MealPeriod[];
  version: number;
}
/** One meal of a kitchen. Times are "HH:mm" in India; an end before the start runs past midnight. */
export interface MealWindow {
  period: MealPeriod;
  startsAt: string;
  endsAt: string;
  days: WeekDay[];
}

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
const count = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : fallback;
const isMeal = (value: unknown): value is MealPeriod => MEAL_PERIODS.includes(value as MealPeriod);
const isDay = (value: unknown): value is WeekDay => WEEK_DAYS.includes(value as WeekDay);

function parseGroup(value: unknown): OptionGroup | null {
  const raw = record(value);
  if (!raw || !text(raw.id) || !text(raw.name) || !Array.isArray(raw.choices)) {
    return null;
  }
  const choices: OptionChoice[] = [];
  for (const entry of raw.choices) {
    const choice = record(entry);
    if (choice && text(choice.id) && text(choice.name)) {
      choices.push({
        id: text(choice.id),
        name: text(choice.name),
        priceDeltaPaise: count(choice.priceDeltaPaise, 0),
        available: choice.available !== false,
      });
    }
  }
  return {
    id: text(raw.id),
    name: text(raw.name),
    minSelect: count(raw.minSelect, 0),
    maxSelect: Math.max(1, count(raw.maxSelect, 1)),
    choices,
  };
}

export function parseDishOptions(value: unknown): DishOptions | null {
  const raw = record(value);
  if (!raw || !text(raw.menuItemId)) {
    return null;
  }
  const groups = Array.isArray(raw.groups) ? raw.groups.map(parseGroup) : [];
  return {
    menuItemId: text(raw.menuItemId),
    groups: groups.filter((group): group is OptionGroup => group !== null),
    mealPeriods: Array.isArray(raw.mealPeriods) ? raw.mealPeriods.filter(isMeal) : [],
    version: count(raw.version, 0),
  };
}

export function parseMealWindows(value: unknown): MealWindow[] | null {
  const raw = record(value);
  if (!raw || !Array.isArray(raw.periods)) {
    return null;
  }
  const windows: MealWindow[] = [];
  for (const entry of raw.periods) {
    const item = record(entry);
    const startsAt = /^([01]\d|2[0-3]):[0-5]\d/.exec(text(item?.startsAt))?.[0];
    const endsAt = /^([01]\d|2[0-3]):[0-5]\d/.exec(text(item?.endsAt))?.[0];
    if (item && isMeal(item.period) && startsAt && endsAt) {
      // No days given means every day.
      const days = Array.isArray(item.days) ? WEEK_DAYS.filter(day => (item.days as unknown[]).filter(isDay).includes(day)) : [...WEEK_DAYS];
      windows.push({period: item.period, startsAt, endsAt, days});
    }
  }
  return windows;
}

// ---- Choosing -------------------------------------------------------------------------------------------------

/** What a group asks for, as its tag: "Choose 1", "Choose 2 to 3", "Up to 2". */
export function groupRule({minSelect, maxSelect}: Pick<OptionGroup, 'minSelect' | 'maxSelect'>): string {
  if (minSelect === 0) {
    return `Up to ${maxSelect}`;
  }
  return minSelect === maxSelect ? `Choose ${minSelect}` : `Choose ${minSelect} to ${maxSelect}`;
}

/** The picks that still exist, are not off today and fit their group's limit, in the menu's own order. */
export function validPicks(options: DishOptions, picks: readonly string[]): string[] {
  return options.groups.flatMap(group =>
    group.choices
      .filter(choice => choice.available && picks.includes(choice.id))
      .slice(0, group.maxSelect)
      .map(choice => choice.id),
  );
}

const pickedIn = (group: OptionGroup, picks: readonly string[]) => group.choices.filter(choice => picks.includes(choice.id));

/** Tapping a choice: one-of groups swap, others tick and untick. Null when the group is already full. */
export function togglePick(group: OptionGroup, picks: readonly string[], choiceId: string): string[] | null {
  if (picks.includes(choiceId)) {
    // The one pick of a must-choose group can only be swapped, not cleared.
    return group.maxSelect === 1 && group.minSelect === 1 ? [...picks] : picks.filter(id => id !== choiceId);
  }
  const mine = pickedIn(group, picks).map(choice => choice.id);
  if (group.maxSelect === 1) {
    return [...picks.filter(id => !mine.includes(id)), choiceId];
  }
  return mine.length >= group.maxSelect ? null : [...picks, choiceId];
}

/** Groups that still need a pick. */
export function missingGroups(options: DishOptions, picks: readonly string[]): OptionGroup[] {
  return options.groups.filter(group => pickedIn(group, picks).length < group.minSelect);
}

export function picksExtraPaise(options: DishOptions, picks: readonly string[]): number {
  return options.groups
    .flatMap(group => pickedIn(group, picks))
    .reduce((total, choice) => total + choice.priceDeltaPaise, 0);
}

/** "Half · Extra butter": the picks on one line. */
export function picksText(options: DishOptions, picks: readonly string[]): string {
  return options.groups
    .flatMap(group => pickedIn(group, picks))
    .map(choice => choice.name)
    .join(' · ');
}

/** "Next time Half and Extra butter are picked for you". */
export function rememberText(options: DishOptions, picks: readonly string[]): string {
  const names = options.groups.flatMap(group => pickedIn(group, picks)).map(choice => choice.name);
  if (names.length < 2) {
    return `Next time ${names[0] ? `${names[0]} is` : 'your choices are'} picked for you`;
  }
  return `Next time ${names.slice(0, -1).join(', ')} and ${names[names.length - 1]} are picked for you`;
}

// ---- Meal hours -----------------------------------------------------------------------------------------------

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** India has one time zone and no summer time, so a kitchen's clock is UTC + 5:30 whatever the phone is set to. */
export function kitchenClock(now: number): {day: number; minutes: number} {
  const india = new Date(now + 330 * 60_000);
  return {day: (india.getUTCDay() + 6) % 7, minutes: india.getUTCHours() * 60 + india.getUTCMinutes()};
}

function windowOpen(window: MealWindow, now: number): boolean {
  const {day, minutes} = kitchenClock(now);
  const today = window.days.includes(WEEK_DAYS[day]);
  const start = minutesOf(window.startsAt);
  const end = minutesOf(window.endsAt);
  if (start < end) {
    return today && minutes >= start && minutes < end;
  }
  return (today && minutes >= start) || (window.days.includes(WEEK_DAYS[(day + 6) % 7]) && minutes < end);
}

/** The dish's meals that have hours set, in the day's order. */
export function dishWindows(mealPeriods: readonly MealPeriod[], windows: readonly MealWindow[]): MealWindow[] {
  return MEAL_PERIODS.flatMap(period => (mealPeriods.includes(period) ? windows.filter(window => window.period === period) : []));
}

export interface ServedState {
  /** False only when the hours are known and none is open now. */
  served: boolean;
  /** The meal being served now, for the green tag. */
  meal: MealPeriod | null;
}
export function servedNow(mealPeriods: readonly MealPeriod[], windows: readonly MealWindow[], now = Date.now()): ServedState {
  const mine = dishWindows(mealPeriods, windows);
  if (!mine.length) {
    return {served: true, meal: null};
  }
  const open = mine.find(window => windowOpen(window, now));
  return {served: Boolean(open), meal: open?.period ?? null};
}

function clockParts(time: string): {clock: string; half: 'am' | 'pm'} {
  const minutes = minutesOf(time);
  const hour = Math.floor(minutes / 60);
  return {clock: `${hour % 12 || 12}:${time.slice(3, 5)}`, half: hour < 12 ? 'am' : 'pm'};
}
export function formatClock(time: string): string {
  const {clock, half} = clockParts(time);
  return `${clock} ${half}`;
}
/** "12:00 to 3:00 pm", or "11:00 am to 3:00 pm" when the halves of the day differ. */
export function hoursText({startsAt, endsAt}: Pick<MealWindow, 'startsAt' | 'endsAt'>): string {
  const start = clockParts(startsAt);
  return `${start.clock}${start.half === clockParts(endsAt).half ? '' : ` ${start.half}`} to ${formatClock(endsAt)}`;
}
/** "Mon to Fri", "Mon, Wed"; empty for every day. */
export function daysText(days: readonly WeekDay[]): string {
  const indexes = WEEK_DAYS.flatMap((day, index) => (days.includes(day) ? [index] : []));
  if (indexes.length === 7) {
    return '';
  }
  const run = indexes.length > 2 && indexes[indexes.length - 1] - indexes[0] === indexes.length - 1;
  return run
    ? `${dayName(WEEK_DAYS[indexes[0]])} to ${dayName(WEEK_DAYS[indexes[indexes.length - 1]])}`
    : indexes.map(index => dayName(WEEK_DAYS[index])).join(', ');
}

/** "Served at Lunch (12:00 to 3:00 pm) and Dinner (7:00 to 10:30 pm)."; null when the dish has no meal hours. */
export function mealHoursText(mealPeriods: readonly MealPeriod[], windows: readonly MealWindow[]): string | null {
  const parts = dishWindows(mealPeriods, windows).map(
    window => `${MEAL_NAMES[window.period]} (${[hoursText(window), daysText(window.days)].filter(Boolean).join(', ')})`,
  );
  if (!parts.length) {
    return null;
  }
  const last = parts.pop();
  return `Served at ${parts.length ? `${parts.join(', ')} and ${last}` : last}.`;
}

// ---- What an order kept ---------------------------------------------------------------------------------------

/** One choice an order line was sold with. */
export interface ChosenOption {
  group: string;
  choice: string;
}
/** Missing, empty or odd entries read as "no choices", so an older order or server never breaks the page. */
export function parseChosenOptions(value: unknown): ChosenOption[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap(entry => {
    const raw = record(entry);
    const choice = text(raw?.choice);
    return choice ? [{group: text(raw?.group), choice}] : [];
  });
}
/** "Extras: Raita, Papad · Spice: Hot", the same line as on the website. */
export function chosenOptionsText(options: readonly ChosenOption[]): string {
  const groups = new Map<string, string[]>();
  options.forEach(({group, choice}) => groups.set(group, [...(groups.get(group) ?? []), choice]));
  return [...groups].map(([group, choices]) => (group ? `${group}: ${choices.join(', ')}` : choices.join(', '))).join(' · ');
}
/** The line under an ordered dish, from the order's `chosenOptions`; undefined when it has none. */
export const orderChoicesText = (value: unknown): string | undefined => chosenOptionsText(parseChosenOptions(value)) || undefined;
