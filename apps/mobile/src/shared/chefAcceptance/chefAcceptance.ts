export type ChefRejectionCode = 'CHEF_ACCEPTANCE_TIMEOUT' | 'CHEF_DECLINED';
export interface ChefAcceptance {
  requestedAt: string | null;
  expiresAt: string | null;
  lastChanceAt: string | null;
  rejectionCode: ChefRejectionCode | null;
  /** Server clock minus phone clock, taken when the response was parsed. 0 when the server sent no time. */
  clockOffsetMs: number;
}
export type AcceptancePhase = 'WINDOW' | 'LAST_CHANCE' | 'CHECKING';
export interface AcceptanceCountdown {
  phase: AcceptancePhase;
  remainingMs: number; // to the end of the current phase; 0 when CHECKING
  phaseTotalMs: number | null; // length of the current phase, null when the start is unknown
  windowMs: number | null; // requestedAt -> lastChanceAt (or expiresAt when there is no last chance)
  lastChanceMs: number; // lastChanceAt -> expiresAt, 0 when there is no last chance
}

const time = (v: unknown): string | null =>
  typeof v === 'string' && Number.isFinite(Date.parse(v)) ? v : null;

export function parseChefAcceptance(raw: unknown, receivedAtMs: number): ChefAcceptance | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const r = raw as Record<string, unknown>;
  let requestedAt = time(r.requestedAt);
  const expiresAt = time(r.expiresAt);
  if (requestedAt && expiresAt && Date.parse(requestedAt) >= Date.parse(expiresAt)) {
    requestedAt = null;
  }
  const rejectionCode: ChefRejectionCode | null =
    r.rejectionCode === 'CHEF_ACCEPTANCE_TIMEOUT' || r.rejectionCode === 'CHEF_DECLINED'
      ? r.rejectionCode
      : null;
  if (!expiresAt && !rejectionCode) {
    return null;
  }
  let lastChanceAt = time(r.lastChanceAt);
  if (lastChanceAt) {
    const t = Date.parse(lastChanceAt);
    const afterStart = !requestedAt || t > Date.parse(requestedAt);
    const beforeEnd = !!expiresAt && t < Date.parse(expiresAt);
    if (!afterStart || !beforeEnd) {
      lastChanceAt = null;
    }
  }
  const serverTime = time(r.serverTime);
  return {
    requestedAt,
    expiresAt,
    lastChanceAt,
    rejectionCode,
    clockOffsetMs: serverTime ? Date.parse(serverTime) - receivedAtMs : 0,
  };
}

export function acceptanceCountdown(
  acceptance: ChefAcceptance | null | undefined,
  nowMs: number,
): AcceptanceCountdown | null {
  if (!acceptance || !acceptance.expiresAt || acceptance.rejectionCode) {
    return null;
  }
  const now = nowMs + acceptance.clockOffsetMs;
  const expires = Date.parse(acceptance.expiresAt);
  const requested = acceptance.requestedAt ? Date.parse(acceptance.requestedAt) : null;
  const last = acceptance.lastChanceAt ? Date.parse(acceptance.lastChanceAt) : null;
  const windowEnd = last ?? expires;
  const windowMs = requested === null ? null : windowEnd - requested;
  const lastChanceMs = last === null ? 0 : expires - last;
  if (now >= expires) {
    return {phase: 'CHECKING', remainingMs: 0, phaseTotalMs: null, windowMs, lastChanceMs};
  }
  if (last !== null && now >= last) {
    return {phase: 'LAST_CHANCE', remainingMs: expires - now, phaseTotalMs: lastChanceMs, windowMs, lastChanceMs};
  }
  return {phase: 'WINDOW', remainingMs: windowEnd - now, phaseTotalMs: windowMs, windowMs, lastChanceMs};
}

export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const s = total % 60;
  return `${Math.floor(total / 60)}:${s < 10 ? '0' : ''}${s}`;
}

export const wholeMinutes = (ms: number): number => Math.max(1, Math.round(ms / 60000));
export const wholeSeconds = (ms: number): number => Math.round(ms / 1000);

export function durationWords(ms: number): string {
  const total = wholeSeconds(ms);
  if (total < 1) {
    return '0 seconds';
  }
  const m = Math.floor(total / 60);
  const s = total % 60;
  const part = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;
  return [m ? part(m, 'minute') : '', s ? part(s, 'second') : ''].filter(Boolean).join(' ');
}

export const isTimedOut = (acceptance: ChefAcceptance | null | undefined): boolean =>
  acceptance?.rejectionCode === 'CHEF_ACCEPTANCE_TIMEOUT';

/** How long past the deadline the app keeps polling fast for the server's answer. */
export const ACCEPTANCE_POLL_GRACE_MS = 60_000;

export const withinPollGrace = (acceptance: ChefAcceptance | null | undefined, nowMs: number): boolean =>
  !!acceptance?.expiresAt &&
  nowMs + acceptance.clockOffsetMs <= Date.parse(acceptance.expiresAt) + ACCEPTANCE_POLL_GRACE_MS;
