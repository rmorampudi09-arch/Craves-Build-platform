const MINUTE = 60_000;
const HALF_HOUR = 30 * MINUTE;
const DAY = 24 * 60 * MINUTE;
const INDIA = 330 * MINUTE;
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Time to look at the bill and pay before the earliest slot becomes too soon. */
const PAY_MINUTES = 10;
// shortcut: offers 6 am to 11 pm because the server sends no kitchen hours with the window, use the hours once it does.
const FIRST_SLOT = 6 * 60;
const LAST_SLOT = 23 * 60;

export interface ScheduleDay {
  key: string;
  label: string;
  /** Exact moments, each on a half hour. */
  slots: string[];
}

const indiaDay = (time: number) => Math.floor((time + INDIA) / DAY);

function dayLabel(time: number, now: number): string {
  const away = indiaDay(time) - indiaDay(now);
  if (away < 2) {
    return away === 0 ? 'Today' : 'Tomorrow';
  }
  const date = new Date(time + INDIA);
  return `${DAY_NAMES[date.getUTCDay()].slice(0, 3)} ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
}

/** "1:30 pm" on the kitchen's clock. */
export function slotLabel(moment: string): string {
  const date = new Date(Date.parse(moment) + INDIA);
  const hour = date.getUTCHours();
  return `${hour % 12 || 12}:${String(date.getUTCMinutes()).padStart(2, '0')} ${hour < 12 ? 'am' : 'pm'}`;
}

/** "Tomorrow, 1:30 pm". */
export const bookedLabel = (moment: string, now = Date.now()) => `${dayLabel(Date.parse(moment), now)}, ${slotLabel(moment)}`;

/** The half hours a customer can book, by day: not sooner than the least lead time, not later than the furthest day. */
export function scheduleDays(minLeadMinutes: number, maxHorizonMinutes: number, now = Date.now()): ScheduleDay[] {
  const days: ScheduleDay[] = [];
  const last = now + maxHorizonMinutes * MINUTE;
  for (let time = Math.ceil((now + (minLeadMinutes + PAY_MINUTES) * MINUTE) / HALF_HOUR) * HALF_HOUR; time <= last; time += HALF_HOUR) {
    const minutes = ((time + INDIA) % DAY) / MINUTE;
    if (minutes < FIRST_SLOT || minutes > LAST_SLOT) {
      continue;
    }
    const key = String(indiaDay(time));
    if (days[days.length - 1]?.key !== key) {
      days.push({key, label: dayLabel(time, now), slots: []});
    }
    days[days.length - 1].slots.push(new Date(time).toISOString());
  }
  return days;
}
