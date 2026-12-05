import React from 'react';
import {Alert, Linking, Text} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {AppApiError} from '../../../core/http/apiError';
import type {HomeSummary, Offer, RiderMe, Trip} from '../api/contract';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {riderApi} from '../api/riderApi';
import {RiderShellContext} from '../navigation';
import {riderKeys} from '../state/riderQueries';
import {tripQueue} from '../state/tripQueue';
import {riderDevice} from '../native/riderDevice';
import {HomeScreen} from './HomeScreen';
import {OfferScreen} from './OfferScreen';
import {TripScreen} from './TripScreen';
import {documentBadge, documentsInOrder, documentsNeedYou, ProfileScreen} from './ProfileScreen';
import {EarningsScreen} from './EarningsScreen';

const mockNavigation = {navigate: jest.fn(), goBack: jest.fn(), replace: jest.fn(), popTo: jest.fn()};
// With count > 0 the phone is offline: the queue keeps what the screen sends, and the screen shows where it leads.
const mockPending = {count: 0, entries: [] as {action: string; tripId: string; deferred?: boolean}[], listeners: new Set<() => void>()};
const mockRefusals: {list: {tripId: string; code: string; message: string}[]} = {list: []};

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => mockNavigation,
  useIsFocused: () => true,
}));
jest.mock('expo-image-picker', () => ({
  CameraType: {front: 'front', back: 'back'},
  requestCameraPermissionsAsync: jest.fn(async () => ({granted: true})),
  launchCameraAsync: jest.fn(async () => ({canceled: false, assets: [{uri: 'file:///photo.jpg'}]})),
}));
jest.mock('../api/riderApi', () => {
  const never = () => new Promise(() => undefined);
  return {
    idempotencyKey: jest.requireActual('../api/riderApi').idempotencyKey,
    riderApi: new Proxy({}, {get: (target: Record<string, jest.Mock>, key: string) => (target[key] ??= jest.fn(never))}),
  };
});
jest.mock('../state/tripQueue', () => ({
  tripQueue: {
    // Offline, the queue keeps the entry once its first try is over (deferred), and the screen shows where it leads.
    enqueue: jest.fn(async (entry: {action: string; tripId: string}) => {
      if (mockPending.count > 0) {
        mockPending.entries = [...mockPending.entries, {...entry, deferred: true}];
        mockPending.listeners.forEach(listener => listener());
      }
      return {kind: 'queued'};
    }),
    dismissRefusal: jest.fn(async () => undefined),
    onSent: () => () => undefined,
    onRejected: () => () => undefined,
  },
  useRefusals: () => mockRefusals.list,
  usePendingActions: () => mockPending.count,
  usePendingEntries: () =>
    require('react').useSyncExternalStore((listener: () => void) => {
      mockPending.listeners.add(listener);
      return () => mockPending.listeners.delete(listener);
    }, () => mockPending.entries),
}));
jest.mock('../native/riderOnlineService', () => ({
  riderOnlineService: {
    start: jest.fn(async () => undefined),
    stop: jest.fn(async () => undefined),
    testRing: jest.fn(async () => undefined),
    stopRinging: jest.fn(),
    onOfferAnswer: jest.fn(() => () => undefined),
    lastFix: () => ({lat: 17.4615, lng: 78.3657, accuracyM: 10, at: '2026-10-19T10:00:00Z'}),
    onReached: () => () => undefined,
    onTripChanged: () => () => undefined,
    pendingReached: async () => null,
    reachedNotYet: jest.fn(),
    reachedDone: jest.fn(),
    takeStepTap: () => null,
  },
}));
jest.mock('../native/riderDevice', () => ({
  riderDevice: {
    state: jest.fn(async () => null),
    locationGranted: jest.fn(async () => true),
    notificationsGranted: jest.fn(async () => true),
    requestLocation: jest.fn(async () => true),
    requestNotifications: jest.fn(async () => true),
    onChange: jest.fn(() => () => undefined),
  },
}));

const me: RiderMe = {
  riderId: 'r1',
  name: 'Ravi Kumar',
  phoneMasked: '+91 ••••• •4321',
  status: 'ACTIVE',
  termsVersion: 'v1',
  acceptedTermsVersion: 'v1',
  language: 'en',
  minAppVersion: '1.0.0',
  supportPhone: '+910000000000',
  features: {payoutsEnabled: true, withdrawEnabled: false},
};
const home: HomeSummary = {online: false, todayEarningsPaise: 123400, todayTrips: 3};
const offer: Offer = {
  offerId: 'o1',
  tripId: 't1',
  expiresAt: '2026-10-19T10:00:40Z',
  expiresInSec: 40,
  payPaise: 6800,
  pickupDistanceM: 1200,
  dropDistanceM: 3400,
  kitchenArea: 'Madhapur',
  customerLocality: 'Kondapur',
  estMinutes: 28,
  payLines: [
    {label: 'base', amountPaise: 4000},
    {label: 'drop distance', amountPaise: 1800},
    {label: 'ride to the kitchen', amountPaise: 1000},
  ],
};
const trip: Trip = {
  tripId: 't1',
  version: 3,
  step: 'AT_DROP',
  orderCode: 'CR-4107',
  itemsCount: 2,
  payPaise: 6800,
  kitchen: {kitchenName: "Lakshmi's Kitchen", area: 'Madhapur', address: 'Plot 41', lat: 17.4483, lng: 78.3915, chefPhone: '+910000000000'},
  customer: {firstName: 'Anil', area: 'Kondapur', address: 'Flat 302', lat: 17.4615, lng: 78.3657, phone: '+910000000000'},
  waitFreeSeconds: 480,
  unreachableWaitSeconds: 480,
  sealed: true,
};

const signOut = jest.fn(async () => undefined);
let tree: renderer.ReactTestRenderer;

async function render(node: React.ReactElement, seed: Array<[readonly unknown[], unknown]>) {
  const client = new QueryClient({defaultOptions: {queries: {retry: false, staleTime: Infinity}}});
  seed.forEach(([key, data]) => client.setQueryData(key, data));
  await act(async () => {
    tree = renderer.create(
      <QueryClientProvider client={client}>
        <RiderShellContext.Provider value={{riderId: 'r1', signOut}}>{node}</RiderShellContext.Provider>
      </QueryClientProvider>,
    );
  });
  return client;
}

const allText = () =>
  tree.root
    .findAllByType(Text)
    .map(node => [node.props.children].flat().join(''))
    .join(' | ');
const byId = (testID: string) => tree.root.findAll(node => node.props.testID === testID && typeof node.props.onPress === 'function')[0];

beforeEach(() => {
  jest.clearAllMocks();
  mockPending.count = 0;
  mockPending.entries = [];
  mockRefusals.list = [];
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
});

afterEach(() => {
  act(() => tree?.unmount());
  jest.useRealTimers();
});

describe('Home', () => {
  it('shows today and offers Go online when offline', async () => {
    // Every phone setup step the rider answers for is done, and no document stops them.
    (AsyncStorage.getItem as jest.Mock).mockImplementation(async () => JSON.stringify({autostart: true, recents: true}));
    await render(<HomeScreen />, [[riderKeys.home, home], [riderKeys.me, me], [riderKeys.activeTrip, null], [riderKeys.profile, {documents: []}]]);
    (AsyncStorage.getItem as jest.Mock).mockImplementation(async () => null);
    expect(allText()).toContain('₹1,234');
    expect(allText()).toContain('Offline');
    await act(async () => byId('rider-go-online').props.onPress());
    expect(mockNavigation.navigate).toHaveBeenCalledWith('GoOnline');
  });

  it('locks Go online and shows the fix when a required check fails', async () => {
    (riderDevice.locationGranted as jest.Mock).mockResolvedValueOnce(false);
    await render(<HomeScreen />, [[riderKeys.home, home], [riderKeys.me, me], [riderKeys.activeTrip, null]]);
    // What stops the rider, with its button, instead of a selfie that could not work.
    expect(allText()).toContain("You can't go online yet | Location | Location is off. Turn it on to get orders. | Allow location");
    await act(async () => byId('rider-go-online').props.onPress());
    expect(mockNavigation.navigate).not.toHaveBeenCalled();
    expect(byId('rider-sheet-fix-location')).toBeTruthy();
  });

  it('shows the shift and Go offline when online', async () => {
    await render(<HomeScreen />, [
      [riderKeys.home, {...home, online: true, shiftStartedAt: new Date().toISOString(), zoneName: 'Madhapur'}],
      [riderKeys.me, me],
      [riderKeys.activeTrip, null],
    ]);
    expect(allText()).toContain('Online · waiting for orders');
    expect(byId('rider-go-offline')).toBeTruthy();
  });

  it("keeps a step the server refused, with its message, until the rider dismisses it (P1-08)", async () => {
    jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    mockRefusals.list = [{tripId: 't7', code: 'TRIP_NOT_ACTIVE', message: 'This trip has ended. Check Home for your next order.'}];
    await render(<HomeScreen />, [[riderKeys.home, home], [riderKeys.me, me], [riderKeys.activeTrip, null]]);
    expect(allText()).toContain("A trip step didn't go through | This trip has ended. Check Home for your next order.");
    expect(Alert.alert).not.toHaveBeenCalled();
    await act(async () => byId('rider-refusal-call').props.onPress());
    expect(Linking.openURL).toHaveBeenCalledWith('tel:+910000000000');
    await act(async () => byId('rider-refusal-dismiss').props.onPress());
    expect(tripQueue.dismissRefusal).toHaveBeenCalledWith('t7');
  });

  it("keeps a code typed offline that didn't match as a notice to call support (P1-05)", async () => {
    mockRefusals.list = [{tripId: 't7', code: 'OTP_INVALID', message: 'Wrong code. 4 tries left.'}];
    await render(<HomeScreen />, [[riderKeys.home, home], [riderKeys.me, me], [riderKeys.activeTrip, null]]);
    expect(allText()).toContain("A trip step didn't go through | The customer's OTP entered offline didn't match. Call support.");
    expect(allText()).not.toContain('tries left');
    expect(byId('rider-refusal-call')).toBeTruthy();
  });

  it('offers to resume a trip in progress', async () => {
    await render(<HomeScreen />, [[riderKeys.home, {...home, online: true}], [riderKeys.me, me], [riderKeys.activeTrip, trip]]);
    expect(allText()).toContain('Trip · step 4 of 4');
    await act(async () => byId('rider-resume-trip').props.onPress());
    expect(mockNavigation.navigate).toHaveBeenCalledWith('Trip');
  });
});

describe('Offer', () => {
  const route = () => ({key: 'Offer', name: 'Offer' as const, params: {offer, receivedAtMs: Date.now()}});

  it('shows the locked pay first and opens the trip on accept', async () => {
    (riderApi.acceptOffer as jest.Mock).mockResolvedValueOnce({...trip, step: 'TO_KITCHEN'});
    await render(<OfferScreen route={route()} navigation={mockNavigation as never} />, []);
    expect(allText()).toContain('₹68');
    await act(async () => byId('rider-offer-accept').props.onPress());
    expect(riderApi.acceptOffer).toHaveBeenCalledWith('o1', 'rider-accept-o1-r1');
    expect(mockNavigation.replace).toHaveBeenCalledWith('Trip');
  });

  it('reads as drawn: the kitchen, the trip in rows, why it came, and a free no', async () => {
    const drawn = {...offer, kitchenName: "Lakshmi's Kitchen", pickupMinutes: 3, foodReadyInMinutes: 8, reason: {rule: 'SOONEST' as const, place: 1, riders: 4, atOnce: 1, round: 1}};
    await render(<OfferScreen route={{...route(), params: {offer: drawn, receivedAtMs: Date.now()}}} navigation={mockNavigation as never} />, []);
    const text = allText();
    for (const line of ['New order', 'You get at least | ₹', 'Plus any tip. Pay is locked before you accept.', '4.6 km in all | about 28 min', '1.2 km · 3 min | To the kitchen',
      '3.4 km | Kitchen to customer', "Lakshmi's Kitchen | Madhapur | Kondapur | Drop area", 'Food ready in', 'about 8 min', 'Not this one', 'Saying no is free. Nothing is counted.']) {
      expect(text).toContain(line);
    }
    expect(tree.root.findByProps({testID: 'rider-offer-why'}).props.children).toBe(
      'Of the free riders, you can reach the kitchen soonest. Only you are being asked right now.',
    );
  });

  it('shows a next-order offer on top of the current trip', async () => {
    const next = {...offer, kitchenName: "Anu's Tiffins", pickupMinutes: 5, afterTrip: {dropLocality: 'Kondapur', dropMinutes: 4, foodReadyAt: '2026-10-19T15:16:00Z'}};
    await render(<OfferScreen route={{...route(), params: {offer: next, receivedAtMs: Date.now()}}} navigation={mockNavigation as never} />, []);
    const text = allText();
    for (const line of ['Current trip · to Kondapur', 'About 4 min to the drop', 'Next order · starts after this drop', "Anu's Tiffins, 1.2 km from your drop. Pay is locked now.",
      'From your drop to the kitchen', 'Food ready at', 'Take it after this drop', 'Saying no is free. Your current trip is not affected.']) {
      expect(text).toContain(line);
    }
    expect(text).not.toContain('in all');
  });

  it('says when another rider took the order', async () => {
    (riderApi.acceptOffer as jest.Mock).mockRejectedValueOnce(new AppApiError('OFFER_TAKEN', 'taken', 409));
    await render(<OfferScreen route={route()} navigation={mockNavigation as never} />, []);
    await act(async () => byId('rider-offer-accept').props.onPress());
    expect(allText()).toContain('Order taken | Another rider accepted it first. | Back to waiting');
  });

  it('closes on its own when time runs out, with no message', async () => {
    jest.useFakeTimers();
    await render(<OfferScreen route={route()} navigation={mockNavigation as never} />, []);
    await act(async () => {
      jest.advanceTimersByTime(40_500);
    });
    expect(allText()).not.toContain('Too late by a moment');
    expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
  });
});

describe('Trip', () => {
  const props = {route: {key: 'Trip', name: 'Trip' as const, params: undefined}, navigation: mockNavigation as never};
  // TripScreen listens for refused OTPs; trip.test.tsx covers the screen in full.
  const otpInput = () => tree.root.findAll(node => node.props.testID === 'rider-otp-input' && node.props.keyboardType)[0];

  it('takes the customer OTP before Delivered and sends it through the queue', async () => {
    mockPending.count = 1; // the queue reports the delivery as waiting to sync
    await render(<TripScreen {...props} />, [[riderKeys.activeTrip, trip], [riderKeys.me, me], [riderKeys.home, home]]);
    expect(allText()).toContain('Near drop point');
    expect(byId('rider-delivered').props.disabled).toBe(true);
    await act(async () => otpInput().props.onChangeText('12a34'));
    expect(byId('rider-delivered').props.disabled).toBe(false);
    await act(async () => byId('rider-delivered').props.onPress());
    expect(tripQueue.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({action: 'delivered', body: expect.objectContaining({method: 'OTP', otp: '1234'})}),
    );
    // Offline: the step moves on at once and says the code is checked once back online.
    expect(allText()).toContain('Delivery saved');
  });

  it('keeps asking Craves locked until two calls and the wait', async () => {
    await render(<TripScreen {...props} />, [[riderKeys.activeTrip, trip], [riderKeys.me, me], [riderKeys.home, home]]);
    await act(async () => byId('rider-unreachable').props.onPress());
    expect(allText()).toMatch(/Ask Craves to call \S+ \| Unlocks when the wait ends/);
    // The first call is the one thing to do; asking Craves waits for the calls and the wait.
    expect(byId('rider-call-1')).toBeDefined();
    expect(byId('rider-ask-craves')).toBeUndefined();
  });

  it('shows a big order code at the kitchen', async () => {
    await render(<TripScreen {...props} />, [[riderKeys.activeTrip, {...trip, step: 'AT_KITCHEN'}], [riderKeys.me, me], [riderKeys.home, home]]);
    expect(tree.root.findByProps({testID: 'rider-order-code'}).props.children).toBe('CR-4107');
    expect(allText()).not.toContain('Food ready');
    expect(allText()).not.toMatch(/[Ww]ait/);
  });
});

describe('Profile', () => {
  it('flags expired and soon-expiring documents', () => {
    const now = Date.parse('2026-10-19');
    expect(documentBadge({label: 'PUC', status: 'VERIFIED', expiresOn: '2026-10-01'}, now).label).toBe('EXPIRED');
    expect(documentBadge({label: 'Insurance', status: 'VERIFIED', expiresOn: '2026-11-01'}, now).label).toBe('SOON');
    expect(documentBadge({label: 'DL', status: 'VERIFIED', expiresOn: '2031-05-02'}, now).label).toBe('VERIFIED');
  });

  it('puts what needs the rider first and dots the tab for an expiring document', () => {
    const now = Date.parse('2026-10-19');
    const dl = {label: 'DL', status: 'VERIFIED', expiresOn: '2031-05-02'} as const;
    const rc = {label: 'RC', status: 'PENDING'} as const;
    const pan = {label: 'PAN', status: 'REJECTED', reason: 'Blurred'} as const;
    const insurance = {label: 'Insurance', status: 'VERIFIED', expiresOn: '2026-11-01'} as const;
    const puc = {label: 'PUC', status: 'VERIFIED', expiresOn: '2026-10-01'} as const;
    const order = documentsInOrder([dl, rc, pan, insurance, puc], now).map(doc => doc.label);
    expect(order).toEqual(['PUC', 'PAN', 'Insurance', 'DL', 'RC']);
    expect(documentsNeedYou([dl, rc, pan], now)).toBe(false);
    expect(documentsNeedYou([dl, insurance], now)).toBe(true);
    expect(documentsNeedYou([], now)).toBe(false);
  });

  it('blocks sign-out while trip updates are waiting to sync', async () => {
    mockPending.count = 1;
    await render(<ProfileScreen />, [[riderKeys.me, me]]);
    await act(async () => byId('rider-sign-out').props.onPress());
    expect(signOut).not.toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledWith(expect.stringContaining("haven't synced"));
  });

  it('signs out when nothing is pending', async () => {
    await render(<ProfileScreen />, [[riderKeys.me, me]]);
    await act(async () => byId('rider-sign-out').props.onPress());
    expect(signOut).toHaveBeenCalled();
  });
});

describe('Earnings', () => {
  it('shows an empty state and the total', async () => {
    await render(<EarningsScreen />, [
      [riderKeys.earnings('today'), {pages: [{rangeLabel: 'Today', totalPaise: 0, trips: []}], pageParams: [undefined]}],
    ]);
    expect(allText()).toContain('No trips yet in this period');
    expect(allText()).toContain('₹0');
  });
});
