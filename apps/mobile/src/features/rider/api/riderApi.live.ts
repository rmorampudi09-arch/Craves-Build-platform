import { apiClient, refreshAccessToken } from '../../../core/http/apiClient';
import { AppApiError } from '../../../core/http/apiError';
import { publicApiClient } from '../../../core/http/transport';
import { compareVersions } from '../domain/format';
import { RIDER_APP_LATEST_URL } from '../riderConfig';
import type { QueuedTap, RiderApi } from './riderApi';
import type { DeliverBody, RiderMe, StepTap } from './contract';

const BASE = '/api/v1/rider';
const keyed = (key: string) => ({ headers: { 'Idempotency-Key': key } });
// Photos on 2G/3G need longer than the default 12 s timeout.
const multipart = {
  headers: { 'Content-Type': 'multipart/form-data' },
  timeout: 90_000,
};

function imagePart(uri: string, name: string, type = 'image/jpeg'): Blob {
  return { uri, name, type } as unknown as Blob;
}

// shortcut: a fetch of the local file tells us whether the camera photo still exists; replace with a file-system check if one is added.
async function fileExists(uri: string): Promise<boolean> {
  try {
    await fetch(uri);
    return true;
  } catch {
    return false;
  }
}

/**
 * The server answers 423 once no tries are left; a 422 with attemptsLeft 0 means the same, so the rider never sees "0 tries
 * left". Also for the native trip outbox's answers (tripQueue).
 */
export function lockedAtZero(error: AppApiError): AppApiError {
  return error.code === 'OTP_INVALID' && error.attemptsLeft === 0
    ? new AppApiError('OTP_LOCKED', error.message, 423, error.correlationId)
    : error;
}

function lockAtZero(error: unknown): never {
  throw error instanceof AppApiError ? lockedAtZero(error) : error;
}

/**
 * The tap as sent (blueprint A4): how long ago it was, and its fix aged to now. Both ages come from the phone's own
 * clocks read close together, so a wrong wall clock doesn't matter. A fix without ageMs (the mock loop's) is aged from
 * its own stamp.
 */
export function stepTap(tap: QueuedTap | undefined, now = Date.now()): StepTap {
  if (!tap) {
    return {};
  }
  const sinceTap = Math.max(0, Math.round(now - tap.occurredAt));
  const atTap = tap.fix
    ? tap.fix.ageMs ?? tap.occurredAt - Date.parse(tap.fix.at)
    : NaN;
  return tap.fix && Number.isFinite(atTap)
    ? {
        ageMs: sinceTap,
        fix: { ...tap.fix, ageMs: Math.max(0, Math.round(atTap)) + sinceTap },
      }
    : { ageMs: sinceTap };
}

async function get<T>(path: string): Promise<T> {
  return (await apiClient.get<T>(`${BASE}${path}`)).data;
}

const NEWEST_KEPT_MS = 10 * 60_000;
let newest: { at: number; version: string } | undefined;

/**
 * The newest published app version, which ship-rider-app writes beside the APK (craves.in/rider/version). Every release
 * raises the bar: an older app is asked to update before its next shift, never during one (gate.ts). Unreachable
 * within 5 s or not a version: undefined, and the server's minAppVersion stands. No sign-in is sent.
 */
// shortcut: remembered for 10 minutes, so an open app sees a release within 10 minutes plus its next /me; push the version if that is too slow.
async function newestPublishedVersion(): Promise<string | undefined> {
  if (newest && Date.now() - newest.at < NEWEST_KEPT_MS) {
    return newest.version;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5_000);
  try {
    const { data } = await publicApiClient.get<{ versionName?: unknown }>(
      RIDER_APP_LATEST_URL,
      { signal: controller.signal },
    );
    const version = data?.versionName;
    if (typeof version === 'string' && /^\d+(\.\d+){0,3}$/.test(version)) {
      newest = { at: Date.now(), version };
      return version;
    }
  } catch {
    // Offline, slow or moved: the server's minimum still applies.
  } finally {
    clearTimeout(timer);
  }
  return undefined;
}

// A token issued before the rider was activated lacks the RIDER role, so the server answers 403 (Spring's, without a
// code, or FORBIDDEN) until it expires, up to 15 minutes. One refresh picks the role up; calls refused in the same minute
// share it. Repeating the call is safe: a 403 is decided before the server does anything.
let roleRefresh: { at: number; token: Promise<string | null> } | undefined;

async function withRole<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (
      !(error instanceof AppApiError) ||
      (error.code !== 'HTTP_403' && error.code !== 'FORBIDDEN')
    ) {
      throw error;
    }
    if (!roleRefresh || Date.now() - roleRefresh.at > 60_000) {
      roleRefresh = { at: Date.now(), token: refreshAccessToken() };
    }
    const shared = roleRefresh;
    if (!(await shared.token)) {
      // Offline or signed out: no new token, so the next refused call tries to refresh again.
      if (roleRefresh === shared) {
        roleRefresh = undefined;
      }
      throw error;
    }
    return call();
  }
}

const calls: RiderApi = {
  async getMe() {
    const [me, version] = await Promise.all([get<RiderMe>('/me'), newestPublishedVersion()]);
    return version && compareVersions(version, me.minAppVersion) > 0 ? { ...me, minAppVersion: version } : me;
  },
  getProfile: () => get('/profile'),
  async signUp(input) {
    return (await apiClient.post(`${BASE}/apply`, input)).data;
  },
  async submitPayoutAccount(input) {
    await apiClient.post(`${BASE}/payout-account`, input);
  },
  getTerms: () => get('/terms'),
  getMyData: () => get('/my-data'),
  async acceptTerms(version) {
    await apiClient.post(`${BASE}/terms/accept`, { version });
  },
  async acceptPrivacyNotice(version, language) {
    await apiClient.post(`${BASE}/privacy-notice/accept`, {
      version,
      language,
    });
  },
  getHome: () => get('/home'),
  async startShift(selfieUri, installationId) {
    const form = new FormData();
    form.append('selfie', imagePart(selfieUri, 'selfie.jpg'));
    // Without an id the server can't match the bound phone and answers 409 DEVICE_NOT_BOUND.
    const headers = installationId
      ? { ...multipart.headers, 'X-Craves-Installation-Id': installationId }
      : multipart.headers;
    return (
      await apiClient.post(`${BASE}/shift/start`, form, {
        ...multipart,
        headers,
      })
    ).data;
  },
  async endShift() {
    await apiClient.post(`${BASE}/shift/end`);
  },
  async pauseShift(minutes) {
    return (await apiClient.post(`${BASE}/shift/pause`, { minutes })).data;
  },
  async resumeShift() {
    await apiClient.post(`${BASE}/shift/resume`);
  },
  async setPreferences(preferences) {
    return (await apiClient.put(`${BASE}/preferences`, preferences)).data;
  },
  async saveHomeSpot(lat, lng) {
    return (await apiClient.put(`${BASE}/home-spot`, { lat, lng })).data;
  },
  async forgetHomeSpot() {
    await apiClient.delete(`${BASE}/home-spot`);
  },
  async headHome() {
    return (await apiClient.post(`${BASE}/shift/heading-home`)).data;
  },
  async stopHeadingHome() {
    await apiClient.delete(`${BASE}/shift/heading-home`);
  },
  async registerDevice(device) {
    await apiClient.post(`${BASE}/devices`, device);
  },
  async uploadDocument(type, photoUri) {
    const form = new FormData();
    form.append('type', type);
    // A photo from the gallery that was a PNG stays PNG (DocumentPhoto); the server checks the bytes match the type.
    const png = /\.png$/i.test(photoUri);
    form.append('photo', png ? imagePart(photoUri, 'document.png', 'image/png') : imagePart(photoUri, 'document.jpg'));
    await apiClient.post(`${BASE}/documents`, form, multipart);
  },
  async readDocument(photoUri) {
    const form = new FormData();
    form.append('kind', 'RIDER_DOCUMENT');
    const png = /\.png$/i.test(photoUri);
    form.append('photo', png ? imagePart(photoUri, 'document.png', 'image/png') : imagePart(photoUri, 'document.jpg'));
    const fields: unknown = (await apiClient.post('/api/v1/ocr/read', form, multipart)).data?.fields;
    // Only short text values are kept: the screen shows them in form fields.
    return Object.fromEntries(
      Object.entries(fields && typeof fields === 'object' ? fields : {}).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].length <= 200,
      ),
    );
  },
  // Live builds upload fixes from the native service, which holds the shift credential; JS calls this only in mock mode.
  async postLocations(fixes) {
    return (await apiClient.post(`${BASE}/locations`, { fixes })).data;
  },
  async acceptOffer(offerId, key) {
    return (
      await apiClient.post(
        `${BASE}/offers/${offerId}/accept`,
        undefined,
        keyed(key),
      )
    ).data;
  },
  async declineOffer(offerId, key) {
    await apiClient.post(
      `${BASE}/offers/${offerId}/decline`,
      undefined,
      keyed(key),
    );
  },
  async getActiveTrip() {
    const response = await apiClient.get(`${BASE}/trips/active`);
    return response.status === 204 ? null : response.data;
  },
  async tripAction(tripId, action, body, key, tap) {
    const url = `${BASE}/trips/${tripId}/${action}`;
    const sent = stepTap(tap);
    const deliver = body as DeliverBody | undefined;
    if (action === 'delivered' && deliver?.method === 'PHOTO') {
      // Never a delivery without its photo: a refusal the queue keeps on screen asks the rider for another (P1-07).
      if (!deliver.photoUri || !(await fileExists(deliver.photoUri))) {
        throw new AppApiError(
          'PHOTO_MISSING',
          'The delivery photo is gone from this phone. Take the photo again.',
          422,
        );
      }
      const form = new FormData();
      form.append('photo', imagePart(deliver.photoUri, 'delivery.jpg'));
      form.append('method', 'PHOTO');
      form.append('callsMade', String(deliver.callsMade));
      const fix = sent.fix ?? deliver.fix;
      if (fix) {
        form.append('fix', JSON.stringify(fix));
      }
      if (sent.ageMs !== undefined) {
        form.append('ageMs', String(sent.ageMs));
      }
      return (
        await apiClient.post(url, form, {
          ...multipart,
          headers: { ...multipart.headers, 'Idempotency-Key': key },
        })
      ).data;
    }
    const json = tap ? { ...(body as object | undefined), ...sent } : body;
    return (await apiClient.post(url, json, keyed(key)).catch(lockAtZero)).data;
  },
  getEarnings: (range, cursor) =>
    get(
      `/earnings?range=${range}${
        cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''
      }`,
    ),
  getTripEarning: tripId => get(`/earnings/trips/${tripId}`),
  getPayouts: () => get('/payouts'),
  async requestWithdrawal(amountPaise, key) {
    await apiClient.post(`${BASE}/withdrawals`, { amountPaise }, keyed(key));
  },
  async reportIssue(issue) {
    await apiClient.post(`${BASE}/support/issues`, issue);
  },
  async sendSos(input) {
    await apiClient.post(`${BASE}/sos`, input);
  },
};

export const liveRiderApi = Object.fromEntries(
  Object.entries(calls).map(([name, call]) => [
    name,
    (...args: unknown[]) =>
      withRole(() => (call as (...a: unknown[]) => Promise<unknown>)(...args)),
  ]),
) as unknown as RiderApi;
