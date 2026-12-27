// Screens 15–21: Earnings, Trip pay, Payouts, SOS, Notice, Profile and Help, in every state.
import React from 'react';
import {AccessibilityInfo, Alert, Animated, Linking, Share, StyleSheet, Text} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import * as ImagePicker from 'expo-image-picker';
import {AppApiError} from '../../../core/http/apiError';
import type {EarningsPage, HomeSummary, PayoutsPage, RiderMe, RiderNotice, RiderProfile, TripEarning} from '../api/contract';
import {riderApi} from '../api/riderApi';
import {istDay} from '../domain/format';
import {RiderShellContext} from '../navigation';
import {riderKeys} from '../state/riderQueries';
import {colors, setRiderTheme} from '../theme';
import {RiderStringsProvider} from '../strings/StringsProvider';
import {en} from '../strings/en';
import {hi} from '../strings/hi';
import {kn} from '../strings/kn';
import {te} from '../strings/te';
import {EarningsScreen} from './EarningsScreen';
import {HelpScreen} from './HelpScreen';
import {PayoutsScreen} from './PayoutsScreen';
import {NoticeScreen} from './NoticeScreen';
import {RulesScreen} from './RulesScreen';
import {ChooseLanguageScreen, InsuranceScreen, ScreenThemeScreen, YourDataScreen} from './ProfilePages';
import {ProfileScreen} from './ProfileScreen';
import {SosScreen} from './SosScreen';
import {payLabel, TripDetailScreen} from './TripDetailScreen';

// The stack the screen sits in: the app's has the tabs (Profile → Language); an account, terms or privacy gate's has none.
const IN_APP = ['Tabs', 'Terms', 'Rules'];
const mockStack = {routeNames: IN_APP};
const mockNavigation = {navigate: jest.fn(), goBack: jest.fn(), getState: () => mockStack};

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => mockNavigation,
  useIsFocused: () => true,
}));
// FlashList needs real layout; FlatList renders the same props in the test renderer.
jest.mock('@shopify/flash-list', () => ({FlashList: require('react-native').FlatList}));
jest.mock('expo-image-picker', () => ({
  CameraType: {front: 'front', back: 'back'},
  requestCameraPermissionsAsync: jest.fn(async () => ({granted: true})),
  launchCameraAsync: jest.fn(async () => ({canceled: false, assets: [{uri: 'file:///policy.jpg'}]})),
}));
jest.mock('../state/tripQueue', () => ({usePendingActions: () => 0}));
jest.mock('../native/riderOnlineService', () => ({
  riderOnlineService: {lastFix: () => ({lat: 17.4615, lng: 78.3657, accuracyM: 10, at: '2026-10-21T10:00:00Z'})},
}));
jest.mock('../native/riderDevice', () => ({riderDevice: {currentPosition: jest.fn(async () => ({lat: 17.45678, lng: 78.39123}))}}));
jest.mock('../api/riderApi', () => {
  const never = () => new Promise(() => undefined);
  return {
    idempotencyKey: jest.requireActual('../api/riderApi').idempotencyKey,
    riderApi: new Proxy({}, {get: (target: Record<string, jest.Mock>, key: string) => (target[key] ??= jest.fn(never))}),
  };
});

const at = (day: number, hour: number, minute: number) => new Date(2026, 9, day, hour, minute).toISOString();
const credited: TripEarning = {
  tripId: 't1',
  completedAt: at(21, 19, 52),
  kitchenArea: 'Madhapur',
  customerLocality: 'Kondapur',
  status: 'CREDITED',
  amountPaise: 6700,
  lines: [{label: 'Base pay, first 2 km', amountPaise: 4000}],
  pickupDistanceM: 800,
  dropDistanceM: 4000,
  rateCardVersion: '2026-10-v1',
};
const held: TripEarning = {
  ...credited,
  tripId: 't4',
  completedAt: at(21, 13, 24),
  kitchenArea: 'Ameerpet',
  customerLocality: 'Kukatpally',
  status: 'HELD',
  holdReason: "You left this order with a photo after the customer didn't answer.",
  releaseOn: at(26, 12, 0),
  amountPaise: 5800,
  lines: [
    {label: 'Base pay, first 2 km', amountPaise: 4000},
    {label: 'Drop distance, 2.0 km more at ₹9', amountPaise: 1800},
  ],
};
const page = (trips: TripEarning[], extra: Partial<EarningsPage> = {}) => ({
  pages: [{rangeLabel: 'Today', totalPaise: 41400, trips, ...extra}],
  pageParams: [undefined],
});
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
  supportWhatsappUrl: 'https://chat.whatsapp.com/demo',
  features: {payoutsEnabled: true, withdrawEnabled: true},
};
const home: HomeSummary = {online: false, todayEarningsPaise: 41400, todayTrips: 6};
const profile: RiderProfile = {
  vehicle: {label: 'Honda Activa 6G', regNumberMasked: 'TS 09 •• ••12'},
  documents: [],
  payoutAccountMasked: 'xxxxxx4821',
};
const payouts: PayoutsPage = {
  nextPayoutOn: '2026-10-26',
  withdrawablePaise: 82200,
  payouts: [
    {
      payoutId: 'p1',
      periodLabel: 'Week of 12 to 18 Oct',
      amountPaise: 324000,
      status: 'PAID',
      utr: '629318472051',
      paidAt: at(19, 11, 20),
    },
  ],
};
const offline = () => new AppApiError('NETWORK_ERROR', 'No internet connection.', undefined, undefined, true);

let tree: renderer.ReactTestRenderer;

async function render(node: React.ReactElement, seed: Array<[readonly unknown[], unknown]> = []) {
  // A test that renders twice unmounts the first tree: a mounted screen keeps its query observers (and any
  // refetch interval) alive after the run, and Jest never exits.
  if (tree) {
    await act(async () => tree.unmount());
  }
  const client = new QueryClient({defaultOptions: {queries: {retry: false, staleTime: Infinity}}});
  // The app shows these screens only once /me has answered for a rider (RiderNavigator); the rider role gates their queries.
  client.setQueryData(riderKeys.me, me);
  seed.forEach(([key, data]) => client.setQueryData(key, data));
  await act(async () => {
    tree = renderer.create(
      <QueryClientProvider client={client}>
        <RiderShellContext.Provider value={{riderId: 'r1', signOut: jest.fn(async () => undefined)}}>{node}</RiderShellContext.Provider>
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
const has = (testID: string) => tree.root.findAll(node => node.props.testID === testID).length > 0;
/** What TalkBack reads for a chip or segment: the Pressable inside it carries the state. */
const a11y = (testID: string) =>
  tree.root.findAll(node => node.props.testID === testID && node.props.accessibilityState)[0]?.props.accessibilityState;
// Lets a rejected query reach the screen (React Query notifies on a timer).
const settle = () => act(() => new Promise<void>(resolve => setTimeout(resolve, 0)));
const press = (testID: string) =>
  act(async () => {
    await tree.root.findAll(node => node.props.testID === testID && typeof node.props.onPress === 'function')[0].props.onPress();
  });

beforeEach(() => {
  jest.clearAllMocks();
  mockStack.routeNames = IN_APP;
});
afterEach(() => act(() => tree?.unmount()));

describe('Earnings (15)', () => {
  afterEach(() => jest.restoreAllMocks());

  it("shows today's total, trip count and rows, and opens a trip", async () => {
    await render(<EarningsScreen />, [
      [riderKeys.earnings('today'), page([credited, held])],
      [riderKeys.payouts, {withdrawablePaise: 132000, nextPayoutOn: '2026-10-26T00:00:00Z', payouts: []}],
    ]);
    const text = allText();
    // As drawn: two periods, the total as the title, then the trips and time online.
    expect(text).toContain('Today | This week | ₹414 today | 2 trips');
    // The trip on hold, as drawn: what the server says, by when a person decides, and the way to add the rider's side.
    expect(text).toContain(
      "On hold: Ameerpet to Kukatpally | ₹58 | You left this order with a photo after the customer didn't answer. A person reviews it by Mon 26 Oct. Nothing else is affected. | Add your side",
    );
    // Each row: the route, then when and how far, the amount and its status.
    expect(text).toContain('Madhapur to Kondapur | 7:52 pm · 4.0 km | ₹67 | Credited');
    expect(text).toContain('Ameerpet to Kukatpally | 1:24 pm · 4.0 km · tap to see why | ₹58 | On hold');
    // When the wallet pays out next is on its row; the rest is one tap away, in the wallet.
    expect(text).toContain('Wallet balance ₹1,320 | Next weekly payout: Mon 26 Oct, by 3 pm');
    expect(text).not.toContain('UTR');
    await press('earning-t4');
    expect(mockNavigation.navigate).toHaveBeenCalledWith('TripDetail', {tripId: 't4'});
    // Payouts is the row under the total.
    await press('rider-earnings-payout');
    expect(mockNavigation.navigate).toHaveBeenCalledWith('Payouts');
    await press('rider-earnings-add-side');
    expect(mockNavigation.navigate).toHaveBeenCalledWith('Notice');
  });

  it('shows the day on each row for this week', async () => {
    await render(<EarningsScreen />, [
      [riderKeys.earnings('today'), page([credited])],
      [riderKeys.earnings('week'), {...page([held]), pages: [{rangeLabel: 'This week (Mon–Sun)', totalPaise: 5800, trips: [held]}]}],
    ]);
    await press('rider-range-week');
    expect(tree.root.findByProps({testID: 'rider-range-week'}).props.accessibilityState).toEqual({selected: true});
    expect(allText()).toContain('₹58 this week | 1 trip');
    expect(allText()).toContain('Ameerpet to Kukatpally | Wed 21 Oct, 1:24 pm · 4.0 km · tap to see why');
  });

  it("draws the week's pay by day in India time when the trips add up to the total", async () => {
    // Friday 23 Oct, noon in India, and a trip at 1:24 pm India time on Wednesday, whatever the machine's zone.
    jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-10-23T06:30:00Z'));
    const wednesday: TripEarning = {...held, completedAt: '2026-10-21T07:54:00Z'};
    await render(<EarningsScreen />, [
      [riderKeys.earnings('today'), page([credited])],
      [riderKeys.earnings('week'), {...page([wednesday]), pages: [{rangeLabel: 'This week (Mon–Sun)', totalPaise: 5800, trips: [wednesday]}]}],
    ]);
    await press('rider-range-week');
    // TalkBack hears the days so far, today by name.
    expect(tree.root.findByProps({testID: 'rider-earnings-bars'}).props.accessibilityLabel).toBe('Pay by day: Mon ₹0, Tue ₹0, Wed ₹58, Thu ₹0, Today ₹0');
  });

  it('draws no bars until every page of the week is here', async () => {
    await render(<EarningsScreen />, [
      [riderKeys.earnings('today'), page([credited])],
      [riderKeys.earnings('week'), {...page([held]), pages: [{rangeLabel: 'This week (Mon–Sun)', totalPaise: 5800, trips: [held], nextCursor: '20'}]}],
    ]);
    await press('rider-range-week');
    expect(allText()).toContain('₹58 this week');
    expect(has('rider-earnings-bars')).toBe(false);
  });

  it('draws no bars when a day is below zero', async () => {
    const adjusted: TripEarning = {...credited, tripId: 't7', completedAt: at(19, 12, 0), status: 'ADJUSTED', amountPaise: -1000};
    await render(<EarningsScreen />, [
      [riderKeys.earnings('today'), page([credited])],
      [riderKeys.earnings('week'), {...page([held]), pages: [{rangeLabel: 'This week (Mon–Sun)', totalPaise: 4800, trips: [held, adjusted]}]}],
    ]);
    await press('rider-range-week');
    expect(allText()).toContain('₹48 this week | 2 trips');
    expect(has('rider-earnings-bars')).toBe(false);
  });

  it("draws no bars when the week's trips don't add up to its total", async () => {
    await render(<EarningsScreen />, [
      [riderKeys.earnings('today'), page([credited])],
      [riderKeys.earnings('week'), {...page([held]), pages: [{rangeLabel: 'This week (Mon–Sun)', totalPaise: 9900, trips: [held]}]}],
    ]);
    await press('rider-range-week');
    expect(allText()).toContain('₹99 this week');
    expect(has('rider-earnings-bars')).toBe(false);
  });

  it('pages through 200 trips without counting a partial list', async () => {
    const trips = Array.from({length: 200}, (_, i) => ({...credited, tripId: `t-${i}`}));
    await render(<EarningsScreen />, [[riderKeys.earnings('today'), page(trips, {nextCursor: '200'})]]);
    expect(allText()).not.toContain('200 trips');
    const list = tree.root.findAll(node => typeof node.props.onEndReached === 'function' && typeof node.props.keyExtractor === 'function')[0];
    expect(list.props.keyExtractor(trips[5])).toBe('t-5');
    // The next page never answers here; only the request matters.
    act(() => {
      list.props.onEndReached();
    });
    expect(riderApi.getEarnings).toHaveBeenCalledWith('today', '200');
  });

  it('shows a skeleton while loading', async () => {
    await render(<EarningsScreen />);
    expect(has('rider-earnings-loading')).toBe(true);
  });

  // A sign-in token from before activation lacks the rider role; "Check again" gets a fresh one and reloads.
  it('offers to check the account again, not a plain retry, when the server refuses for the role', async () => {
    (riderApi.getEarnings as jest.Mock)
      .mockRejectedValueOnce(new AppApiError('HTTP_403', 'This action is not available for your account.', 403))
      .mockResolvedValueOnce(page([credited]).pages[0]);
    // "Check again" waits for every rider query to reload, /me included.
    const getMe = riderApi.getMe as jest.Mock;
    getMe.mockResolvedValue(me);
    try {
      await render(<EarningsScreen />);
      await settle();
      expect(allText()).toContain("Not open to your account | Your account can't use this yet.");
      expect(has('rider-retry')).toBe(false);
      // Showing it asks for the account once by itself: it may have changed.
      expect(getMe).toHaveBeenCalled();
      await press('rider-check-again');
      await settle();
      expect(allText()).toContain('Madhapur to Kondapur');
    } finally {
      getMe.mockImplementation(() => new Promise(() => undefined));
    }
  });

  it('says when the phone is offline and retries', async () => {
    (riderApi.getEarnings as jest.Mock).mockRejectedValueOnce(offline()).mockResolvedValueOnce(page([credited]).pages[0]);
    await render(<EarningsScreen />);
    await settle();
    expect(allText()).toContain("No internet | Check mobile data or Wi-Fi. This loads when you're back online. | Try again");
    await press('rider-retry');
    await settle();
    expect(riderApi.getEarnings).toHaveBeenCalledTimes(2);
    expect(allText()).toContain('Madhapur to Kondapur');
  });

  it('shows an empty state', async () => {
    await render(<EarningsScreen />, [[riderKeys.earnings('today'), page([], {totalPaise: 0})]]);
    expect(allText()).toContain('No trips yet in this period');
    expect(allText()).toContain('0 trips');
  });
});

describe('Trip pay (16)', () => {
  const route = (tripId: string) => ({key: 'TripDetail', name: 'TripDetail' as const, params: {tripId}});
  const screen = (tripId: string) => <TripDetailScreen route={route(tripId)} navigation={mockNavigation as never} />;

  it('lists only what was taken off, in the server’s words, above the server’s total', async () => {
    const taxed: TripEarning = {
      ...credited,
      amountPaise: 6600,
      lines: [...credited.lines, {label: 'Waiting at the kitchen', amountPaise: 600}, {label: 'TDS, section 194-O', amountPaise: -100}],
    };
    await render(screen('t1'), [[riderKeys.tripEarning('t1'), taxed]]);
    const text = allText();
    expect(text).toContain('TDS, section 194-O | -₹1 | Total | ₹66');
    expect(text).not.toMatch(/Base pay|Waiting/);
  });

  it('explains a hold with its decision date and the 7-day limit', async () => {
    await render(screen('t4'), [[riderKeys.tripEarning('t4'), held]]);
    const text = allText();
    expect(text).toContain('Ameerpet to Kukatpally | Completed Wed 21 Oct, 1:24 pm | ₹58 | On hold');
    expect(text).toContain("Why it's on hold");
    expect(text).toContain('Decision by Mon 26 Oct. A hold never lasts more than 7 days.');
    // One amount: the server's parts (base, distance) are never listed.
    expect(text).not.toMatch(/Base pay|Drop distance/);
    expect(text).toContain('To the kitchen | 0.8 km | Kitchen to customer | 4.0 km by road');
    expect(text).toContain('Rate card 2026-10-v1, locked when you accepted');
    expect(text).toContain('Support replies within 24 hours. Missing pay is fixed within 72 hours.');
  });

  it('has no hold card for credited pay', async () => {
    await render(screen('t1'), [[riderKeys.tripEarning('t1'), credited]]);
    expect(has('rider-hold')).toBe(false);
    expect(allText()).toContain('Credited');
  });

  it('reports a problem with the trip and confirms', async () => {
    (riderApi.reportIssue as jest.Mock).mockResolvedValueOnce(undefined);
    await render(screen('t4'), [[riderKeys.tripEarning('t4'), held]]);
    await press('rider-report');
    expect(tree.root.findAll(node => node.props.testID === 'rider-report-send')[0].props.disabled).toBe(true);
    await press('rider-report-MISSING_PAY');
    await press('rider-report-send');
    expect(riderApi.reportIssue).toHaveBeenCalledWith({tripId: 't4', category: 'MISSING_PAY'});
    expect(allText()).toContain('Sent. Support replies within 24 hours.');
  });

  // Trip lines carry a component; trip-pay lines from Earnings only the server's English label (FleetPay.FINAL_LABELS).
  it('names each pay line in the rider’s language when the app knows it, otherwise in the server’s words', () => {
    expect(payLabel({component: 'base', label: 'Base pay', amountPaise: 4000}, te.pay.final, 'te')).toBe(te.pay.final.base);
    expect(payLabel({label: en.pay.final.waiting, amountPaise: 300}, te.pay.final, 'te')).toBe(te.pay.final.waiting);
    expect(payLabel({label: 'TDS, section 194-O', amountPaise: -100}, te.pay.final, 'te')).toBe('TDS, section 194-O');
    expect(payLabel({component: 'base', label: 'Base pay, first 2 km', amountPaise: 4000}, en.pay.final, 'en')).toBe('Base pay, first 2 km');
    // Rain mode's top-up (FleetPay "rain"), as a cancelled trip lists it, in every language.
    for (const [language, strings] of [['te', te], ['hi', hi], ['kn', kn]] as const) {
      expect(payLabel({component: 'rain', label: 'Rain top-up', amountPaise: 2000}, strings.pay.final, language)).toBe(strings.pay.final.rain);
    }
    expect(en.pay.final.rain).toBe('Rain top-up');
  });

  it('keeps the report open when sending fails', async () => {
    (riderApi.reportIssue as jest.Mock).mockRejectedValueOnce(offline());
    await render(screen('t4'), [[riderKeys.tripEarning('t4'), held]]);
    await press('rider-report');
    await press('rider-report-OTHER');
    await press('rider-report-send');
    expect(allText()).toContain('No internet. Check your connection and try again.');
    expect(has('rider-report-send')).toBe(true);
  });

  it('shows a skeleton, then an error with retry', async () => {
    await render(screen('t9'));
    expect(has('rider-trip-loading')).toBe(true);
    act(() => tree.unmount());
    (riderApi.getTripEarning as jest.Mock)
      .mockRejectedValueOnce(new AppApiError('NOT_FOUND', 'missing', 404))
      .mockResolvedValueOnce(credited);
    await render(screen('t9'));
    await settle();
    // A refusal with a code reads the server's own words in English.
    expect(allText()).toContain("This didn't load | missing | Try again");
    await press('rider-retry');
    await settle();
    expect(riderApi.getTripEarning).toHaveBeenCalledTimes(3);
    expect(allText()).toContain('Madhapur to Kondapur');
  });
});

describe('Payouts (17)', () => {
  const seed = (overrides: Partial<RiderMe['features']> = {}, data: PayoutsPage = payouts): Array<[readonly unknown[], unknown]> => [
    [riderKeys.me, {...me, features: {...me.features, ...overrides}}],
    [riderKeys.home, home],
    [riderKeys.profile, profile],
    [riderKeys.payouts, data],
  ];
  // Pressing the dialog's last button confirms.
  const confirmAlerts = () =>
    jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
      buttons?.[buttons.length - 1].onPress?.();
    });

  afterEach(() => jest.restoreAllMocks());

  it('shows the withdraw card, the next weekly payout and the paid list', async () => {
    await render(<PayoutsScreen />, seed());
    const text = allText();
    // The amount and what it is as the title, then one plain line; Withdraw waits at the bottom.
    expect(text).toContain('Wallet balance | ₹822 | ₹414 more is not ready to withdraw yet. | Withdraw a different amount');
    expect(text).toContain('Withdraw ₹822 | Free. Usually reaches your bank in a few minutes.');
    expect(text).toContain('Next weekly payout: Mon 26 Oct, by 3 pm');
    expect(text).toContain('Payouts go to xxxxxx4821.');
    // Each payout is two lines; its bank reference and the way to report a problem open with a tap.
    expect(text).toContain('Past payouts | Week of 12 to 18 Oct | ₹3,240 | Paid | Mon 19 Oct, 11:20 am | Craves never takes fees, deposits or penalties from your pay.');
    await press('rider-payout-p1');
    expect(allText()).toContain('Mon 19 Oct, 11:20 am | Bank ref (UTR) 629318472051 | Report a problem');
  });

  it('withdraws once a day with a repeatable key and confirms', async () => {
    confirmAlerts();
    (riderApi.requestWithdrawal as jest.Mock).mockResolvedValueOnce(undefined);
    await render(<PayoutsScreen />, seed());
    await press('rider-withdraw');
    await settle();
    const day = istDay();
    // Kept by the server only once accepted: a retry after a lost answer is the same request (FleetPayouts.withdraw).
    expect(riderApi.requestWithdrawal).toHaveBeenCalledWith(82200, `rider-withdraw-${day}-82200-r1`);
    expect(allText()).toContain('Withdrawal requested. It usually reaches your bank in a few minutes, and stays in your wallet until the bank pays.');
    expect(has('rider-withdraw')).toBe(false);
  });

  it('withdraws the amount the rider types, and only one from the minimum to what can be withdrawn', async () => {
    confirmAlerts();
    const wallet = {walletPaise: 82200, onTheWayPaise: 0, withdrawalsLeftToday: 3, withdrawalsPerDay: 3, minWithdrawalPaise: 5000};
    await render(<PayoutsScreen />, seed({}, {withdrawablePaise: 82200, payouts: [], ...wallet}));
    const field = () => tree.root.findAll(node => node.props.testID === 'rider-withdraw-amount' && typeof node.props.onChangeText === 'function')[0];
    const button = () => tree.root.findAll(node => node.props.testID === 'rider-withdraw' && typeof node.props.onPress === 'function')[0];
    // Everything, until the rider asks for a different amount.
    expect(field()).toBeUndefined();
    expect(allText()).toContain('Withdraw ₹822');
    await press('rider-withdraw-other');
    expect(field().props.value).toBe('822');
    expect(allText()).toContain('Amount to withdraw | From ₹50 to ₹822');
    for (const bad of ['49', '822.01', '0', '', 'abc', '12.345']) {
      await act(async () => field().props.onChangeText(bad));
      expect(allText()).toContain('Enter an amount from ₹50 to ₹822.');
      expect(button().props.disabled).toBe(true);
    }
    await act(async () => field().props.onChangeText('300.50'));
    expect(allText()).toContain('Withdraw ₹300.50');
    (riderApi.requestWithdrawal as jest.Mock).mockResolvedValueOnce(undefined);
    await press('rider-withdraw');
    await settle();
    expect(riderApi.requestWithdrawal).toHaveBeenLastCalledWith(30050, `rider-withdraw-${istDay()}-3-30050-r1`);
  });

  it('shows where the money goes and lets the rider save another bank account, typed twice', async () => {
    await render(<PayoutsScreen />, seed());
    expect(allText()).toContain('Where we pay you | Payouts go to xxxxxx4821. | Accepted | Change account');
    await press('rider-payout-change');
    expect(allText()).toContain('Type it carefully: we pay to exactly what you enter.');
    // A bank account only: Cashfree does not pay to UPI.
    expect(allText()).not.toContain('UPI ID');
    expect(has('rider-payout-submit')).toBe(true);

    // Nothing checks the account before money is sent to it, so it is typed twice and the two must agree.
    const type = (testID: string, value: string) =>
      act(async () => tree.root.findAll(node => node.props.testID === testID && node.props.onChangeText)[0].props.onChangeText(value));
    await type('rider-payout-account-number', '123456789012');
    await type('rider-payout-ifsc', 'hdfc0001234');
    await type('rider-payout-again', '123456789013');
    await press('rider-payout-submit');
    expect(allText()).toContain('The two do not match. Type it again.');
    expect(riderApi.submitPayoutAccount).not.toHaveBeenCalled();
    (riderApi.submitPayoutAccount as jest.Mock).mockResolvedValueOnce(undefined);
    await type('rider-payout-again', ' 1234 5678 9012 ');
    // Not awaited to the end: after sending, the form waits for the profile to reload, which this suite never answers.
    await act(async () => {
      tree.root.findAll(node => node.props.testID === 'rider-payout-submit' && node.props.onPress)[0].props.onPress();
    });
    await settle();
    expect(riderApi.submitPayoutAccount).toHaveBeenCalledWith(expect.objectContaining({method: 'BANK', accountNumber: '123456789012', ifsc: 'HDFC0001234'}));
  });

  it("shows the server's reason when a withdrawal fails", async () => {
    confirmAlerts();
    (riderApi.requestWithdrawal as jest.Mock).mockRejectedValueOnce(new AppApiError('ALREADY_WITHDRAWN', 'You already withdrew today.', 409));
    await render(<PayoutsScreen />, seed());
    await press('rider-withdraw');
    await settle();
    expect(allText()).toContain('You already withdrew today.');
    expect(has('rider-withdraw')).toBe(true);
  });

  it('explains when daily withdrawals are off, and when payouts have not started', async () => {
    await render(<PayoutsScreen />, seed({withdrawEnabled: false}));
    expect(allText()).toContain("Daily withdrawals aren't on yet.");
    expect(has('rider-withdraw')).toBe(false);
    act(() => tree.unmount());
    await render(<PayoutsScreen />, seed({payoutsEnabled: false}));
    expect(allText()).toContain('Payouts will appear here once they start.');
  });

  it('reports a problem with a payout from its card', async () => {
    (riderApi.reportIssue as jest.Mock).mockResolvedValueOnce(undefined);
    await render(<PayoutsScreen />, seed());
    await press('rider-payout-p1');
    await press('rider-report');
    await press('rider-report-PAYOUT_NOT_RECEIVED');
    await press('rider-report-send');
    expect(riderApi.reportIssue).toHaveBeenCalledWith({payoutId: 'p1', category: 'PAYOUT_NOT_RECEIVED'});
    expect(allText()).toContain('Sent. Support replies within 24 hours.');
  });

  it('keeps money on its way in the wallet and says how many withdrawals are left', async () => {
    confirmAlerts();
    const day = istDay();
    const asked = {payoutId: 'w1', periodLabel: 'Withdrawal', amountPaise: 50000, status: 'SCHEDULED' as const};
    const wallet = {walletPaise: 82200, onTheWayPaise: 50000, withdrawalsLeftToday: 2, withdrawalsPerDay: 3, minWithdrawalPaise: 5000};
    await render(<PayoutsScreen />, seed({}, {withdrawablePaise: 32200, payouts: [asked], ...wallet}));
    expect(allText()).toContain('Wallet balance | ₹822 | ₹500 on the way to your bank |');
    expect(allText()).toContain('Withdraw ₹322 | 2 of 3 withdrawals left today. Free. Usually reaches your bank in a few minutes.');
    (riderApi.requestWithdrawal as jest.Mock).mockResolvedValueOnce(undefined);
    await press('rider-withdraw');
    await settle();
    // The second withdrawal of the day has its own key, even for an amount asked for before.
    expect(riderApi.requestWithdrawal).toHaveBeenCalledWith(32200, `rider-withdraw-${day}-2-32200-r1`);
    act(() => tree.unmount());
    await render(<PayoutsScreen />, seed({}, {withdrawablePaise: 32200, payouts: [asked], ...wallet, withdrawalsLeftToday: 0}));
    expect(allText()).toContain('You have used all 3 withdrawals today. Try again tomorrow.');
    expect(has('rider-withdraw')).toBe(false);
    act(() => tree.unmount());
    await render(<PayoutsScreen />, seed({}, {withdrawablePaise: 4900, payouts: [], ...wallet, walletPaise: 4900, onTheWayPaise: 0}));
    expect(allText()).toContain('You can withdraw from ₹50.');
    expect(has('rider-withdraw')).toBe(false);
  });

  it('lists a withdrawal on the way apart from paid ones', async () => {
    const processing = {payoutId: 'w1', periodLabel: 'Withdrawal', amountPaise: 82200, status: 'PROCESSING' as const};
    await render(<PayoutsScreen />, seed({}, {withdrawablePaise: 0, payouts: [processing]}));
    expect(allText()).toContain('On the way | Withdrawal | ₹822 | Processing');
    expect(allText()).toContain('Past payouts | No payouts yet |');
    expect(has('rider-withdraw')).toBe(false);
  });

  it('opens a payout that just failed with what to do, and leaves an older one closed', async () => {
    const failed = (payoutId: string) => ({payoutId, periodLabel: `Withdrawal ${payoutId}`, amountPaise: 82200, status: 'FAILED' as const});
    const note = "It didn't reach your bank, so the money is back in your wallet. Save your bank account again, then withdraw.";
    await render(<PayoutsScreen />, seed({}, {withdrawablePaise: 82200, payouts: [failed('w2'), failed('w1')]}));
    // A failed payout is not on the way.
    expect(allText()).not.toContain('On the way');
    expect(allText()).toContain(`Past payouts | Withdrawal w2 | ₹822 | Failed | ${note} | Report a problem | Withdrawal w1 | ₹822 | Failed |`);
    expect(allText().split(note)).toHaveLength(2);
    await press('rider-payout-w2');
    expect(allText()).not.toContain(note);
  });

  it('shows a skeleton, then an offline error with retry', async () => {
    await render(<PayoutsScreen />, [[riderKeys.me, me]]);
    expect(has('rider-payouts-loading')).toBe(true);
    act(() => tree.unmount());
    (riderApi.getPayouts as jest.Mock).mockRejectedValueOnce(offline());
    await render(<PayoutsScreen />, [[riderKeys.me, me]]);
    await settle();
    expect(allText()).toContain("No internet | Check mobile data or Wi-Fi. This loads when you're back online.");
    expect(has('rider-retry')).toBe(true);
  });
});

describe('SOS (18)', () => {
  const screen = (tripId?: string) => (
    <SosScreen route={{key: 'Sos', name: 'Sos', params: {tripId}}} navigation={mockNavigation as never} />
  );
  beforeEach(() => jest.spyOn(Linking, 'openURL').mockResolvedValue(true));
  afterEach(() => jest.restoreAllMocks());

  it('sends the location on open, then offers both calls and the accident promise', async () => {
    (riderApi.sendSos as jest.Mock).mockResolvedValueOnce(undefined);
    await render(screen('t1'), [[riderKeys.me, me]]);
    await settle();
    expect(riderApi.sendSos).toHaveBeenCalledWith({tripId: 't1', fix: expect.objectContaining({lat: 17.4615})});
    const text = allText();
    expect(text).toContain('SOS | Pick what you need. Stop somewhere safe first if you can. | Craves ops has your location');
    expect(text).toContain('Ops phone +910000000000, whenever riders are online. A false alarm costs nothing.');
    expect(text).toContain('Call 112 | Police, fire, ambulance');
    expect(text).toContain("If you've had an accident | Ops calls you back within 15 minutes.");
    await press('rider-sos-ops');
    expect(Linking.openURL).toHaveBeenCalledWith('tel:+910000000000');
    await press('rider-sos-112');
    expect(Linking.openURL).toHaveBeenCalledWith('tel:112');
    await press('rider-sos-close');
    expect(mockNavigation.goBack).toHaveBeenCalled();
  });

  it('says while it is sending', async () => {
    await render(screen(), [[riderKeys.me, me]]);
    expect(allText()).toContain('Sending your location to Craves ops…');
  });

  it('says when the location did not reach ops and sends it again', async () => {
    (riderApi.sendSos as jest.Mock).mockRejectedValueOnce(offline()).mockResolvedValueOnce(undefined);
    await render(screen(), [[riderKeys.me, me]]);
    await settle();
    expect(allText()).toContain("Couldn't send your location. Call ops and tell them where you are.");
    await press('rider-sos-again');
    expect(riderApi.sendSos).toHaveBeenCalledTimes(2);
    expect(has('rider-sos-shared')).toBe(true);
  });

  // Signing up or closed: no rider role, so the server would refuse the location. The calls never depend on Craves.
  it('gives someone without the rider role both calls, without sending a location that would be refused', async () => {
    await render(screen(), [[riderKeys.me, {...me, status: 'PENDING'}]]);
    await settle();
    expect(riderApi.sendSos).not.toHaveBeenCalled();
    expect(allText()).toContain('Calls work any time. Your location goes to ops once your rider account is active.');
    expect(has('rider-sos-again')).toBe(false);
    await press('rider-sos-112');
    expect(Linking.openURL).toHaveBeenCalledWith('tel:112');
  });

  it('tells an active rider the location did not go, with Send again, when the server refuses it', async () => {
    (riderApi.sendSos as jest.Mock)
      .mockRejectedValueOnce(new AppApiError('HTTP_403', 'This action is not available for your account.', 403))
      .mockResolvedValueOnce(undefined);
    await render(screen(), [[riderKeys.me, me]]);
    await settle();
    expect(has('rider-sos-failed')).toBe(true);
    expect(has('rider-sos-calls-only')).toBe(false);
    await press('rider-sos-again');
    expect(has('rider-sos-shared')).toBe(true);
  });
});

describe('Notice (19)', () => {
  const notice: RiderNotice = {
    title: 'Review of a delivery',
    reason: "The customer for order CR-4093 says it didn't arrive. ₹58 is on hold while we check.",
    deadline: at(28, 18, 0),
    appealPhone: '+911111111111',
    sentAt: at(21, 18, 5),
    checking: 'Your photo at the door (1:24 pm), your two call attempts and your location on that trip.',
    tripId: 't4',
  };
  const side = () => tree.root.findAll(node => node.props.testID === 'rider-notice-side' && typeof node.props.onChangeText === 'function')[0];
  beforeEach(() => jest.spyOn(Linking, 'openURL').mockResolvedValue(true));
  afterEach(() => jest.restoreAllMocks());

  it('explains the notice, keeps the rider working and sets out what happens next', async () => {
    await render(<NoticeScreen />, [[riderKeys.me, {...me, notice}]]);
    const text = allText();
    expect(text).toContain('Your account | SOS | Review of a delivery | Sent Wed 21 Oct, 6:05 pm');
    expect(text).toContain(
      'A review is open on your account | You can keep working. Nothing changes unless a person at Craves decides so, and you will hear from them first.',
    );
    expect(text).toContain("What it is about | The customer for order CR-4093 says it didn't arrive.");
    expect(text).toContain('What we have | Your photo at the door (1:24 pm)');
    // Who decides and the held pay were not sent: the screen says so rather than leaving a gap.
    expect(text).toContain("Who decides | A person at Craves, not the system | Decision by | Wed 28 Oct | On hold meanwhile | That trip's pay only");
    expect(text).toContain('If a pause or an end to your account were ever decided');
    expect(text).toContain('Tell us your side by Wed 28 Oct.');
    expect(text).toContain('A person at Craves looks at everything. The app never decides on its own.');
    expect(text).toContain('Grievance officer and the Telangana portal | Add your side | Call a person at Craves');
    await press('rider-notice-grievance');
    expect(mockNavigation.navigate).toHaveBeenCalledWith('Terms', {mode: 'view'});
    await press('rider-notice-call');
    expect(Linking.openURL).toHaveBeenCalledWith('tel:+911111111111');
  });

  it('takes the rider’s side in writing and sends it for this trip', async () => {
    (riderApi.reportIssue as jest.Mock).mockResolvedValueOnce(undefined);
    await render(<NoticeScreen />, [[riderKeys.me, {...me, notice}]]);
    await press('rider-notice-give');
    expect(tree.root.findAll(node => node.props.testID === 'rider-notice-send')[0].props.disabled).toBe(true);
    await act(async () => side().props.onChangeText('  I left it at the door and called twice.  '));
    await press('rider-notice-send');
    expect(riderApi.reportIssue).toHaveBeenCalledWith({category: 'OTHER', tripId: 't4', note: 'I left it at the door and called twice.'});
    expect(allText()).toContain('Sent. A person at Craves reads it before deciding.');
    expect(has('rider-notice-give')).toBe(false);
    expect(has('rider-notice-side')).toBe(false);
  });

  it('keeps what the rider wrote when sending fails', async () => {
    (riderApi.reportIssue as jest.Mock).mockRejectedValueOnce(offline());
    await render(<NoticeScreen />, [[riderKeys.me, {...me, notice}]]);
    await press('rider-notice-give');
    await act(async () => side().props.onChangeText('My side'));
    await press('rider-notice-send');
    expect(allText()).toContain('No internet. Check your connection and try again.');
    expect(side().props.value).toBe('My side');
  });

  it('does not say "keep working" to a paused rider', async () => {
    await render(<NoticeScreen />, [[riderKeys.me, {...me, status: 'SUSPENDED', notice: {...notice, deadline: undefined}}]]);
    expect(has('rider-notice-keep-working')).toBe(false);
    expect(allText()).toContain('Tell us your side.');
  });

  it('shows an empty state without a notice', async () => {
    await render(<NoticeScreen />, [[riderKeys.me, me]]);
    expect(allText()).toContain('No notices');
    expect(has('rider-notice-give')).toBe(false);
    expect(has('rider-notice-call')).toBe(true);
  });
});

describe('How you get orders (R-06)', () => {
  const terms = {
    version: '2026-10-v1',
    effectiveFrom: '2026-10-20T00:00:00Z',
    summaryOfChanges: [],
    rateCardLines: [],
    grievanceLines: [],
    offerRules: {offersAtOnce: 1, offerRounds: 3, offerSeconds: 30, radiusM: 3000, fairBandM: 0},
  };

  it("lists the rules in force from the server, with the rate card and the grievance officer on Terms", async () => {
    await render(<RulesScreen />, [[riderKeys.terms, terms]]);
    const text = allText();
    expect(text).toContain('How you get orders');
    expect(text).toContain('Each order goes to one rider at a time. You get 30 seconds to decide.');
    expect(text).toContain('Nearest first: the free riders closest to the kitchen hear first.');
    expect(text).toContain('If a rider passes or the time runs out, the next rider hears, in up to 3 rounds.');
    expect(text).toContain('Declining or missing an offer is free. Your acceptance rate and ratings never decide who gets an order.');
    expect(text).toContain('Each offer says why it came to you. | Rate card 2026-10-v1 | Grievance officer');
    expect(has('rider-rules-changes')).toBe(false);
    await press('rider-rules-grievance');
    expect(mockNavigation.navigate).toHaveBeenCalledWith('Terms', {mode: 'view'});
  });

  it('says what changes and from when only while newer terms wait', async () => {
    await render(<RulesScreen />, [
      [
        riderKeys.terms,
        {
          ...terms,
          upcoming: {version: '2026-11-v2', effectiveFrom: '2026-11-17T00:00:00Z', summaryOfChanges: ['Two rules are new: orders near you are shared out together.'], rateCardLines: []},
        },
      ],
    ]);
    expect(has('rider-rules-changes')).toBe(true);
    expect(allText()).toContain(
      'Changes from 17 Nov | Two rules are new: orders near you are shared out together. | You were told 14 days ahead, as the Telangana Gig Workers Act requires. Everything else is unchanged.',
    );
  });

  it('says so when the server has published no rules yet', async () => {
    await render(<RulesScreen />, [[riderKeys.terms, {...terms, offerRules: undefined}]]);
    expect(allText()).toContain('The order rules have not been published yet.');
  });

  it('keeps the language chips only where Profile is out of reach: read from the account, terms or privacy gate', async () => {
    await render(<RulesScreen />, [[riderKeys.terms, terms]]);
    expect(has('rider-language-en')).toBe(false);
    mockStack.routeNames = ['AccountStatus', 'Sos', 'Terms', 'Rules'];
    await render(<RulesScreen />, [[riderKeys.terms, terms]]);
    expect(allText()).toContain('How you get orders | SOS | English | తెలుగు | हिन्दी | ಕನ್ನಡ | Each order goes to one rider at a time.');
  });
});

describe('Profile (20)', () => {
  const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  const full: RiderProfile = {
    ...profile,
    documents: [
      {type: 'DL', label: 'Driving licence', status: 'VERIFIED', expiresOn: '2031-05-02'},
      {type: 'INSURANCE', label: 'Vehicle insurance', status: 'VERIFIED', expiresOn: inDays(18)},
      {type: 'PUC', label: 'Pollution certificate (PUC)', status: 'PENDING'},
      {type: 'RC', label: 'Vehicle RC', status: 'REJECTED', reason: 'The photo is blurred. Take it in daylight.'},
      {type: 'PAN', label: 'PAN card', status: 'VERIFIED'},
    ],
    insurance: {label: 'Group accident cover, 24×7', claimPhone: '+912222222222', claimStatus: 'No open claims.'},
  };
  const screen = () => (
    <RiderStringsProvider>
      <ProfileScreen />
    </RiderStringsProvider>
  );
  const seed: Array<[readonly unknown[], unknown]> = [
    [riderKeys.me, me],
    [riderKeys.profile, full],
  ];
  beforeEach(() => jest.spyOn(Linking, 'openURL').mockResolvedValue(true));
  afterEach(() => {
    jest.restoreAllMocks();
    // The theme is the app's, not one screen's: a test that switched it must not leave the next one in Night.
    act(() => setRiderTheme('day'));
  });

  it('does not tell a rider the optional RC stops them going online', async () => {
    const past = {...full, documents: [{type: 'RC', label: 'Vehicle RC', status: 'VERIFIED' as const, expiresOn: '2020-01-05'}, {type: 'DL', label: 'Driving licence', status: 'VERIFIED' as const, expiresOn: '2020-01-05'}]};
    await render(screen(), [[riderKeys.me, me], [riderKeys.profile, past]]);
    expect(allText()).toContain('Vehicle RC | Expired 5 Jan 2020 | Expired | It has expired. Upload the new one. | Upload a new photo');
    expect(allText()).toContain('Driving licence | Expired 5 Jan 2020 | Expired | It has expired. Upload the new one to go online again.');
    const soon = {...full, documents: [{type: 'RC', label: 'Vehicle RC', status: 'VERIFIED' as const, expiresOn: inDays(18)}]};
    await render(screen(), [[riderKeys.me, me], [riderKeys.profile, soon]]);
    expect(allText()).toMatch(/Vehicle RC \| Expires \d+ \w{3}(?: \d{4})? \| Expires soon \| Upload the new one before \d+ \w{3}(?: \d{4})?\. \| Upload a new photo/);
  });

  it('shows the rider, documents and payout account, then one list of rows that opens each page', async () => {
    await render(screen(), seed);
    const text = allText();
    // As drawn: the name, then the vehicle and its plate, on one card with the number.
    expect(text).toContain('RK | Ravi Kumar | Honda Activa 6G · TS 09 •• ••12 | +91 ••••• •4321 | Earnings | Language | English | Documents');
    expect(text).toContain('Driving licence | Expires 2 May 2031 | Verified');
    expect(text).toMatch(/Vehicle insurance \| Expires \d+ \w{3}(?: \d{4})? \| Expires soon \| Renew it and upload the new one before \d+ \w{3}(?: \d{4})? to keep going online\. \| Upload new policy/);
    expect(text).toContain('Pollution certificate (PUC) | Uploaded, ops checks it by hand | Checking');
    expect(text).toContain('Vehicle RC | Not accepted | The photo is blurred. Take it in daylight. | Upload a new photo');
    expect(text).toContain('PAN card | Verified');
    expect(text).toContain('xxxxxx4821 | Change it from Wallet. Type it carefully: we pay to exactly what you enter.');
    // As agreed in round 9: one list, what is set now under its name; language, screen, cover and data on pages of their own.
    expect(text).toContain(
      'Screen | Day | Phone setup | Terms and rate card | How you get orders | Accident insurance | Group accident cover, 24×7 | Your data | Privacy notice · Delete my account | Help | Sign out',
    );
    expect(has('rider-upload-DL')).toBe(false);
    const pages: [string, string][] = [
      ['language', 'ChooseLanguage'],
      ['screen', 'ScreenTheme'],
      ['setup', 'PhoneSetup'],
      ['rules', 'Rules'],
      ['insurance', 'Insurance'],
      ['data', 'YourData'],
      ['help', 'Help'],
    ];
    for (const [id, route] of pages) {
      await press(`rider-open-${id}`);
      expect(mockNavigation.navigate).toHaveBeenLastCalledWith(route);
    }
    await press('rider-open-terms');
    expect(mockNavigation.navigate).toHaveBeenLastCalledWith('Terms', {mode: 'view'});
  });

  it('shows no distance choices, home spot, chips or cards for the pages, even when the server still sends them', async () => {
    const choosing = {...me, features: {...me.features, riderChoices: true}};
    await render(screen(), [
      [riderKeys.me, choosing],
      [riderKeys.profile, {...full, preferences: {maxPickupM: 2000, maxDropM: null}, homeSavedAt: '2026-10-20T07:00:00Z'}],
    ]);
    const text = allText();
    expect(text).not.toMatch(/Orders you hear of|at most|[Hh]ome spot|Night|Call for a claim/);
    // The privacy notice and account deletion are under Your data, named on its row.
    expect(has('rider-open-privacy')).toBe(false);
    expect(has('rider-open-delete-account')).toBe(false);
    expect(has('rider-pickup-limit-any')).toBe(false);
    expect(has('rider-home-spot-delete')).toBe(false);
    expect(has('rider-share-data')).toBe(false);
    // No cover, no row for it.
    await render(screen(), [[riderKeys.me, me], [riderKeys.profile, {...full, insurance: undefined}]]);
    expect(has('rider-open-insurance')).toBe(false);
    expect(has('rider-open-data')).toBe(true);
  });

  it('switches the app language on its own page, at once', async () => {
    await render(
      <RiderStringsProvider>
        <ChooseLanguageScreen />
      </RiderStringsProvider>,
      seed,
    );
    // Back, the page's name and SOS on top, as on Help and Payouts.
    expect(allText()).toContain('Language | SOS | English | తెలుగు | हिन्दी | ಕನ್ನಡ');
    expect(a11y('rider-language-en')).toEqual({checked: true});
    await press('rider-language-te');
    expect(a11y('rider-language-te')).toEqual({checked: true});
    expect(a11y('rider-language-en')).toEqual({checked: false});
    // The page itself now reads in Telugu.
    expect(allText()).toContain(te.profile.language);
    await press('rider-language-en');
    await press('rider-back');
    expect(mockNavigation.goBack).toHaveBeenCalled();
  });

  it('switches Day and Night on its own page', async () => {
    await render(
      <RiderStringsProvider>
        <ScreenThemeScreen />
      </RiderStringsProvider>,
      seed,
    );
    expect(allText()).toContain('Screen | SOS | Day | Night | Night is darker, for riding after sunset. Change it any time.');
    expect(a11y('rider-theme-day')).toEqual({checked: true});
    await press('rider-theme-night');
    expect(a11y('rider-theme-night')).toEqual({checked: true});
    // The choice stays on the phone.
    expect(AsyncStorage.setItem).toHaveBeenCalledWith('craves.rider.theme', 'night');
    await press('rider-theme-day');
    expect(a11y('rider-theme-day')).toEqual({checked: true});
  });

  it('shows the accident cover with any claim, and calls for a claim', async () => {
    await render(<InsuranceScreen />, seed);
    expect(allText()).toContain('Accident insurance | SOS | Group accident cover, 24×7 | No open claims. | Call for a claim');
    await press('rider-claim-call');
    expect(Linking.openURL).toHaveBeenCalledWith('tel:+912222222222');
    await render(<InsuranceScreen />, [[riderKeys.me, me]]);
    expect(has('rider-insurance-loading')).toBe(true);
  });

  it('shares a copy of the rider data from the phone, or sends a big one through rider support', async () => {
    const share = jest.spyOn(Share, 'share').mockResolvedValue({action: 'sharedAction'});
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    (riderApi.getMyData as jest.Mock).mockResolvedValueOnce({about: {generatedAt: '2026-10-28T04:41:02Z'}, profile: {name: 'Ravi Kumar'}});
    await render(<YourDataScreen />, seed);
    expect(allText()).toContain('Your data | SOS | Get a copy of everything Craves keeps about you');
    await press('rider-share-data');
    expect(share).toHaveBeenCalledWith({title: 'Your data', message: expect.stringContaining('"name": "Ravi Kumar"')});
    (riderApi.getMyData as jest.Mock).mockResolvedValueOnce({trips: 'x'.repeat(400_001)});
    await press('rider-share-data');
    expect(alert).toHaveBeenCalledWith('Your copy is too big to share from the phone. Call rider support and they will send it to you.');
    expect(share).toHaveBeenCalledTimes(1);
  });

  it('opens the privacy notice and the account deletion page in the browser, from Your data', async () => {
    await render(<YourDataScreen />, seed);
    expect(allText()).toContain('Privacy notice | Delete my account');
    await press('rider-open-privacy');
    expect(Linking.openURL).toHaveBeenCalledWith('https://craves.in/delivery-partners/privacy/en');
    await press('rider-open-delete-account');
    expect(Linking.openURL).toHaveBeenCalledWith('https://craves.in/account-deletion');
  });

  it('uploads a new photo of a document from the back camera and refreshes', async () => {
    (riderApi.uploadDocument as jest.Mock).mockResolvedValueOnce(undefined);
    (riderApi.getProfile as jest.Mock).mockResolvedValueOnce(full);
    await render(screen(), seed);
    await press('rider-upload-INSURANCE');
    expect(ImagePicker.launchCameraAsync).toHaveBeenCalledWith(expect.objectContaining({cameraType: 'back'}));
    expect(riderApi.uploadDocument).toHaveBeenCalledWith('INSURANCE', 'file:///policy.jpg');
    expect(riderApi.getProfile).toHaveBeenCalled();
  });

  it('asks for the camera, with a way to settings, when it is denied', async () => {
    (ImagePicker.requestCameraPermissionsAsync as jest.Mock).mockResolvedValueOnce({granted: false});
    const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
    await render(screen(), seed);
    await press('rider-upload-RC');
    expect(riderApi.uploadDocument).not.toHaveBeenCalled();
    expect(allText()).toContain('Allow the camera to take a photo of the document. | Open settings');
    await act(async () => tree.root.findAll(node => node.props.accessibilityLabel === 'Open settings' && typeof node.props.onPress === 'function')[0].props.onPress());
    expect(openSettings).toHaveBeenCalled();
  });

  it('says when an upload fails', async () => {
    (riderApi.uploadDocument as jest.Mock).mockRejectedValueOnce(offline());
    await render(screen(), seed);
    await press('rider-upload-RC');
    expect(allText()).toContain("Couldn't upload it. Check your internet and try again.");
  });

  it('shows a skeleton, then an error with retry, and still offers sign-out', async () => {
    await render(screen(), [[riderKeys.me, me]]);
    expect(has('rider-profile-loading')).toBe(true);
    act(() => tree.unmount());
    (riderApi.getProfile as jest.Mock).mockRejectedValueOnce(offline());
    await render(screen(), [[riderKeys.me, me]]);
    await settle();
    expect(has('rider-retry')).toBe(true);
    expect(has('rider-sign-out')).toBe(true);
  });
});

describe('Help (21)', () => {
  const week = (trips: TripEarning[]) => ({pages: [{rangeLabel: 'This week', totalPaise: 0, trips}], pageParams: [undefined]});
  const recent = [credited, {...credited, tripId: 't2', kitchenArea: 'Gachibowli', amountPaise: 7900}, held, {...credited, tripId: 't5'}];
  const questions = () => tree.root.findAll(node => node.props.accessibilityState?.expanded !== undefined && typeof node.props.onPress === 'function');
  beforeEach(() => jest.spyOn(Linking, 'openURL').mockResolvedValue(true));
  afterEach(() => jest.restoreAllMocks());

  it('offers a person to talk to, the questions and the last three trips', async () => {
    await render(<HelpScreen />, [[riderKeys.me, me], [riderKeys.earnings('week'), week(recent)]]);
    const text = allText();
    expect(text).toContain('A person answers | No bot, no ticket number you have to chase. | Call Craves ops');
    expect(text).toContain('Open while riders are online. Telugu, Hindi and English.');
    // Round 9: no WhatsApp group and no grievance card here; the grievance officer is on Terms and rate card.
    expect(text).not.toMatch(/WhatsApp|grievance/i);
    expect(has('rider-help-whatsapp')).toBe(false);
    expect(has('rider-help-grievance')).toBe(false);
    expect(text).toContain('Do I lose anything if I decline an offer? | No. Declining, or letting an offer run out, is free');
    expect(text).not.toContain('Every Monday by 3 pm');
    expect(text).toContain('21 Oct, Madhapur to Kondapur | ₹67 | 21 Oct, Gachibowli to Kondapur | ₹79 | 21 Oct, Ameerpet to Kukatpally | ₹58');
    expect(has('rider-help-trip-t5')).toBe(false);
    await press('rider-help-call');
    expect(Linking.openURL).toHaveBeenCalledWith('tel:+910000000000');
    await press('rider-help-trip-t4');
    expect(mockNavigation.navigate).toHaveBeenCalledWith('TripDetail', {tripId: 't4'});
  });

  it('opens one answer at a time and says which is expanded', async () => {
    await render(<HelpScreen />, [[riderKeys.me, me], [riderKeys.earnings('week'), week([])]]);
    expect(questions().map(node => node.props.accessibilityState.expanded)).toEqual([true, false, false, false]);
    // No waiting-pay question: waiting is never shown apart from the trip's pay.
    expect(allText()).not.toContain('waiting pay');
    await act(async () => questions()[2].props.onPress());
    expect(questions().map(node => node.props.accessibilityState.expanded)).toEqual([false, false, true, false]);
    expect(allText()).toContain('Every Monday by 3 pm');
    await act(async () => questions()[2].props.onPress());
    expect(questions().every(node => !node.props.accessibilityState.expanded)).toBe(true);
    expect(allText()).toContain('No recent trips');
  });

  it('animates only opacity and transform, natively, in 200 ms or less, unless reduce motion is on', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
    const timing = jest.spyOn(Animated, 'timing');
    await render(<HelpScreen />, [[riderKeys.me, me], [riderKeys.earnings('week'), week([])]]);
    await settle();
    timing.mockClear();
    await act(async () => questions()[1].props.onPress());
    expect(timing).toHaveBeenCalled();
    timing.mock.calls.forEach(([, config]) => {
      expect(config.useNativeDriver).toBe(true);
      expect(config.duration).toBeLessThanOrEqual(200);
    });
    act(() => tree.unmount());
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
    await render(<HelpScreen />, [[riderKeys.me, me], [riderKeys.earnings('week'), week([])]]);
    await settle();
    timing.mockClear();
    await act(async () => questions()[1].props.onPress());
    expect(timing).not.toHaveBeenCalled();
  });

  it('handles loading and errors for recent trips', async () => {
    await render(<HelpScreen />, [[riderKeys.me, me]]);
    expect(has('rider-help-loading')).toBe(true);
    act(() => tree.unmount());
    (riderApi.getEarnings as jest.Mock).mockRejectedValueOnce(offline());
    await render(<HelpScreen />, [[riderKeys.me, me]]);
    await settle();
    expect(allText()).toContain("No internet | Check mobile data or Wi-Fi. This loads when you're back online.");
    expect(has('rider-retry')).toBe(true);
  });
});

describe('The plain white screen (redesign v15, app 1.4.4)', () => {
  it('draws Help, How you get orders, Notice and Trip pay white, as Home and Profile are', async () => {
    const ground = (testID: string) =>
      StyleSheet.flatten(tree.root.findAll(node => node.props.testID === testID && node.props.style)[0].props.style).backgroundColor;
    await render(<HelpScreen />, [[riderKeys.me, me]]);
    expect(ground('rider-help')).toBe(colors.surface);
    const terms = {version: 'v1', effectiveFrom: '2026-10-20T00:00:00Z', summaryOfChanges: [], rateCardLines: [], grievanceLines: []};
    await render(<RulesScreen />, [[riderKeys.terms, terms]]);
    expect(ground('rider-rules')).toBe(colors.surface);
    await render(<NoticeScreen />, [[riderKeys.me, me]]);
    expect(ground('rider-notice')).toBe(colors.surface);
    const route = {key: 'TripDetail', name: 'TripDetail' as const, params: {tripId: 't1'}};
    await render(<TripDetailScreen route={route} navigation={mockNavigation as never} />, [[riderKeys.tripEarning('t1'), credited]]);
    expect(ground('rider-trip-detail')).toBe(colors.surface);
    expect(colors.surface).not.toBe(colors.ground);
  });
});
