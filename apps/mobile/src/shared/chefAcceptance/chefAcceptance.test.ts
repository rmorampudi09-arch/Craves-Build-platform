import {
  acceptanceCountdown,
  ChefAcceptance,
  durationWords,
  formatCountdown,
  isTimedOut,
  parseChefAcceptance,
  ACCEPTANCE_POLL_GRACE_MS,
  withinPollGrace,
  wholeMinutes,
  wholeSeconds,
} from './chefAcceptance';

const T0 = Date.parse('2026-12-01T10:00:00Z');
const raw = {
  requestedAt: '2026-12-01T10:00:00Z',
  expiresAt: '2026-12-01T10:05:30Z',
  lastChanceAt: '2026-12-01T10:05:00Z',
  serverTime: '2026-12-01T10:00:28.123Z',
};
// Countdown `s` seconds after requestedAt on the server clock (phone clock set to match).
const at = (s: number, a: ChefAcceptance = parseChefAcceptance(raw, T0 + 28123)!) =>
  acceptanceCountdown(a, T0 + s * 1000 - a.clockOffsetMs);

describe('chef acceptance model', () => {
  it('readsAllFourTimes', () => {
    const a = parseChefAcceptance(raw, T0 + 20000)!;
    expect(a.requestedAt).toBe(raw.requestedAt);
    expect(a.expiresAt).toBe(raw.expiresAt);
    expect(a.lastChanceAt).toBe(raw.lastChanceAt);
    expect(a.clockOffsetMs).toBe(8123);
  });
  it('junkIsReadAsAbsent', () => {
    for (const j of ['x', null, 5, [], {expiresAt: 'nope'}]) {
      expect(parseChefAcceptance(j, 0)).toBeNull();
    }
  });
  it('unknownRejectionCodeIsDropped', () => {
    expect(parseChefAcceptance({...raw, rejectionCode: 'WAT'}, 0)!.rejectionCode).toBeNull();
    expect(parseChefAcceptance({rejectionCode: 'CHEF_DECLINED'}, 0)!.rejectionCode).toBe('CHEF_DECLINED');
  });
  it('lastChanceOutsideTheWindowIsDropped', () => {
    expect(parseChefAcceptance({...raw, lastChanceAt: '2026-12-01T09:59:00Z'}, 0)!.lastChanceAt).toBeNull();
    expect(parseChefAcceptance({...raw, lastChanceAt: raw.expiresAt}, 0)!.lastChanceAt).toBeNull();
  });
  it('windowPhaseCountsToTheLastChance', () => {
    expect(at(28)).toEqual({
      phase: 'WINDOW',
      remainingMs: 272000,
      phaseTotalMs: 300000,
      windowMs: 300000,
      lastChanceMs: 30000,
    });
  });
  it('lastChancePhaseCountsToTheDeadline', () => {
    const c = at(306)!;
    expect(c.phase).toBe('LAST_CHANCE');
    expect(c.remainingMs).toBe(24000);
    expect(c.phaseTotalMs).toBe(30000);
  });
  it('pastTheDeadlineIsChecking', () => {
    expect(at(331)).toMatchObject({phase: 'CHECKING', remainingMs: 0});
  });
  it('withoutALastChanceTheWindowRunsToTheDeadline', () => {
    const a = parseChefAcceptance({requestedAt: raw.requestedAt, expiresAt: raw.expiresAt}, 0)!;
    expect(at(30, a)).toEqual({
      phase: 'WINDOW',
      remainingMs: 300000,
      phaseTotalMs: 330000,
      windowMs: 330000,
      lastChanceMs: 0,
    });
  });
  it('remainingUsesTheServerClock', () => {
    const good = parseChefAcceptance(raw, T0 + 28123)!;
    const fast = parseChefAcceptance(raw, T0 + 28123 + 180000)!;
    expect(fast.clockOffsetMs).toBe(-180000);
    expect(acceptanceCountdown(fast, T0 + 28123 + 180000)!.remainingMs).toBe(
      acceptanceCountdown(good, T0 + 28123)!.remainingMs,
    );
  });
  it('aRejectedOrderHasNoCountdown', () => {
    const a = parseChefAcceptance({...raw, rejectionCode: 'CHEF_ACCEPTANCE_TIMEOUT'}, 0);
    expect(acceptanceCountdown(a, T0)).toBeNull();
    expect(isTimedOut(a)).toBe(true);
    expect(acceptanceCountdown(null, T0)).toBeNull();
  });
  it('formatsCountdownsAndDurations', () => {
    expect(formatCountdown(272000)).toBe('4:32');
    expect(formatCountdown(271001)).toBe('4:32');
    expect(formatCountdown(24000)).toBe('0:24');
    expect(formatCountdown(0)).toBe('0:00');
    expect(wholeMinutes(300000)).toBe(5);
    expect(wholeMinutes(1000)).toBe(1);
    expect(wholeSeconds(30000)).toBe(30);
    expect(durationWords(330000)).toBe('5 minutes 30 seconds');
    expect(durationWords(300000)).toBe('5 minutes');
    expect(durationWords(60000)).toBe('1 minute');
    expect(durationWords(45000)).toBe('45 seconds');
    expect(durationWords(1000)).toBe('1 second');
    expect(durationWords(200)).toBe('0 seconds');
  });

  it('aStartTimeAtOrAfterTheDeadlineIsDropped', () => {
    expect(parseChefAcceptance({...raw, requestedAt: raw.expiresAt}, 0)!.requestedAt).toBeNull();
    expect(parseChefAcceptance({...raw, requestedAt: '2026-12-01T10:09:00Z'}, 0)!.requestedAt).toBeNull();
    expect(parseChefAcceptance(raw, 0)!.requestedAt).toBe(raw.requestedAt);
  });

  it('withinPollGraceStopsOneGraceAfterTheDeadline', () => {
    const a = parseChefAcceptance({...raw, serverTime: undefined}, 0)!;
    const end = Date.parse(raw.expiresAt);
    expect(withinPollGrace(a, end + ACCEPTANCE_POLL_GRACE_MS)).toBe(true);
    expect(withinPollGrace(a, end + ACCEPTANCE_POLL_GRACE_MS + 1)).toBe(false);
    expect(withinPollGrace(null, end)).toBe(false);
    const skewed = parseChefAcceptance(raw, T0)!; // server 28 s ahead of the phone
    expect(withinPollGrace(skewed, end + ACCEPTANCE_POLL_GRACE_MS - 28123 + 1)).toBe(false);
  });
});
