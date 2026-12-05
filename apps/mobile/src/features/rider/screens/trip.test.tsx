import React from 'react';
import {Alert, BackHandler, Linking, Text, TextInput} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {AppApiError} from '../../../core/http/apiError';
import type {HomeSummary, RiderMe, Trip} from '../api/contract';
import {riderApi} from '../api/riderApi';
import {CountdownBar} from '../components/CountdownBar';
import {formatClock} from '../domain/format';
import {RiderShellContext} from '../navigation';
import {riderKeys} from '../state/riderQueries';
import {tripQueue} from '../state/tripQueue';
import {RiderRuntime} from '../components/RiderRuntime';
import {TripScreen} from './TripScreen';
import {TripEnd} from './trip/TripEnd';

const mockNavigation = {navigate: jest.fn(), goBack: jest.fn(), replace: jest.fn(), popTo: jest.fn()};
// False while SOS or an offer is open over the trip.
const mockFocus = {focused: true};
// Offline, the queue keeps what the screen sends; the screen shows the step those entries lead to (P1-06).
const mockPending = {offline: false, entries: [] as MockEntry[], listeners: new Set<() => void>()};
type MockEntry = {action: string; tripId: string; deferred?: boolean; body?: unknown};
function mockSetEntries(entries: MockEntry[]) {
  mockPending.entries = entries;
  mockPending.listeners.forEach(listener => listener());
}

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => mockNavigation,
  useIsFocused: () => mockFocus.focused,
}));
jest.mock('../api/riderApi', () => {
  const never = () => new Promise(() => undefined);
  return {
    idempotencyKey: jest.requireActual('../api/riderApi').idempotencyKey,
    riderApi: new Proxy({}, {get: (target: Record<string, jest.Mock>, key: string) => (target[key] ??= jest.fn(never))}),
  };
});
type RejectListener = (entry: unknown, info: unknown) => void;
const mockRejected = new Set<RejectListener>();
const mockRefusals: {list: {tripId: string; code: string; message: string}[]} = {list: []};
jest.mock('../state/tripQueue', () => {
  const {useSyncExternalStore} = require('react');
  const subscribe = (listener: () => void) => {
    mockPending.listeners.add(listener);
    return () => mockPending.listeners.delete(listener);
  };
  return {
    tripQueue: {
      // Offline, the entry stays once its first try is over (deferred): the screen shows where it leads.
      enqueue: jest.fn(async (entry: MockEntry) => {
        if (mockPending.offline) {
          mockSetEntries([...mockPending.entries, {...entry, deferred: true}]);
        }
        return {kind: 'queued'};
      }),
      onRejected: jest.fn((listener: RejectListener) => {
        mockRejected.add(listener);
        return () => mockRejected.delete(listener);
      }),
      onSent: () => () => undefined,
      flush: jest.fn(async () => new Map()),
      dismissRefusal: jest.fn(async () => undefined),
      setNativeOutbox: jest.fn(async () => undefined),
    },
    useRefusals: (_riderId: string, tripId?: string) => mockRefusals.list.filter(r => tripId === undefined || r.tripId === tripId),
    usePendingEntries: () => useSyncExternalStore(subscribe, () => mockPending.entries),
    usePendingActions: () => useSyncExternalStore(subscribe, () => mockPending.entries.length),
  };
});
jest.mock('../native/riderOnlineService', () => ({
  riderOnlineService: {
    lastFix: () => mockFix.value,
    onOffer: () => () => undefined,
    onTripChanged: (cb: (change: unknown) => void) => {
      mockTripChanged.listener = cb;
      return () => undefined;
    },
    onStatus: () => () => undefined,
    fcmToken: async () => null,
    onFcmToken: () => () => undefined,
    pendingOffer: async () => null,
    onReached: (cb: (prompt: unknown) => void) => {
      mockReached.listener = cb;
      return () => undefined;
    },
    pendingReached: async () => mockReached.pending,
    reachedNotYet: jest.fn(),
    reachedDone: jest.fn(),
    takeStepTap: () => {
      const step = mockTap.step;
      mockTap.step = null;
      return step;
    },
  },
}));
const mockTap: {step: string | null} = {step: null};
const mockReached: {listener: ((prompt: unknown) => void) | null; pending: unknown} = {listener: null, pending: null};
const mockTripChanged: {listener: ((change: unknown) => void) | null} = {listener: null};
const mockFix: {value: {lat: number; lng: number; accuracyM: number; at: string} | null} = {value: null};

const me: RiderMe = {
  riderId: 'r1',
  name: 'Ravi Kumar',
  phoneMasked: '+91 ••••• •4321',
  status: 'ACTIVE',
  termsVersion: 'v1',
  acceptedTermsVersion: 'v1',
  language: 'en',
  minAppVersion: '1.0.0',
  supportPhone: '+911111111111',
  features: {payoutsEnabled: true, withdrawEnabled: false},
};
const home: HomeSummary = {online: true, todayEarningsPaise: 41400, todayTrips: 6};
const trip: Trip = {
  tripId: 't1',
  version: 1,
  step: 'TO_KITCHEN',
  orderCode: 'CR-4107',
  itemsCount: 2,
  payPaise: 6700,
  kitchen: {
    kitchenName: "Lakshmi's Kitchen",
    area: 'Madhapur',
    address: 'Plot 41, Ayyappa Society',
    landmark: 'near Image Gardens',
    lat: 17.4483,
    lng: 78.3915,
    chefPhone: '+912222222222',
  },
  customer: {
    firstName: 'Anil',
    area: 'Kondapur',
    address: 'Flat 302, Sai Residency, Kothaguda',
    landmark: 'opposite Botanical Garden gate',
    lat: 17.4615,
    lng: 78.3657,
    phone: '+913333333333',
  },
  waitFreeSeconds: 480,
  unreachableWaitSeconds: 480,
  waitPayPerMinutePaise: 150,
  sealed: true,
};

const props = {route: {key: 'Trip', name: 'Trip' as const, params: undefined}, navigation: mockNavigation as never};
let tree: renderer.ReactTestRenderer;
let client: QueryClient;

async function render(seedTrip: Trip | null | undefined, seedHome: HomeSummary | undefined = home) {
  client = new QueryClient({defaultOptions: {queries: {retry: false, staleTime: Infinity}}});
  if (seedTrip !== undefined) {
    client.setQueryData(riderKeys.activeTrip, seedTrip);
  }
  client.setQueryData(riderKeys.me, me);
  if (seedHome) {
    client.setQueryData(riderKeys.home, seedHome);
  }
  await act(async () => {
    tree = renderer.create(
      <QueryClientProvider client={client}>
        <RiderShellContext.Provider value={{riderId: 'r1', signOut: async () => undefined}}>
          <TripScreen {...props} />
        </RiderShellContext.Provider>
      </QueryClientProvider>,
    );
  });
  if (seedTrip === undefined) {
    await settle();
  }
}

// Lets a query fetch resolve or reject (real timers only).
const settle = () => act(async () => new Promise<void>(resolve => setTimeout(resolve, 0)));

const allText = () =>
  tree.root
    .findAllByType(Text)
    .map(node => [node.props.children].flat().join(''))
    .join(' | ');
const has = (testID: string) => tree.root.findAll(node => node.props.testID === testID).length > 0;
// A button answers onPress; a slide step (SlideToConfirm) answers onConfirm, which skips the gesture as onPress skips the tap.
const byId = (testID: string) =>
  tree.root.findAll(node => node.props.testID === testID && (typeof node.props.onConfirm === 'function' || typeof node.props.onPress === 'function'))[0];
const press = (testID: string) => act(async () => (byId(testID).props.onConfirm ?? byId(testID).props.onPress)());

beforeEach(() => {
  jest.clearAllMocks();
  mockFocus.focused = true;
  mockPending.offline = false;
  mockPending.entries = [];
  mockRefusals.list = [];
  mockFix.value = null;
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
});

afterEach(() => {
  act(() => tree?.unmount());
  jest.useRealTimers();
});

describe('Trip: loading, error and ended', () => {
  it('shows a skeleton while the trip loads', async () => {
    await render(undefined);
    expect(has('rider-trip-loading')).toBe(true);
  });

  it('says it could not load the trip and retries', async () => {
    (riderApi.getActiveTrip as jest.Mock).mockRejectedValueOnce(new AppApiError('BOOM', 'Server error', 500));
    await render(undefined);
    expect(allText()).toContain("Craves isn't answering | The problem is on our side. Try again in a minute. | Try again");
    (riderApi.getActiveTrip as jest.Mock).mockResolvedValueOnce(trip);
    await press('rider-retry');
    await settle();
    expect(has('rider-to-kitchen')).toBe(true);
  });

  it('says the rider is offline when the network is down', async () => {
    (riderApi.getActiveTrip as jest.Mock).mockRejectedValueOnce(new AppApiError('NETWORK', 'offline', undefined, undefined, true));
    await render(undefined);
    expect(allText()).toContain("No internet | Check mobile data or Wi-Fi. This loads when you're back online.");
  });

  it('says the trip has ended when there is none', async () => {
    await render(null);
    expect(allText()).toContain('This trip has ended.');
  });

  // Ops cancelled, released or handed over the trip: /trips/active answers 204 while the screen is open.
  it('goes back to waiting when the server no longer lists the trip in progress, asked once more', async () => {
    await render(trip);
    expect(has('rider-to-kitchen')).toBe(true);
    (riderApi.getActiveTrip as jest.Mock).mockResolvedValueOnce(null);
    await act(async () => {
      client.setQueryData(riderKeys.activeTrip, null);
    });
    await settle();
    expect(riderApi.getActiveTrip).toHaveBeenCalled();
    expect(mockNavigation.popTo).toHaveBeenCalledWith('Tabs');
  });

  // An answer from a fetch that started before Accept cached the trip.
  it('stays when asking again still finds the trip', async () => {
    await render(trip);
    (riderApi.getActiveTrip as jest.Mock).mockResolvedValueOnce(trip);
    await act(async () => {
      client.setQueryData(riderKeys.activeTrip, null);
    });
    await settle();
    expect(riderApi.getActiveTrip).toHaveBeenCalledTimes(1);
    expect(mockNavigation.popTo).not.toHaveBeenCalled();
    expect(has('rider-to-kitchen')).toBe(true);
  });

  it('stays while SOS or an offer is open over it', async () => {
    mockFocus.focused = false;
    await render(trip);
    await act(async () => {
      client.setQueryData(riderKeys.activeTrip, null);
    });
    await settle();
    expect(riderApi.getActiveTrip).not.toHaveBeenCalled();
    expect(mockNavigation.popTo).not.toHaveBeenCalled();
  });

  it('stays while a step is on its way to the server', async () => {
    let answer: (outcome: {kind: string}) => void = () => undefined;
    (tripQueue.enqueue as jest.Mock).mockImplementationOnce(() => new Promise(resolve => (answer = resolve)));
    await render(trip);
    await act(async () => {
      byId('rider-reached-kitchen').props.onConfirm();
      client.setQueryData(riderKeys.activeTrip, null);
    });
    await settle();
    expect(riderApi.getActiveTrip).not.toHaveBeenCalled();
    expect(mockNavigation.popTo).not.toHaveBeenCalled();
    (riderApi.getActiveTrip as jest.Mock).mockResolvedValueOnce(null);
    await act(async () => answer({kind: 'rejected'}));
    await settle();
    expect(mockNavigation.popTo).toHaveBeenCalledWith('Tabs');
  });

  it('stays while a step of that trip still waits to send', async () => {
    await render(trip);
    await act(async () => mockSetEntries([{action: 'arrived-pickup', tripId: trip.tripId, deferred: true}]));
    await act(async () => {
      client.setQueryData(riderKeys.activeTrip, null);
    });
    await settle();
    expect(mockNavigation.popTo).not.toHaveBeenCalled();
  });
});

describe('Trip: to the kitchen (step 1)', () => {
  it('shows the kitchen, the order and the locked pay', async () => {
    await render(trip);
    const text = allText();
    // As drawn: the order over its locked pay, the route strip, the question, the address, the facts, then the buttons.
    expect(text).toContain('Order #CR-4107 | ₹67 locked');
    expect(text).toContain("Hand over | Pick up from Lakshmi's Kitchen | Plot 41, Ayyappa Society | Madhapur | Landmark: near Image Gardens");
    // No fix and no offer distance: no distance line. Nothing about when the food is ready, and no filler line.
    expect(text).toContain('Landmark: near Image Gardens | Navigate | Call chef');
    expect(text).not.toMatch(/Food ready|The chef hasn't said|The app will ask/);
    expect(byId('rider-navigate').props.accessibilityHint).toBe('Navigate opens Google Maps in two-wheeler mode. Come back here with the notification.');
    expect(text).toContain("I've reached the kitchen | Slide, or tap twice, to confirm");
    // The route strip says the step; no status chip repeats it.
    expect(text).not.toContain('Trip · step');
    expect(tree.root.findByProps({testID: 'rider-step-bar'}).props.accessibilityLabel).toBe('Trip step 1 of 4');
  });

  it('says when the kitchen gave no landmark, and to call the chef', async () => {
    await render({...trip, kitchen: {...trip.kitchen, landmark: undefined}});
    expect(allText()).toContain("Madhapur | No landmark given. Call the chef if you can't find it.");
  });

  it("shows the offer's distance when the server sends it, and never a food-ready time", async () => {
    await render({...trip, pickupDistanceM: 600, chefReadyAt: new Date(2026, 10, 3, 20, 12).toISOString()});
    expect(allText()).toContain('Landmark: near Image Gardens | 0.6 km, about 2 min | Navigate');
    expect(allText()).not.toContain('Food ready');
  });

  it('calls the chef and opens Google Maps in two-wheeler mode', async () => {
    await render(trip);
    await press('rider-call-chef');
    expect(Linking.openURL).toHaveBeenCalledWith('tel:+912222222222');
    await press('rider-navigate');
    expect(Linking.openURL).toHaveBeenCalledWith('google.navigation:q=17.4483,78.3915&mode=l');
  });

  it('drops "in a sealed bag" until the chef seals it', async () => {
    await render({...trip, sealed: false});
    expect(allText()).not.toContain('sealed bag');
  });

  it('opens on the step the queued steps lead to, after a restart while offline (blueprint A3)', async () => {
    // What the queue loads at start counts as deferred: it outlived its tap.
    mockSetEntries([
      {action: 'arrived-pickup', tripId: 't1', deferred: true},
      {action: 'picked-up', tripId: 't1', deferred: true},
    ]);
    await render(trip);
    expect(has('rider-reached-customer')).toBe(true);
    expect(allText()).toContain('Saved · will sync');
  });

  it("keeps this trip's refused step on screen with the server's reason until dismissed (P1-08)", async () => {
    mockRefusals.list = [
      {tripId: 't1', code: 'STEP_CONFLICT', message: 'Ops moved this trip on. Check the step below.'},
      {tripId: 't9', code: 'TRIP_NOT_ACTIVE', message: 'Another trip ended.'},
    ];
    await render(trip);
    expect(allText()).toContain("A trip step didn't go through | Ops moved this trip on. Check the step below.");
    expect(allText()).not.toContain('Another trip ended.');
    await press('rider-refusal-call');
    expect(Linking.openURL).toHaveBeenCalledWith('tel:+911111111111');
    await press('rider-refusal-dismiss');
    expect(tripQueue.dismissRefusal).toHaveBeenCalledWith('t1');
  });

  it('moves to the kitchen step at once and says it will sync when offline', async () => {
    await render(trip);
    mockPending.offline = true;
    await press('rider-reached-kitchen');
    expect(tripQueue.enqueue).toHaveBeenCalledWith(expect.objectContaining({action: 'arrived-pickup', tripId: 't1'}));
    expect(has('rider-pickup-check')).toBe(true);
    expect(allText()).toContain("Match this code with the chef's screen");
    expect(allText()).toContain('Saved · will sync');
  });
});

describe('Trip: "Reached the kitchen?" (R-03)', () => {
  const {riderOnlineService} = jest.requireMock('../native/riderOnlineService');
  const prompt = {tripId: 't1', kitchenName: "Lakshmi's Kitchen", distanceM: 30};
  afterEach(() => {
    mockReached.pending = null;
  });

  it('asks when native says the phone has been at the kitchen, and Yes posts arrived-pickup', async () => {
    await render(trip);
    expect(tree.root.findAllByProps({testID: 'rider-reached-sheet'})).toHaveLength(0);
    await act(async () => mockReached.listener?.(prompt));
    const text = allText();
    expect(text).toContain("Reached Lakshmi's Kitchen?");
    expect(text).toContain('Your phone looks about 30 m from the gate.');
    // No waiting time anywhere: no "kitchen wait", no free minutes, no rate a minute.
    expect(text).not.toMatch(/wait|a minute/);
    expect(text).toContain('If you tap Not yet, the question comes back once you stop moving.');
    await press('rider-reached-yes');
    expect(tripQueue.enqueue).toHaveBeenCalledWith(expect.objectContaining({action: 'arrived-pickup', tripId: 't1'}));
    expect(riderOnlineService.reachedDone).toHaveBeenCalled();
    expect(tree.root.findAllByProps({testID: 'rider-reached-sheet'})).toHaveLength(0);
  });

  it('Not yet closes the sheet and tells native, which asks again once the phone stops', async () => {
    await render(trip);
    await act(async () => mockReached.listener?.(prompt));
    await press('rider-reached-not-yet');
    expect(riderOnlineService.reachedNotYet).toHaveBeenCalled();
    expect(tripQueue.enqueue).not.toHaveBeenCalledWith(expect.objectContaining({action: 'arrived-pickup'}));
    expect(tree.root.findAllByProps({testID: 'rider-reached-sheet'})).toHaveLength(0);
  });

  it('a question still open when the screen opens shows, and Yes from the heads-up posts the step with no sheet', async () => {
    mockReached.pending = prompt;
    await render(trip);
    expect(allText()).toContain("Reached Lakshmi's Kitchen?");
    mockReached.pending = {...prompt, yes: true};
    await render(trip);
    expect(tree.root.findAllByProps({testID: 'rider-reached-sheet'})).toHaveLength(0);
    expect(tripQueue.enqueue).toHaveBeenCalledWith(expect.objectContaining({action: 'arrived-pickup', tripId: 't1'}));
  });

  it('ignores a question about another trip or another step', async () => {
    await render(trip);
    await act(async () => mockReached.listener?.({...prompt, tripId: 'other'}));
    expect(tree.root.findAllByProps({testID: 'rider-reached-sheet'})).toHaveLength(0);
    await render({...trip, step: 'AT_KITCHEN', arrivedKitchenAt: new Date(Date.now() - 60_000).toISOString()});
    await act(async () => mockReached.listener?.(prompt));
    expect(tree.root.findAllByProps({testID: 'rider-reached-sheet'})).toHaveLength(0);
  });
});

describe('Trip: a step tapped on the notification (R-04)', () => {
  it('posts the tapped step once the screen shows that step, and ignores a tap for another step', async () => {
    mockTap.step = 'arrived-pickup';
    await render(trip);
    expect(tripQueue.enqueue).toHaveBeenCalledWith(expect.objectContaining({action: 'arrived-pickup', tripId: 't1'}));
    (tripQueue.enqueue as jest.Mock).mockClear();
    // "Picked up" tapped while the trip is still on its way to the kitchen: nothing is posted.
    mockTap.step = 'picked-up';
    await render(trip);
    expect(tripQueue.enqueue).not.toHaveBeenCalled();
    expect(mockTap.step).toBeNull();
  });
});

describe('Trip: at the kitchen (step 2)', () => {
  const NOW = Date.parse('2026-10-20T13:00:00Z');
  const atKitchen: Trip = {
    ...trip,
    step: 'AT_KITCHEN',
    arrivedKitchenAt: new Date(NOW - 60_000).toISOString(),
    chefReadyAt: new Date(NOW - 120_000).toISOString(),
  };

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(NOW);
  });

  it('shows the order code big, on one line, spelled out for TalkBack', async () => {
    await render({...atKitchen, orderCode: '#0BDE0101'});
    const code = tree.root.findByProps({testID: 'rider-order-code'});
    // As drawn: the first four quiet over the last four big, the # left off; TalkBack hears the characters one by one.
    expect(tree.root.findByProps({testID: 'rider-order-code-head'}).props.children).toBe('0BDE');
    expect(code.props.children).toBe('0101');
    expect(code.props.numberOfLines).toBe(1);
    expect(code.props.adjustsFontSizeToFit).toBe(true);
    expect(byId('rider-show-chef').props.accessibilityLabel).toBe('Order code 0 B D E 0 1 0 1');
    expect(allText()).toContain(
      "Match this code with the chef's screen | 0BDE | 0101 | Show to chef | 2 items from Lakshmi's Kitchen, for Anil, Kondapur",
    );
    // A code of another shape stays whole, as the server sends it.
    await render(atKitchen);
    expect(tree.root.findByProps({testID: 'rider-order-code'}).props.children).toBe('CR-4107');
    expect(has('rider-order-code-head')).toBe(false);
    expect(tree.root.findByProps({testID: 'rider-step-bar'}).props.accessibilityLabel).toBe('Trip step 2 of 4');
  });

  it('shows only the code and Call chef: no food-ready line, wait timer, seal, checklist or Food not ready', async () => {
    await render(atKitchen);
    for (const gone of ['rider-food-status', 'rider-free-wait', 'rider-sealed', 'rider-check-bag', 'rider-check-count', 'rider-food-not-ready']) {
      expect(has(gone)).toBe(false);
    }
    const text = allText();
    expect(text).not.toMatch(/Food ready|The chef hasn't said|[Ww]ait|sealed|a minute|Ops and the chef know/);
    expect(has('rider-call-chef')).toBe(true);
  });


  it('moves on with Picked up', async () => {
    await render(atKitchen);
    await press('rider-picked-up');
    expect(tripQueue.enqueue).toHaveBeenCalledWith(expect.objectContaining({action: 'picked-up', tripId: 't1'}));
  });
});

describe('Trip: to the customer (step 3)', () => {
  const toCustomer: Trip = {...trip, step: 'PICKED_UP'};

  it('shows the customer, the order and the no-deadline note, never a time', async () => {
    await render(toCustomer);
    const text = allText();
    expect(text).toContain('Order #CR-4107 | ₹67 locked');
    expect(text).toContain('Deliver to Anil | Flat 302, Sai Residency, Kothaguda | Kondapur | Landmark: opposite Botanical Garden gate');
    expect(text).toContain('Pay for this trip: ₹67 | Navigate | Call Anil');
    expect(text).toContain("No delivery deadline. Ride safely; your pay does not depend on speed. | I'm at the door | Slide, or tap twice, to confirm");
    expect(text).not.toMatch(/\d{1,2}:\d{2}\s?(am|pm)/); // no promised time anywhere
    // Calls go through Craves only when the server says the relay is on.
    expect(text).not.toContain('Calls go through Craves');
  });

  it('says when the bag was picked up, under the order', async () => {
    await render({...toCustomer, pickedUpAt: new Date(2026, 10, 3, 20, 5).toISOString()});
    expect(allText()).toContain('Order #CR-4107 | Picked up 8:05 pm');
  });

  it('says calls go through Craves only when the server turns masked calls on', async () => {
    client = new QueryClient({defaultOptions: {queries: {retry: false, staleTime: Infinity}}});
    client.setQueryData(riderKeys.activeTrip, toCustomer);
    client.setQueryData(riderKeys.me, {...me, features: {...me.features, maskedCalls: true}});
    client.setQueryData(riderKeys.home, home);
    await act(async () => {
      tree = renderer.create(
        <QueryClientProvider client={client}>
          <RiderShellContext.Provider value={{riderId: 'r1', signOut: async () => undefined}}>
            <TripScreen navigation={mockNavigation as never} route={{key: 'Trip', name: 'Trip'}} />
          </RiderShellContext.Provider>
        </QueryClientProvider>,
      );
    });
    expect(allText()).toContain("Calls go through Craves, so neither of you sees the other's number.");
    expect(tree.root.findByProps({testID: 'rider-step-bar'}).props.accessibilityLabel).toBe('Trip step 3 of 4');
  });

  it('calls the customer, navigates, and reports arrival', async () => {
    await render(toCustomer);
    await press('rider-call-customer');
    expect(Linking.openURL).toHaveBeenCalledWith('tel:+913333333333');
    await press('rider-navigate');
    expect(Linking.openURL).toHaveBeenCalledWith('google.navigation:q=17.4615,78.3657&mode=l');
    await press('rider-reached-customer');
    expect(tripQueue.enqueue).toHaveBeenCalledWith(expect.objectContaining({action: 'arrived-drop'}));
  });
});

describe('Trip: deliver with the OTP (step 4)', () => {
  const atDrop: Trip = {...trip, step: 'AT_DROP', version: 4};
  const nearFix = {lat: 17.4615, lng: 78.3657, accuracyM: 10, at: '2026-10-20T13:00:00Z'};
  const otpInput = () => tree.root.findByType(TextInput);
  const typeOtp = (value: string) => act(async () => otpInput().props.onChangeText(value));
  // Like the real queue: listeners hear the refusal before enqueue resolves.
  const refuse = (info: {code: string; message: string; attemptsLeft?: number}) =>
    (tripQueue.enqueue as jest.Mock).mockImplementationOnce(async (entry: {tripId: string; action: string}) => {
      mockRejected.forEach(listener => listener(entry, info));
      return {kind: 'rejected', ...info};
    });

  it('asks for the OTP in four boxes and keeps Delivered locked until all 4 digits', async () => {
    mockFix.value = nearFix;
    await render(atDrop);
    const text = allText();
    expect(text).toContain('Order #CR-4107 | ₹67 locked');
    expect(text).toContain(
      'Ask Anil for the 4-digit code | Use only the OTP Anil reads to you at the door. Craves never asks for it on a call. | Near drop point',
    );
    // At the drop point: no "the code still works" note.
    expect(text).not.toContain('the code still works');
    // The way out sits right under the four boxes, so it shows without scrolling; the phone's keyboard types the code.
    expect(text).toContain('Near drop point |  |  |  |  | Customer not answering?');
    expect(otpInput().props.keyboardType).toBe('number-pad');
    expect(text).toContain('Call Anil');
    expect(text).toContain('Delivered | Delivered is enabled once all 4 digits match.');
    expect(tree.root.findByProps({testID: 'rider-step-bar'}).props.accessibilityLabel).toBe('Trip step 4 of 4');
    expect(byId('rider-delivered').props.disabled).toBe(true);
    await typeOtp('471');
    expect(byId('rider-delivered').props.disabled).toBe(true);
    await typeOtp('4719');
    expect(byId('rider-delivered').props.disabled).toBe(false);
    await press('rider-delivered');
    expect(tripQueue.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({action: 'delivered', body: expect.objectContaining({method: 'OTP', otp: '4719', fix: nearFix})}),
    );
  });

  it('asks before Delivered when the phone is far from the address, and never refuses', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    // About 1.6 km from the customer's pin.
    mockFix.value = {...nearFix, lat: 17.4483, lng: 78.3915};
    await render(atDrop);
    await typeOtp('4719');
    (tripQueue.enqueue as jest.Mock).mockClear();
    await press('rider-delivered');
    expect(tripQueue.enqueue).not.toHaveBeenCalled();
    const [title, body, buttons] = alert.mock.calls[0];
    expect(title).toMatch(/^You are \d\.\d km away from the address\. Are you at the gate\?$/);
    expect(body).toBe('Craves checks deliveries made far from the address.');
    expect(buttons?.map(button => button.text)).toEqual(['Not yet', "Yes, I'm at the gate"]);
    // Yes: the delivery goes as it would have, with the fix, so Craves sees where it was made.
    await act(async () => buttons?.[1].onPress?.());
    expect(tripQueue.enqueue).toHaveBeenCalledWith(expect.objectContaining({action: 'delivered', body: expect.objectContaining({otp: '4719'})}));
    // A fix too old to say where the rider stands asks nothing.
    alert.mockClear();
    mockFix.value = {...nearFix, lat: 17.4483, lng: 78.3915, ageMs: 600_000} as typeof nearFix;
    await render(atDrop);
    await typeOtp('4719');
    await press('rider-delivered');
    expect(alert).not.toHaveBeenCalled();
    alert.mockRestore();
    mockFix.value = nearFix;
  });

  it('says how far the drop point is, or nothing without a GPS fix', async () => {
    mockFix.value = {...nearFix, lat: 17.4483, lng: 78.3915};
    await render(atDrop);
    expect(allText()).toMatch(/Far from drop point · \d+\.\d km \| If you are at the right door, the code still works\. Ops sees where you are\./);
    act(() => tree.unmount());
    mockFix.value = null;
    await render(atDrop);
    expect(allText()).not.toContain('drop point');
  });

  it('shows a wrong code inline with the tries left, clears the boxes and never alerts', async () => {
    refuse({code: 'OTP_INVALID', message: "That OTP didn't match.", attemptsLeft: 4});
    await render(atDrop);
    await typeOtp('9999');
    await press('rider-delivered');
    expect(allText()).toContain('Wrong code. 4 tries left.');
    expect(otpInput().props.value).toBe('');
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(has('rider-deliver')).toBe(true);
  });

  it('after the last wrong code Craves decides: no more code, wait near the door, call support or the customer', async () => {
    refuse({code: 'OTP_LOCKED', message: 'Too many wrong codes. Wait near the door: Craves is calling the customer.'});
    await render(atDrop);
    await typeOtp('9999');
    await press('rider-delivered');
    expect(has('rider-craves-checking')).toBe(true);
    const text = allText();
    expect(text).toContain(
      "Craves is checking this order | We're calling Anil now. Stay near the door and keep the order with you. We'll call you and tell you what to do.",
    );
    expect(text).toContain('No more tries with the code for this order.');
    expect(tree.root.findByProps({testID: 'rider-step-bar'}).props.accessibilityLabel).toBe('Trip step 4 of 4');
    // No code boxes, no photo and nothing that ends the trip: Craves calls the customer, then the rider.
    expect(has('rider-otp-input')).toBe(false);
    expect(has('rider-delivered')).toBe(false);
    expect(has('rider-came-out')).toBe(false);
    expect(text).not.toMatch(/photo|leave the order/i);
    expect(Alert.alert).not.toHaveBeenCalled();
    await press('rider-call-support');
    expect(Linking.openURL).toHaveBeenCalledWith('tel:+911111111111');
    await press('rider-call-customer');
    expect(Linking.openURL).toHaveBeenCalledWith('tel:+913333333333');
  });

  it('waits for Craves when the server says Craves is checking, and the right code still delivers once the customer comes out', async () => {
    const since = '2026-10-20T13:05:00Z';
    await render({...atDrop, opsCheckSince: since});
    expect(has('rider-craves-checking')).toBe(true);
    expect(tree.root.findByProps({testID: 'rider-checking-since'}).props.children).toBe(`Checking since ${formatClock(since)}`);
    expect(has('rider-code-closed')).toBe(false);
    await press('rider-came-out');
    expect(has('rider-deliver')).toBe(true);
    await typeOtp('4719');
    await press('rider-delivered');
    expect(tripQueue.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({action: 'delivered', body: expect.objectContaining({method: 'OTP', otp: '4719'})}),
    );
    // Turning away from the door again goes back to waiting for Craves, not to the calls.
    await press('rider-unreachable');
    expect(has('rider-craves-checking')).toBe(true);
    expect(has('rider-not-answering')).toBe(false);
  });

  it('checks without the rider at the door when a code typed offline came back wrong', async () => {
    mockRefusals.list = [{tripId: 't1', code: 'OTP_INVALID', message: "That OTP didn't match."}];
    await render({...atDrop, opsCheckSince: '2026-10-20T13:05:00Z'});
    const text = allText();
    expect(text).toContain("Craves is checking this order | We're calling Anil to check this order. We'll call you and tell you what to do.");
    // The rider was told they could go: no "stay near the door" and no way back to the boxes.
    expect(text).not.toContain('Stay near the door');
    expect(text).toContain("The customer's OTP entered offline didn't match. Call support.");
    expect(has('rider-came-out')).toBe(false);
  });

  it('shows how the trip ended when Craves decides while the rider waits', async () => {
    await render({...atDrop, opsCheckSince: '2026-10-20T13:05:00Z'});
    // The server no longer lists the trip as active; its answer to the location upload says how it ended.
    await act(async () => mockTripChanged.listener?.({tripId: 'other', step: 'FAILED', version: 9}));
    expect(has('rider-craves-checking')).toBe(true);
    await act(async () => mockTripChanged.listener?.({tripId: 't1', step: 'FAILED', version: 5}));
    expect(allText()).toContain("Delivery not completed | ₹67 | Craves called the customer and decided this order wasn't handed over.");
    act(() => tree.unmount());
    await render({...atDrop, opsCheckSince: '2026-10-20T13:05:00Z'});
    await act(async () => mockTripChanged.listener?.({tripId: 't1', step: 'DELIVERED', version: 5}));
    expect(allText()).toMatch(/You earned \| ₹67 \| Delivered to Anil/);
  });

  it('starts the next trip at the code boxes, with nothing from the last door', async () => {
    refuse({code: 'OTP_LOCKED', message: 'Too many wrong codes. Wait near the door: Craves is calling the customer.'});
    await render(atDrop);
    await typeOtp('9999');
    await press('rider-delivered');
    expect(has('rider-code-closed')).toBe(true);
    // An offer accepted over this screen brings the next trip to it.
    await act(async () => {
      client.setQueryData(riderKeys.activeTrip, {...atDrop, tripId: 't2'});
    });
    // The query tells its screens on the next tick.
    await settle();
    expect(has('rider-deliver')).toBe(true);
    expect(byId('rider-delivered').props.disabled).toBe(true);
    expect(allText()).not.toMatch(/Wrong code|No more tries/);
  });

  it('shows a refusal of a code that was replayed after going offline', async () => {
    await render(atDrop);
    act(() => {
      mockRejected.forEach(listener => listener({tripId: 'other', action: 'delivered'}, {code: 'OTP_INVALID', message: 'x', attemptsLeft: 1}));
    });
    expect(allText()).not.toContain('Wrong code.');
    act(() => {
      mockRejected.forEach(listener => listener({tripId: 't1', action: 'delivered'}, {code: 'OTP_INVALID', message: 'x', attemptsLeft: 2}));
    });
    expect(allText()).toContain('Wrong code. 2 tries left.');
  });

  it('keeps the code boxes while the server checks the OTP, and never says "saved" for it', async () => {
    await render(atDrop);
    let answer: (outcome: unknown) => void = () => undefined;
    (tripQueue.enqueue as jest.Mock).mockImplementationOnce((entry: MockEntry) => {
      mockSetEntries([...mockPending.entries, entry]); // queued, on its first try
      return new Promise(resolve => (answer = resolve));
    });
    await typeOtp('4719');
    act(() => {
      byId('rider-delivered').props.onPress();
    });
    expect(has('rider-deliver')).toBe(true);
    expect(allText()).not.toContain('Delivery saved');
    expect(allText()).not.toContain('Saved · will sync');
    await act(async () => {
      mockSetEntries([]);
      answer({kind: 'sent', trip: {...atDrop, step: 'DELIVERED', version: 5}});
    });
    expect(allText()).toContain('Delivered to Anil');
  });

  it('says the delivery is saved and the rider can go when the OTP waits offline (P1-05)', async () => {
    await render(atDrop);
    mockPending.offline = true;
    await typeOtp('4719');
    await press('rider-delivered');
    expect(allText()).toContain("Delivery saved | ₹67 | We'll check the code when you're back online. You can go.");
    expect(allText()).toContain('Saved · will sync');
    expect(allText()).not.toContain('Delivered to Anil');
  });

  it('calls the customer from the door', async () => {
    await render(atDrop);
    await press('rider-call-customer');
    expect(Linking.openURL).toHaveBeenCalledWith('tel:+913333333333');
  });
});

describe('RiderRuntime', () => {
  it('never alerts a refusal: the trip refreshes and the screens keep the notice (P1-08)', async () => {
    await act(async () => {
      tree = renderer.create(
        <QueryClientProvider client={new QueryClient()}>
          <RiderRuntime riderId="r1" openOffer={jest.fn()} />
        </QueryClientProvider>,
      );
    });
    act(() => mockRejected.forEach(listener => listener({tripId: 't1'}, {code: 'OTP_INVALID', message: 'Wrong'})));
    act(() => mockRejected.forEach(listener => listener({tripId: 't1'}, {code: 'OTP_LOCKED', message: 'Locked'})));
    expect(Alert.alert).not.toHaveBeenCalled();
    act(() => mockRejected.forEach(listener => listener({tripId: 't1'}, {code: 'TRIP_NOT_ACTIVE', message: 'Ended'})));
    expect(Alert.alert).not.toHaveBeenCalled();
  });
});

describe('Trip: customer not answering', () => {
  const atDrop: Trip = {...trip, step: 'AT_DROP', version: 4};
  const NOW = Date.parse('2026-10-20T13:00:00Z');

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(NOW);
  });

  async function openSteps() {
    await render(atDrop);
    await press('rider-unreachable');
  }

  it('shows the paid-either-way steps, with asking Craves locked until the wait ends', async () => {
    await openSteps();
    const text = allText();
    expect(text).toContain("Customer not answering | Follow these steps and you're paid for this trip either way.");
    expect(text).toContain('Call Anil | Tap to call');
    expect(text).toContain('Ask Craves to call Anil | Unlocks when the wait ends');
    // No photo, no leaving the order and no "mark failed": only the right code or Craves ends the trip.
    expect(text).not.toMatch(/photo|leave the order|Mark failed|Not safe/i);
    expect(has('rider-step-bar')).toBe(false);
    // One thing to do now, the first call: asking Craves and "Call again" wait.
    expect(byId('rider-call-1')).toBeDefined();
    expect(byId('rider-call-2')).toBeUndefined();
    expect(has('rider-ask-craves')).toBe(false);
  });

  it('records each call, waits at the door, then asks Craves to call the customer', async () => {
    await openSteps();
    await press('rider-call-1');
    expect(Linking.openURL).toHaveBeenCalledWith('tel:+913333333333');
    expect(allText()).toMatch(/\d{1,2}:\d{2} (am|pm), no answer/);
    await act(async () => {
      jest.advanceTimersByTime(2 * 60_000);
    });
    await press('rider-call-2');
    // A time, not a countdown: the 8-minute wait from the second call (decision E5).
    const askAt = `You can ask Craves at ${formatClock(NOW + 2 * 60_000 + 8 * 60_000)}`;
    expect(tree.root.findByProps({testID: 'rider-ask-at'}).props.children).toBe(askAt);
    expect(tree.root.findAllByType(CountdownBar)).toHaveLength(0);
    expect(byId('rider-ask-craves').props.disabled).toBe(true);
    // Calling again stays a tap away while the rider waits.
    await press('rider-call-more');
    expect(Linking.openURL).toHaveBeenCalledTimes(3);
    await act(async () => {
      jest.advanceTimersByTime(5 * 60_000 + 42_000);
    });
    expect(tree.root.findByProps({testID: 'rider-ask-at'}).props.children).toBe(askAt);
    expect(byId('rider-ask-craves').props.disabled).toBe(true);
    await act(async () => {
      jest.advanceTimersByTime(2 * 60_000 + 18_000);
    });
    expect(has('rider-ask-at')).toBe(false);
    expect(byId('rider-ask-craves').props.disabled).toBeFalsy();
    expect(allText()).toContain('Ask Craves to call Anil | Craves calls them and tells you what to do.');
    // The server answers with the trip Craves now decides (Trip.opsCheckSince): the rider waits near the door.
    const asked = new Date(NOW + 12 * 60_000).toISOString();
    (tripQueue.enqueue as jest.Mock).mockResolvedValueOnce({kind: 'sent', trip: {...atDrop, opsCheckSince: asked}});
    await press('rider-ask-craves');
    expect(tripQueue.enqueue).toHaveBeenCalledWith(expect.objectContaining({action: 'ask-craves', tripId: 't1', body: undefined}));
    expect(has('rider-craves-checking')).toBe(true);
    expect(tree.root.findByProps({testID: 'rider-checking-since'}).props.children).toBe(`Checking since ${formatClock(asked)}`);
    expect(has('rider-came-out')).toBe(true);
  });

  it('waits for Craves at once when the ask is saved offline', async () => {
    await unlock();
    mockPending.offline = true;
    await press('rider-ask-craves');
    expect(has('rider-craves-checking')).toBe(true);
    expect(allText()).toContain('Saved · will sync');
    // The time Craves was asked comes from the server.
    expect(has('rider-checking-since')).toBe(false);
    // Refused after all (the queue drops it, and its notice says why): back to the steps, where the rider was.
    await act(async () => mockSetEntries([]));
    expect(has('rider-not-answering')).toBe(true);
  });

  it('counts a call made from the OTP screen as the first call', async () => {
    await render(atDrop);
    await press('rider-call-customer');
    await press('rider-unreachable');
    expect(allText()).toMatch(/no answer/);
    expect(byId('rider-call-2')).toBeDefined();
  });

  async function unlock() {
    await openSteps();
    await press('rider-call-1');
    await press('rider-call-2');
    await act(async () => {
      jest.advanceTimersByTime(8 * 60_000);
    });
  }

  it('goes back to the OTP boxes when the customer comes out, or on system Back', async () => {
    const back = jest.spyOn(BackHandler, 'addEventListener');
    await openSteps();
    await press('rider-came-out');
    expect(has('rider-deliver')).toBe(true);
    await press('rider-unreachable');
    const handler = back.mock.calls[back.mock.calls.length - 1][1] as () => boolean;
    let handled = false;
    await act(async () => {
      handled = handler();
    });
    expect(handled).toBe(true);
    expect(has('rider-deliver')).toBe(true);
  });

  it('waits for Craves with no way back to the code when a code sent after going offline locked it', async () => {
    await openSteps();
    await act(async () => {
      mockRejected.forEach(listener => listener({tripId: 't1', action: 'delivered'}, {code: 'OTP_LOCKED', message: 'Locked'}));
    });
    // Craves decides even over the calls: neither the steps nor the code boxes come back.
    expect(has('rider-craves-checking')).toBe(true);
    expect(has('rider-code-closed')).toBe(true);
    expect(has('rider-came-out')).toBe(false);
    expect(has('rider-not-answering')).toBe(false);
  });
});

describe('Trip: complete, failed and cancelled', () => {
  const lines = [
    {label: 'Base pay, first 2 km', amountPaise: 4000},
    {label: 'Drop distance, 2.0 km more at ₹9', amountPaise: 1800},
    {label: 'Ride to the kitchen, 1.0 km at ₹9', amountPaise: 900},
  ];
  const delivered: Trip = {...trip, step: 'DELIVERED', payLines: lines};

  it('shows what was earned as one amount, and today so far', async () => {
    await render(delivered);
    const text = allText();
    expect(text).toContain('Trip complete');
    expect(text).toMatch(/You earned \| ₹67 \| Delivered to Anil · \d{1,2}:\d{2} (am|pm) \| Added to today's earnings\. Paid on Monday\./);
    expect(has('rider-done-tick')).toBe(true);
    expect(tree.root.findByProps({testID: 'rider-earned'}).props.paise).toBe(6700);
    // The server sends the parts (base, distance, kitchen ride); the rider sees only the one amount.
    expect(delivered.payLines?.length).toBeGreaterThan(0);
    expect(text).not.toMatch(/Base pay|Drop distance|Ride to the kitchen|Your pay/);
    expect(text).toContain('Today | 6 trips | ₹414 | Back to waiting | Report a problem with this trip');
    expect(has('rider-step-bar')).toBe(false);
  });

  it("shows the rate card, the offer's promise, the server's end time and today's online time when sent", async () => {
    await render(
      {...delivered, rateCardVersion: '2026-11-v1', offerPayPaise: 6100, finishedAt: new Date(2026, 10, 3, 20, 31).toISOString()},
      {...home, todayTrips: 5, todayOnlineMinutes: 156},
    );
    const text = allText();
    expect(text).toContain('₹67 | Delivered to Anil · 8:31 pm');
    expect(text).toContain('Paid on Monday. | Rate card 2026-11-v1. Distances are the ones on the offer, not the route you rode. Offer said at least ₹61.');
    expect(text).toContain('Today | 5 trips · 2 h 36 min online | ₹414');
  });

  it('keeps the order code off the receipt: it is for the kitchen', async () => {
    await render({...delivered, orderCode: '#0BDE0101'});
    expect(allText()).not.toContain('0BDE');
  });

  it('reports a problem on this trip and goes back to waiting', async () => {
    await render(delivered);
    await press('rider-report');
    expect(mockNavigation.navigate).toHaveBeenCalledWith('TripDetail', {tripId: 't1'});
    await press('rider-back-to-waiting');
    expect(mockNavigation.popTo).toHaveBeenCalledWith('Tabs');
    expect(client.getQueryData(riderKeys.activeTrip)).toBeNull();
  });

  it('while offline says it will sync and holds the credited note and today', async () => {
    await render({...trip, step: 'AT_DROP'});
    mockPending.offline = true;
    await act(async () => tree.root.findByType(TextInput).props.onChangeText('4719'));
    await press('rider-delivered');
    const text = allText();
    expect(text).toContain('Delivery saved');
    expect(text).toContain('Saved · will sync');
    expect(text).toContain("We'll check the code when you're back online. You can go.");
    expect(text).not.toContain('Credited now');
    expect(text).not.toContain('₹414');
  });

  it("says Craves decided, in the rider's words, when ops found the order wasn't handed over", async () => {
    await render({
      ...delivered,
      step: 'FAILED',
      opsCheckSince: '2026-10-20T13:05:00Z',
      cancelReason: "The order wasn't handed over. Craves ops decided after calling the customer.",
    });
    expect(allText()).toContain(
      "Delivery not completed | ₹67 | Craves called the customer and decided this order wasn't handed over. | Ops checks what happened before this pay is released.",
    );
    expect(has('rider-end-clock')).toBe(true);
  });

  it('shows the usual finish when ops found the customer has the food', async () => {
    await render({...delivered, opsCheckSince: '2026-10-20T13:05:00Z'});
    expect(allText()).toMatch(/You earned \| ₹67 \| Delivered to Anil/);
    expect(has('rider-done-tick')).toBe(true);
  });

  it('shows a failed delivery in the same layout, with the reason and the held pay', async () => {
    await render({...delivered, step: 'FAILED', cancelReason: 'WRONG_ADDRESS'});
    const text = allText();
    expect(text).toContain('Trip ended');
    expect(text).toContain('Delivery not completed | ₹67 | Wrong address | Ops checks what happened before this pay is released.');
    expect(text).not.toContain('You earned');
    expect(has('rider-end-clock')).toBe(true);
  });

  it('says how the trip ended when ops ended it while its OTP still waited, never "Delivery saved"', async () => {
    client = new QueryClient({defaultOptions: {queries: {retry: false, staleTime: Infinity}}});
    await act(async () => {
      tree = renderer.create(
        <QueryClientProvider client={client}>
          <TripEnd trip={{...trip, step: 'CANCELLED'}} step="CANCELLED" syncing otpWaiting onReport={jest.fn()} onBack={jest.fn()} />
        </QueryClientProvider>,
      );
    });
    expect(allText()).toContain('Trip ended');
    expect(allText()).toContain('Trip cancelled');
    expect(allText()).not.toContain('Delivery saved');
  });

  it('shows a cancelled trip with the step the server refused while offline', async () => {
    mockRefusals.list = [{tripId: 't1', code: 'TRIP_NOT_ACTIVE', message: 'This trip has ended. Check Home for your next order.'}];
    await render({...trip, step: 'CANCELLED'});
    expect(allText()).toContain('Trip cancelled');
    expect(allText()).toContain("A trip step didn't go through | This trip has ended. Check Home for your next order.");
    expect(has('rider-refusal-dismiss')).toBe(true);
  });

  it('shows a cancelled trip with the reason and no made-up total', async () => {
    await render({...trip, step: 'CANCELLED', cancelReason: 'The chef cancelled this order.'});
    const text = allText();
    expect(text).toContain('Trip cancelled');
    expect(text).toContain('The chef cancelled this order.');
    expect(has('rider-earned')).toBe(false);
    expect(text).not.toContain('You earned');
  });

  it('still lists what the server paid for a cancelled trip, as it has no total', async () => {
    await render({...trip, step: 'CANCELLED', payLines: [{component: 'cancellation', label: 'Cancellation fee', amountPaise: 2000}]});
    expect(allText()).toContain('Cancellation fee | ₹20');
    expect(has('rider-earned')).toBe(false);
  });
});
