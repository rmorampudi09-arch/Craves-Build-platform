import {apiClient} from '../../core/http/apiClient';
import {toAppApiError} from '../../core/http/apiError';
import {formatPrice} from '../../shared/format/rupees';
import {clockText} from '../partyOrders/indiaTime';

const BASE = '/api/v1/advanced/corporate-meals';
export const TEAM_NAME_LIMIT = 60;
export const INVITE_DAYS_MAX = 30;

const DAYS = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'] as const;
const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** What the company pays towards one meal, as agreed with Craves staff. */
export interface TeamAllowance {
  sharePercent: number;
  maxPerMealPaise: number;
  /** Monday is 0. */
  mealDays: number[];
  windowStart: string;
  windowEnd: string;
}
export interface TeamMembership {
  companyName: string;
  manager: boolean;
  /** null until staff have set what the company pays. */
  allowance: TeamAllowance | null;
  payingNow: boolean;
  mealsLeftToday: number;
  /** null: no monthly limit for one person. */
  monthLeftPaise: number | null;
}
export interface TeamCompany {
  seatLimit: number;
  members: number;
  /** The month now in India, "2026-11". */
  month: string;
}
export interface TeamInvite {
  id: string;
  /** Sent once, when the code is made. */
  code: string | null;
  maxUses: number;
  uses: number;
  expiresAt: string;
  revoked: boolean;
}
export interface TeamMember {
  personId: string;
  displayName: string;
  manager: boolean;
}
export interface TeamStatement {
  month: string;
  /** "2026-12-30", or null until staff have set the terms. */
  dueDate: string | null;
  meals: number;
  teamMeals: number;
  subtotalPaise: number;
  companySharePaise: number;
  people: {personId: string; displayName: string; meals: number; teamMeals: number; companySharePaise: number}[];
}

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);
const whole = (value: unknown): number | null => (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null);
const matching = (value: unknown, pattern: RegExp): string | null => (typeof value === 'string' && pattern.test(value) ? value : null);
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

function parseAllowance(value: unknown): TeamAllowance | null {
  const raw = record(value);
  const sharePercent = whole(raw?.sharePercent);
  const maxPerMealPaise = whole(raw?.maxPerMealPaise);
  const windowStart = matching(raw?.windowStart, CLOCK);
  const windowEnd = matching(raw?.windowEnd, CLOCK);
  if (!raw || sharePercent === null || maxPerMealPaise === null || !windowStart || !windowEnd || !Array.isArray(raw.mealDays)) {
    return null;
  }
  const days: unknown[] = raw.mealDays;
  return {sharePercent, maxPerMealPaise, windowStart, windowEnd, mealDays: DAYS.flatMap((day, index) => (days.includes(day) ? [index] : []))};
}

export function parseTeamMembership(value: unknown): TeamMembership | null {
  const raw = record(value);
  const companyName = text(raw?.companyName);
  const allowance = parseAllowance(raw?.allowance);
  const mealsLeftToday = whole(raw?.mealsLeftToday);
  // Terms that cannot be read must not pass for "no terms yet".
  if (!raw || !companyName || mealsLeftToday === null || (raw.allowance != null && !allowance)) {
    return null;
  }
  return {
    companyName,
    manager: raw.role === 'MANAGER',
    allowance,
    payingNow: raw.payingNow === true,
    mealsLeftToday,
    monthLeftPaise: whole(raw.monthLeftPaise),
  };
}

export function parseTeamCompany(value: unknown): TeamCompany | null {
  const raw = record(value);
  const seatLimit = whole(raw?.seatLimit);
  const members = whole(raw?.members);
  const month = matching(raw?.month, MONTH);
  return seatLimit === null || members === null || !month ? null : {seatLimit, members, month};
}

export function parseTeamInvite(value: unknown): TeamInvite | null {
  const raw = record(value);
  const id = text(raw?.id);
  const maxUses = whole(raw?.maxUses);
  const uses = whole(raw?.uses);
  const expiresAt = text(raw?.expiresAt);
  return !raw || !id || maxUses === null || uses === null || !expiresAt || !Number.isFinite(Date.parse(expiresAt))
    ? null
    : {id, code: text(raw.code), maxUses, uses, expiresAt, revoked: raw.revoked === true};
}

export function parseTeamStatement(value: unknown): TeamStatement | null {
  const raw = record(value);
  const month = matching(raw?.month, MONTH);
  const [meals, teamMeals, subtotalPaise, companySharePaise] = ['meals', 'teamMeals', 'subtotalPaise', 'companySharePaise'].map(key => whole(raw?.[key]));
  if (!raw || !month || meals === null || teamMeals === null || subtotalPaise === null || companySharePaise === null || !Array.isArray(raw.people)) {
    return null;
  }
  const people: TeamStatement['people'] = [];
  for (const entry of raw.people) {
    const line = record(entry);
    const personId = text(line?.personId);
    const share = whole(line?.companySharePaise);
    if (!line || !personId || share === null) {
      return null;
    }
    people.push({
      personId,
      displayName: text(line.displayName) ?? 'Past member',
      meals: whole(line.meals) ?? 0,
      teamMeals: whole(line.teamMeals) ?? 0,
      companySharePaise: share,
    });
  }
  return {month, dueDate: matching(raw.dueDate, /^\d{4}-\d{2}-\d{2}$/), meals, teamMeals, subtotalPaise, companySharePaise, people};
}

function sure<T>(parsed: T | null): T {
  if (parsed === null) throw new Error('TEAM_MEALS_INVALID_RESPONSE');
  return parsed;
}

export const TEAM_REASONS: Record<string, string> = {
  INVITE_NOT_VALID: 'That code does not work. Ask your company for a new one.',
  ALREADY_IN_A_COMPANY: 'You are already in a company. Leave it before you join another.',
};

export const teamMealsApi = {
  /** null: the person is in no company. */
  async me(): Promise<TeamMembership | null> {
    try {
      return sure(parseTeamMembership((await apiClient.get<unknown>(`${BASE}/me`)).data));
    } catch (failure) {
      if (toAppApiError(failure).code === 'NOT_IN_A_COMPANY') return null;
      throw failure;
    }
  },
  async join(code: string, displayName: string): Promise<TeamMembership> {
    return sure(parseTeamMembership((await apiClient.post<unknown>(`${BASE}/join`, {code, displayName: displayName.trim()})).data));
  },
  async leave(): Promise<void> {
    await apiClient.delete(`${BASE}/me`);
  },
  async company(): Promise<TeamCompany> {
    return sure(parseTeamCompany((await apiClient.get<unknown>(`${BASE}/manager/company`)).data));
  },
  /** Newest first. */
  async invites(): Promise<TeamInvite[]> {
    const {data} = await apiClient.get<unknown>(`${BASE}/manager/invites`);
    return sure(Array.isArray(data) ? data.map(parseTeamInvite).filter((item): item is TeamInvite => item !== null) : null);
  },
  async createInvite(maxUses: number, expiresInDays: number): Promise<TeamInvite> {
    return sure(parseTeamInvite((await apiClient.post<unknown>(`${BASE}/manager/invites`, {maxUses, expiresInDays})).data));
  },
  async revokeInvite(inviteId: string): Promise<void> {
    await apiClient.delete(`${BASE}/manager/invites/${encodeURIComponent(inviteId)}`);
  },
  async members(cursor?: string): Promise<{items: TeamMember[]; nextCursor: string | null}> {
    const raw = record((await apiClient.get<unknown>(`${BASE}/manager/members`, {params: cursor ? {cursor} : {}})).data);
    if (!raw || !Array.isArray(raw.items)) throw new Error('TEAM_MEALS_INVALID_RESPONSE');
    const items = raw.items.flatMap((entry): TeamMember[] => {
      const member = record(entry);
      const personId = text(member?.personId);
      return member && personId ? [{personId, displayName: text(member.displayName) ?? 'Member', manager: member.role === 'MANAGER'}] : [];
    });
    return {items, nextCursor: text(raw.nextCursor)};
  },
  async removeMember(personId: string): Promise<void> {
    await apiClient.delete(`${BASE}/manager/members/${encodeURIComponent(personId)}`);
  },
  async statement(month: string): Promise<TeamStatement> {
    return sure(parseTeamStatement((await apiClient.get<unknown>(`${BASE}/manager/statement`, {params: {month}})).data));
  },
};

export const teamMoney = (paise: number) => formatPrice(paise / 100);

/** The code inside whatever was pasted, also a whole invite message. Codes tell capital and small letters apart. */
export const codeIn = (pasted: string): string | null => /(?:^|[^\w-])([\w-]{43})(?![\w-])/.exec(pasted)?.[1] ?? null;

function daysText(days: readonly number[]): string {
  switch (days.join('')) {
    case '0123456':
      return 'every day';
    case '01234':
      return 'on weekdays';
    case '56':
      return 'on weekends';
    default: {
      const names = days.map(day => DAY_NAMES[day]);
      return `on ${names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names.join('')}`;
    }
  }
}
/** "12:00 to 3:00 pm", "11:00 am to 3:00 pm" */
function windowText(start: string, end: string): string {
  const [from, until] = [clockText(start), clockText(end)];
  return `${from.slice(-2) === until.slice(-2) ? from.slice(0, -3) : from} to ${until}`;
}
/** "Acme Labs pays 50% of each meal, up to ₹150, on weekdays 12:00 to 3:00 pm." */
export function paysText(companyName: string, allowance: TeamAllowance): string {
  const part = allowance.sharePercent === 100 ? 'for each meal' : `${allowance.sharePercent}% of each meal`;
  return `${companyName} pays ${part}, up to ${teamMoney(allowance.maxPerMealPaise)}, ${daysText(allowance.mealDays)} ${windowText(allowance.windowStart, allowance.windowEnd)}.`;
}

/** The company pays for a meal ordered right now: inside its hours, with a meal and money left for this person. */
export const paysNow = (member: TeamMembership): boolean => member.payingNow && member.mealsLeftToday > 0 && member.monthLeftPaise !== 0;

export const inviteOpen = (invite: TeamInvite, now = Date.now()): boolean =>
  !invite.revoked && invite.uses < invite.maxUses && Date.parse(invite.expiresAt) > now;

export const monthName = (month: string): string => MONTHS[Number(month.slice(5)) - 1]!;
export function shiftMonth(month: string, by: number): string {
  const months = Number(month.slice(0, 4)) * 12 + Number(month.slice(5)) - 1 + by;
  return `${Math.floor(months / 12)}-${String((months % 12) + 1).padStart(2, '0')}`;
}
