import {indiaDate, indiaMoment} from '../dishBatches/dishBatches';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The moment on the kitchen's clock, readable through the UTC getters whatever the phone is set to. */
const india = (iso: string) => new Date(Date.parse(iso) + 330 * 60_000);

/** "30 Nov" */
export function indiaDateText(iso: string): string {
  const date = india(iso);
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
}
/** "Sat 15 Nov" */
export const indiaDayText = (iso: string): string => `${WEEKDAYS[india(iso).getUTCDay()]} ${indiaDateText(iso)}`;

/** "19:30" (or "19:30:00") as "7:30 pm". */
export function clockText(time: string): string {
  const hour = Number(time.slice(0, 2));
  return `${hour % 12 || 12}:${time.slice(3, 5)} ${hour < 12 ? 'am' : 'pm'}`;
}

/** A day "2026-11-15" and a time "19:30" in India; null until chosen. */
export interface When {
  date: string | null;
  time: string | null;
}
export const whenOf = (iso: string): When => ({date: indiaDate(Date.parse(iso)), time: india(iso).toISOString().slice(11, 16)});
/** The exact moment of a chosen day and time; null while one is missing. */
export const whenMoment = ({date, time}: When): string | null =>
  date && time ? indiaMoment(date, Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))) : null;

/** "Sat 15 Nov, 7:30 pm" */
export const indiaMomentText = (iso: string): string => `${indiaDayText(iso)}, ${clockText(whenOf(iso).time!)}`;

/** "today", "yesterday", "3 days ago", counted in India days. */
export function daysAgoText(iso: string, now = Date.now()): string {
  const days = Math.round((Date.parse(indiaDate(now)) - Date.parse(indiaDate(Date.parse(iso)))) / 86_400_000);
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
}
