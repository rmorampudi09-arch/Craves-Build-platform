import {DeviceEventEmitter, NativeModules, Vibration} from 'react-native';
import {getRuntimeConfig} from '../../../core/config/runtimeConfig';
import type {Offer, RiderFix, ShiftStart, TripAction, TripStep} from '../api/contract';
import {riderApi} from '../api/riderApi';
import {mockRider} from '../api/riderApi.mock';
import type {OfferAnswer, ReceivedOffer} from '../domain/offerTiming';
import {riderApiMode} from '../riderConfig';

export interface RiderOnlineStatus {
  state: 'OFFLINE' | 'ONLINE' | 'ERROR';
  lastFix?: RiderFix;
  message?: string;
  /** The upload reached the server (ONLINE, or ERROR only because offers can't ring): a good moment to send the queue. */
  connected?: boolean;
}

export interface TripChange {
  tripId: string;
  step: TripStep;
  version: number;
}

/** Keeps the rider online: uploads location, delivers offers and trip changes (Kotlin RiderOnlineService in live builds). */
export interface RiderOnlineService {
  /** Pass the shift from POST /shift/start; the native service keeps its credential, JS never stores it. */
  start(shift?: ShiftStart): Promise<void>;
  stop(): Promise<void>;
  testRing(): Promise<void>;
  /** An offer rings until answered (app 1.3.0): Accept, Decline or its screen closing stops it. */
  stopRinging(offerId: string): void;
  lastFix(): RiderFix | undefined;
  onOffer(cb: (received: ReceivedOffer) => void): () => void;
  /** Accept or Reject tapped on the order card that shows over another app (app 1.4.5, RiderAlert). */
  onOfferAnswer(cb: (answered: {offerId: string; answer: OfferAnswer}) => void): () => void;
  onTripChanged(cb: (change: TripChange) => void): () => void;
  onStatus(cb: (status: RiderOnlineStatus) => void): () => void;
  /** The FCM token for POST /devices; null when Firebase can't give one. */
  fcmToken(): Promise<string | null>;
  onFcmToken(cb: (token: string) => void): () => void;
  /** The offer whose notification opened the app, or one that rang while JS wasn't running. */
  pendingOffer(): Promise<ReceivedOffer | null>;
  /** "Reached <kitchen>?" (R-03): native asks once the phone has been within 50 m of the kitchen for 20 s on TO_KITCHEN. */
  onReached(cb: (prompt: ReachedPrompt) => void): () => void;
  /** The question still open when JS starts, or the heads-up tap that opened the app (yes: already answered on it). */
  pendingReached(): Promise<ReachedPrompt | null>;
  /** Not yet: native asks again once the phone moves and then stands still. */
  reachedNotYet(): void;
  /** The rider is at the kitchen (Yes, or their own tap): nothing more to ask this step. */
  reachedDone(): void;
  /** What the rider tapped on the trip notification (R-04), read once: a step's action, or SOS. */
  pendingTap(): Promise<NotificationTap | null>;
  /** A tapped step action waits here until the trip screen is up; it is taken once. */
  keepStepTap(step: TripAction): void;
  takeStepTap(): TripAction | null;
  /** Trip actions waiting to sync and the oldest one's Date.now(), for the native health report (blueprint A5). */
  setQueueStats(pending: number, oldestAt: number): void;
}

export interface NotificationTap {
  step?: TripAction;
  sos: boolean;
}

// A tapped step action between the navigator (which opens the trip) and the trip screen (which posts it).
let stepTap: TripAction | null = null;
const stepTaps = {
  keepStepTap: (step: TripAction) => {
    stepTap = step;
  },
  takeStepTap: () => {
    const step = stepTap;
    stepTap = null;
    return step;
  },
};

export interface ReachedPrompt {
  tripId: string;
  kitchenName: string;
  distanceM: number;
  yes?: boolean;
}

/** The order card's answer, from native in live and demo builds alike; an event of another shape is dropped. */
function onOfferAnswer(cb: (answered: {offerId: string; answer: OfferAnswer}) => void) {
  const subscription = DeviceEventEmitter.addListener('riderOfferAnswer', (event?: {offerId?: unknown; answer?: unknown}) => {
    if (typeof event?.offerId === 'string' && (event.answer === 'accept' || event.answer === 'decline')) {
      cb({offerId: event.offerId, answer: event.answer});
    }
  });
  return () => subscription.remove();
}

/** A demo build on a phone: native keeps the app running while online and rings its orders as a live build does. */
interface NativeRiderDemo {
  demoStart?(): Promise<void>;
  demoStop?(): Promise<void>;
  demoOffer?(offerJson: string): void;
  stopRinging?(offerId: string): void;
  testRing?(): Promise<void>;
}

const UPLOAD_EVERY_MS = 10_000;
const RING = [0, 500, 250, 500, 250, 500];

function listeners<T extends unknown[]>() {
  const set = new Set<(...args: T) => void>();
  return {
    add(cb: (...args: T) => void) {
      set.add(cb);
      return () => {
        set.delete(cb);
      };
    },
    emit: (...args: T) => set.forEach(cb => cb(...args)),
  };
}

/** Mock mode, Jest and the customer app: a JS loop that works only while the app is open, against the mock server. */
function createJsOnlineService(demo?: NativeRiderDemo) {
  const offers = listeners<[ReceivedOffer]>();
  const trips = listeners<[TripChange]>();
  const statuses = listeners<[RiderOnlineStatus]>();
  let timer: ReturnType<typeof setInterval> | null = null;
  let fix: RiderFix | undefined;
  let lastTrip = '';

  function halt() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  async function poll() {
    const at = mockRider.position();
    fix = {
      lat: at.lat + (Math.random() - 0.5) * 0.0006,
      lng: at.lng + (Math.random() - 0.5) * 0.0006,
      accuracyM: 12,
      at: new Date().toISOString(),
      mock: false,
    };
    try {
      const response = await riderApi.postLocations([fix]);
      if (response.stop) {
        halt();
        statuses.emit({state: 'OFFLINE', lastFix: fix, message: response.stopReason});
        return;
      }
      statuses.emit({state: 'ONLINE', lastFix: fix});
      response.offers.forEach(offer => {
        if (demo?.demoOffer) {
          demo.demoOffer(JSON.stringify(offer));
        } else {
          Vibration.vibrate(RING);
        }
        offers.emit({offer, receivedAtMs: Date.now()});
      });
      const trip = response.activeTrip;
      const signature = trip ? `${trip.tripId}:${trip.version}` : '';
      if (trip && signature !== lastTrip) {
        lastTrip = signature;
        trips.emit(trip);
      }
    } catch {
      statuses.emit({state: 'ERROR', lastFix: fix, message: 'No internet. Retrying.'});
    }
  }

  return {
    // The mock needs no shift credential; the native service keeps the real one.
    async start(_shift?: ShiftStart) {
      if (riderApiMode !== 'mock') {
        throw new Error('Going online needs the rider app (native CravesRiderOnline module).');
      }
      halt();
      // Without it (location not allowed yet) the demo still works while the app is open.
      await demo?.demoStart?.().catch(() => undefined);
      timer = setInterval(poll, UPLOAD_EVERY_MS);
      await poll();
    },
    async stop() {
      halt();
      await demo?.demoStop?.().catch(() => undefined);
      statuses.emit({state: 'OFFLINE', lastFix: fix});
    },
    async testRing() {
      if (demo?.testRing) {
        await demo.testRing();
      } else {
        Vibration.vibrate(RING);
      }
    },
    stopRinging: (offerId: string) => demo?.stopRinging?.(offerId),
    onOfferAnswer,
    lastFix: () => fix,
    onOffer: offers.add,
    onTripChanged: trips.add,
    onStatus: statuses.add,
    // The mock server ignores the token; a fixed one lets demo builds show the "phone not approved" check.
    fcmToken: async () => 'mock-fcm-token',
    onFcmToken: (_cb: (token: string) => void) => () => undefined,
    pendingOffer: async (): Promise<ReceivedOffer | null> => null,
    // The JS loop has no geofence: demo builds tap "I've reached the kitchen" themselves.
    onReached: (_cb: (prompt: ReachedPrompt) => void) => () => undefined,
    pendingReached: async (): Promise<ReachedPrompt | null> => null,
    reachedNotYet: () => undefined,
    reachedDone: () => undefined,
    pendingTap: async (): Promise<NotificationTap | null> => null,
    ...stepTaps,
    setQueueStats: (_pending: number, _oldestAt: number) => undefined,
    /** Dev panel: poll now instead of waiting up to 10 seconds. */
    pollNow: poll,
    isRunning: () => timer !== null,
  };
}

/** The Kotlin module's interface (android/app/src/rider, docs/riders/NATIVE.md). */
interface NativeRiderOnline {
  /** A null credential resumes the shift the service saved. */
  start(shiftCredential: string | null, expiresAtMs: number, apiBaseUrl: string): Promise<void>;
  stop(): Promise<void>;
  testRing(): Promise<void>;
  stopRinging?(offerId: string): void;
  lastFix(): Promise<RiderFix | null>;
  getFcmToken(): Promise<string>;
  getPendingOffer(): Promise<NativeOffer | null>;
  setQueueStats?(pending: number, oldestAtMs: number): void;
  getPendingReached?(): Promise<ReachedPrompt | null>;
  reachedNotYet?(): void;
  reachedDone?(): void;
  getPendingTap?(): Promise<NotificationTap | null>;
}

/** A riderOffer event: the Offer JSON exactly as FCM or /locations delivered it, and which came first. */
interface NativeOffer {
  offer: string;
  receivedAtMs: number;
  /** When it ends by the phone's clock (RiderOffers.deadlineMs, app 1.3.0). */
  deadlineMs?: number;
  /** Accept or Reject on the order card, when its tap opened the app (app 1.4.5). */
  answer?: string;
  channel: 'fcm' | 'locations';
}

function parseOffer(event: NativeOffer): ReceivedOffer | null {
  try {
    const offer = JSON.parse(event.offer) as Offer;
    // A tapped offer comes from launch-intent extras, which any app can set, and its id goes into the accept URL.
    return typeof offer.offerId === 'string' && /^[\w-]{1,64}$/.test(offer.offerId) && typeof offer.expiresInSec === 'number'
      ? {
          offer,
          receivedAtMs: event.receivedAtMs,
          deadlineMs: Number.isFinite(event.deadlineMs) ? event.deadlineMs : undefined,
          answer: event.answer === 'accept' || event.answer === 'decline' ? event.answer : undefined,
        }
      : null;
  } catch {
    return null;
  }
}

/** Live mode: the Kotlin foreground service uploads and rings; JS only listens. The credential never touches JS storage. */
function createNativeOnlineService(native: NativeRiderOnline) {
  let fix: RiderFix | undefined;
  // Date.now() when fix arrived: native's ageMs is the fix's age then, so lastFix() adds the time since.
  let fixArrivedAt = 0;
  const keep = (next: RiderFix | null | undefined) => {
    if (next) {
      fix = next;
      fixArrivedAt = Date.now();
    }
  };
  const on = <T>(event: string, cb: (payload: T) => void) => {
    const subscription = DeviceEventEmitter.addListener(event, cb);
    return () => subscription.remove();
  };
  on<RiderOnlineStatus>('riderStatus', status => keep(status.lastFix));
  native
    .lastFix()
    .then(saved => {
      if (!fix) {
        keep(saved);
      }
    })
    .catch(() => undefined);
  // Native counts an offer as delivered once JS runs, but with the activity gone (swiped away while online) nothing
  // listens: keep the newest such offer for pendingOffer(), as native does for one that came before JS started.
  let listening = 0;
  let unheard: ReceivedOffer | null = null;
  on<NativeOffer>('riderOffer', event => {
    if (listening === 0) {
      unheard = parseOffer(event) ?? unheard;
    }
  });

  return {
    start: (shift?: ShiftStart) =>
      native.start(shift?.shiftCredential ?? null, shift ? Date.parse(shift.expiresAt) : 0, getRuntimeConfig().apiBaseUrl),
    stop: () => native.stop(),
    testRing: () => native.testRing(),
    stopRinging: (offerId: string) => native.stopRinging?.(offerId),
    lastFix: () =>
      fix && fix.ageMs !== undefined ? {...fix, ageMs: fix.ageMs + Math.max(0, Date.now() - fixArrivedAt)} : fix,
    onOfferAnswer,
    onOffer(cb: (received: ReceivedOffer) => void) {
      listening += 1;
      const off = on<NativeOffer>('riderOffer', event => {
        const received = parseOffer(event);
        if (received) {
          cb(received);
        }
      });
      return () => {
        listening -= 1;
        off();
      };
    },
    onTripChanged: (cb: (change: TripChange) => void) => on('riderTripChanged', cb),
    onStatus: (cb: (status: RiderOnlineStatus) => void) => on('riderStatus', cb),
    fcmToken: () => native.getFcmToken().catch(() => null),
    onFcmToken: (cb: (token: string) => void) => on<{token: string}>('riderFcmToken', event => cb(event.token)),
    async pendingOffer() {
      const event = await native.getPendingOffer().catch(() => null);
      const tapped = event ? parseOffer(event) : null;
      const held = unheard;
      unheard = null;
      // The newer of the two; RiderRuntime drops it if it has expired.
      return tapped && held ? (held.receivedAtMs > tapped.receivedAtMs ? held : tapped) : tapped ?? held;
    },
    setQueueStats: (pending: number, oldestAt: number) => native.setQueueStats?.(pending, oldestAt),
    onReached: (cb: (prompt: ReachedPrompt) => void) => on('riderReached', cb),
    pendingReached: () => (native.getPendingReached ? native.getPendingReached().catch(() => null) : Promise.resolve(null)),
    reachedNotYet: () => native.reachedNotYet?.(),
    reachedDone: () => native.reachedDone?.(),
    pendingTap: () => (native.getPendingTap ? native.getPendingTap().catch(() => null) : Promise.resolve(null)),
    ...stepTaps,
    /** The dev panel exists only in mock builds, which use the JS loop. */
    pollNow: async () => undefined,
  };
}

// Present only in the rider flavor (android/app/src/rider); mock mode keeps the JS loop even there, with native's ring.
const riderNative = NativeModules.CravesRiderOnline as (NativeRiderOnline & NativeRiderDemo) | undefined;
const native = riderApiMode === 'live' ? riderNative : undefined;

export const riderOnlineService: RiderOnlineService & {pollNow(): Promise<void>} = native
  ? createNativeOnlineService(native)
  : createJsOnlineService(riderNative);
