// Screens 1–8 of "Rider app P1: screens to the design": every state of sign-in, account status, terms,
// phone setup, home, go online and the offer.
import React from 'react';
import {AccessibilityInfo, Alert, AppState, BackHandler, DeviceEventEmitter, Keyboard, Linking, StyleSheet, Text} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {AxiosError} from 'axios';
import {AppApiError, toAppApiError} from '../../../core/http/apiError';
import {RiderLanguageScreen} from '../../../app/rider/signIn/RiderLanguageScreen';
import {RiderOtpScreen} from '../../../app/rider/signIn/RiderOtpScreen';
import {RiderPhoneScreen} from '../../../app/rider/signIn/RiderPhoneScreen';
import * as ImagePicker from 'expo-image-picker';
import type {HomeSummary, Offer, RiderMe, RiderProfile, Terms, VehicleKind} from '../api/contract';
import {requiredDocuments} from '../domain/application';
import {riderApi} from '../api/riderApi';
import {riderDevice, type DeviceState} from '../native/riderDevice';
import {riderOnlineService} from '../native/riderOnlineService';
import {registerPhone} from '../components/RiderRuntime';
import {listenForSmsCode} from '../native/smsCode';
import {openAfterGate, RiderShellContext, takeAfterGate} from '../navigation';
import {ACCOUNT_EVENT, riderKeys} from '../state/riderQueries';
import {RiderStringsProvider} from '../strings/StringsProvider';
import {kn} from '../strings/kn';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {AccountStatusScreen} from './AccountStatusScreen';
import {GoOnlineScreen} from './GoOnlineScreen';
import {HomeScreen} from './HomeScreen';
import {OfferScreen} from './OfferScreen';
import {phoneBrand, PhoneSetupScreen} from './PhoneSetupScreen';
import {PrivacyNoticeScreen} from './PrivacyNoticeScreen';
import {TermsScreen} from './TermsScreen';
import {te} from '../strings/te';

// The stack the screen sits in: the app's has the tabs (Profile → Language); an account, terms or privacy gate's has none.
const IN_APP = ['Tabs', 'Terms', 'Rules'];
const mockStack = {routeNames: IN_APP};
const mockNavigation = {navigate: jest.fn(), goBack: jest.fn(), replace: jest.fn(), popTo: jest.fn(), isFocused: () => true, getState: () => mockStack};
const mockSession = {
  beginPhone: jest.fn(async (_phone: string) => ({autoRead: false})),
  confirmOtp: jest.fn(async (_code: string, _beforeEntry?: () => Promise<void>) => undefined),
};

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => mockNavigation,
  useIsFocused: () => true,
}));
jest.mock('../../../app/rider/useRiderSession', () => ({useRiderSession: () => mockSession}));
// The real listener, watched: demo builds send no SMS, so they never wait for one.
jest.mock('../native/smsCode', () => {
  const actual = jest.requireActual('../native/smsCode');
  return {...actual, listenForSmsCode: jest.fn(actual.listenForSmsCode)};
});
jest.mock('expo-image-picker', () => ({
  CameraType: {front: 'front', back: 'back'},
  requestCameraPermissionsAsync: jest.fn(async () => ({granted: true})),
  launchCameraAsync: jest.fn(async () => ({canceled: false, assets: [{uri: 'file:///photo.jpg'}]})),
  launchImageLibraryAsync: jest.fn(async () => ({canceled: false, assets: [{uri: 'file:///gallery.png'}]})),
}));
jest.mock('../native/riderOnlineService', () => ({
  riderOnlineService: {
    start: jest.fn(async () => undefined),
    stop: jest.fn(async () => undefined),
    testRing: jest.fn(async () => undefined),
    stopRinging: jest.fn(),
    onOfferAnswer: jest.fn(() => () => undefined),
    lastFix: () => undefined,
  },
}));
jest.mock('../native/riderDevice', () => ({
  riderDevice: {
    state: jest.fn(async () => null),
    locationGranted: jest.fn(async () => true),
    notificationsGranted: jest.fn(async () => true),
    requestLocation: jest.fn(async () => true),
    requestNotifications: jest.fn(async () => true),
    openBatterySettings: jest.fn(async () => true),
    openAutostartSettings: jest.fn(async () => true),
    openAppSettings: jest.fn(async () => true),
    openFullScreenSettings: jest.fn(async () => true),
    openOverlaySettings: jest.fn(async () => true),
    onChange: jest.fn(() => () => undefined),
    installationId: jest.fn(async () => 'android-id-1'),
    faces: jest.fn(async () => null),
  },
}));
// Live or demo per test; the rest of riderConfig as it is (a demo build).
let mockApiMode: 'mock' | 'live' = 'mock';
jest.mock('../riderConfig', () => ({
  ...jest.requireActual('../riderConfig'),
  get riderApiMode() {
    return mockApiMode;
  },
}));
jest.mock('../components/RiderRuntime', () => ({...jest.requireActual('../components/RiderRuntime'), registerPhone: jest.fn(async () => true)}));
jest.mock('../api/riderApi', () => {
  const never = () => new Promise(() => undefined);
  return {
    idempotencyKey: jest.requireActual('../api/riderApi').idempotencyKey,
    riderApi: new Proxy({}, {get: (target: Record<string, jest.Mock>, key: string) => (target[key] ??= jest.fn(never))}),
  };
});

// The first render transforms React Native and the icon font; with a cold cache (CI) that alone can pass 5 s.
jest.setTimeout(30_000);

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
const terms: Terms = {
  version: '2026-10-v1',
  effectiveFrom: '2026-10-19T12:00:00Z',
  summaryOfChanges: ['Waiting pay now starts after 6 free minutes.'],
  rateCardLines: [
    {label: 'Base pay, first 2 km of the drop', value: '₹40'},
    {label: 'Declining or missing an offer', value: 'Free'},
  ],
  grievanceLines: [{label: 'Craves rider support, every slot', value: '[OPS PHONE]'}],
  fullTextUrl: 'https://craves.in/rider-terms',
  draft: true,
};

const signOut = jest.fn(async () => undefined);
let tree: renderer.ReactTestRenderer;

async function render(node: React.ReactElement, seed: Array<[readonly unknown[], unknown]> = []) {
  const client = new QueryClient({defaultOptions: {queries: {retry: false, staleTime: Infinity}}});
  seed.forEach(([key, data]) => client.setQueryData(key, data));
  // A second render in one test must not leave the first mounted: its timers would fire after the suite ends.
  act(() => tree?.unmount());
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
/** The Pressable with this testID, whose onPress runs the component's own guards. */
const press = (testID: string) =>
  tree.root.findAll(node => node.props.testID === testID && typeof node.props.onPress === 'function')[0];
const input = (testID: string) => tree.root.findByProps({testID});
/** Lets a rejected query settle: React Query reports results on a timer. */
const flush = () =>
  act(async () => {
    await new Promise<void>(resolve => setTimeout(resolve, 10));
  });

beforeEach(() => {
  jest.clearAllMocks();
  // clearAllMocks keeps unused mock*Once values; never let one leak into the next test.
  mockSession.beginPhone.mockReset().mockResolvedValue({autoRead: false});
  mockSession.confirmOtp.mockReset().mockResolvedValue(undefined);
  mockStack.routeNames = IN_APP;
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
});

afterEach(() => {
  act(() => tree?.unmount());
  jest.useRealTimers();
});

describe('Sign in', () => {
  const phoneProps = {route: {key: 'Phone', name: 'Phone' as const, params: undefined}, navigation: mockNavigation as never};
  const otpProps = {route: {key: 'Otp', name: 'Otp' as const, params: {phone: '+919848012345'}}, navigation: mockNavigation as never};

  it('asks for a valid number, then sends the code', async () => {
    await render(<RiderPhoneScreen {...phoneProps} />);
    // One question, how the code comes and that there is no fee, the +91 field, and that a new rider starts here too.
    expect(allText()).toContain(
      'Your mobile number | We send a 6-digit code by SMS. | +91 | By continuing you agree to the rider terms. New here? The same number starts your application.',
    );
    expect(input('rider-phone-input').props.placeholder).toBe('10-digit mobile number');
    await act(async () => input('rider-phone-input').props.onChangeText('12345'));
    await act(async () => press('rider-send-code').props.onPress());
    expect(allText()).toContain('Enter a 10-digit mobile number.');
    expect(mockSession.beginPhone).not.toHaveBeenCalled();

    await act(async () => input('rider-phone-input').props.onChangeText('98480 12345'));
    await act(async () => press('rider-send-code').props.onPress());
    expect(mockSession.beginPhone).toHaveBeenCalledWith('+919848012345');
    expect(mockNavigation.navigate).toHaveBeenCalledWith('Otp', {phone: '+919848012345', autoRead: false});
  });

  it('takes a number pasted or filled in with +91, 0 or spaces, and never lets Android cut it short', async () => {
    await render(<RiderPhoneScreen {...phoneProps} />);
    expect(input('rider-phone-input').props.maxLength).toBeUndefined();
    // Shown five and five, as on the SIM's card.
    for (const typed of ['+91 98480 12345', '098480-12345', '0091 9848012345']) {
      await act(async () => input('rider-phone-input').props.onChangeText(typed));
      expect(input('rider-phone-input').props.value).toBe('98480 12345');
    }
    // An extra digit typed by mistake is ignored; the number never shifts.
    await act(async () => input('rider-phone-input').props.onChangeText('91234 567890'));
    expect(input('rider-phone-input').props.value).toBe('91234 56789');
    await act(async () => press('rider-send-code').props.onPress());
    expect(mockSession.beginPhone).toHaveBeenCalledWith('+919123456789');
  });

  it("shows the server's message when the code can't be sent", async () => {
    mockSession.beginPhone.mockRejectedValueOnce(new AppApiError('RATE_LIMITED', 'Too many tries. Wait a minute.', 429));
    await render(<RiderPhoneScreen {...phoneProps} />);
    await act(async () => input('rider-phone-input').props.onChangeText('9848012345'));
    await act(async () => press('rider-send-code').props.onPress());
    expect(allText()).toContain('Too many tries. Wait a minute.');
    expect(mockNavigation.navigate).not.toHaveBeenCalled();
  });

  it('says the code is on its way, and keeps the number as sent meanwhile', async () => {
    let sent!: (value: {autoRead: boolean}) => void;
    mockSession.beginPhone.mockImplementationOnce(() => new Promise(resolve => (sent = resolve)));
    await render(<RiderPhoneScreen {...phoneProps} />);
    await act(async () => input('rider-phone-input').props.onChangeText('9848012345'));
    // The button itself (not its wrapper's handler), which shows that it is busy.
    const button = tree.root.findAll(node => node.props.testID === 'rider-send-code' && node.props.accessibilityRole === 'button')[0];
    await act(async () => {
      button.props.onPress();
    });
    expect(allText()).toContain('Sending code…');
    expect(input('rider-phone-input').props.editable).toBe(false);
    await act(async () => sent({autoRead: false}));
    expect(mockNavigation.navigate).toHaveBeenCalledWith('Otp', {phone: '+919848012345', autoRead: false});
    expect(input('rider-phone-input').props.editable).toBe(true);
  });

  it('shows the number, checks the code as soon as 6 digits are in, and says when it is wrong', async () => {
    mockSession.confirmOtp.mockRejectedValue(new Error('WRONG_CODE'));
    await render(<RiderOtpScreen {...otpProps} />);
    // The prototype's short words: "Code from SMS", the number, and Change (TalkBack hears "Change number").
    expect(allText()).toContain('Code from SMS | +91 98480 12345 | Change');
    expect(tree.root.findByProps({testID: 'rider-change-number'}).props.accessibilityLabel).toBe('Change number');
    // No button to press: six digits are checked by themselves.
    expect(tree.root.findAll(node => node.props.testID === 'rider-verify')).toHaveLength(0);
    expect(input('rider-code-input').props.maxLength).toBeUndefined();
    await act(async () => input('rider-code-input').props.onChangeText('48 26 15'));
    expect(mockSession.confirmOtp).toHaveBeenCalledTimes(1);
    expect(mockSession.confirmOtp).toHaveBeenCalledWith('482615', expect.any(Function));
    expect(allText()).toContain('Wrong code. Try again.');
    // A wrong code is not offered again. The next key starts a new code: no six backspaces with gloves on.
    expect(tree.root.findAll(node => node.props.testID === 'rider-verify')).toHaveLength(0);
    await act(async () => input('rider-code-input').props.onChangeText('4826157'));
    expect(input('rider-code-input').props.value).toBe('7');
    expect(allText()).not.toContain('Wrong code.');
    // A corrected code is checked by itself.
    await act(async () => input('rider-code-input').props.onChangeText('482617'));
    expect(mockSession.confirmOtp).toHaveBeenLastCalledWith('482617', expect.any(Function));
    expect(mockSession.confirmOtp).toHaveBeenCalledTimes(2);
    // A whole SMS pasted: its code, not the other numbers in it.
    await act(async () => input('rider-code-input').props.onChangeText('Order 12 is on its way. Your Craves code is 482616.'));
    expect(mockSession.confirmOtp).toHaveBeenLastCalledWith('482616', expect.any(Function));
    expect(mockSession.confirmOtp).toHaveBeenCalledTimes(3);
    // Demo build: no SMS to wait for.
    expect(listenForSmsCode).not.toHaveBeenCalled();
    await act(async () => press('rider-change-number').props.onPress());
    expect(mockNavigation.goBack).toHaveBeenCalled();
  });

  it('counts down before the code can be sent again', async () => {
    jest.useFakeTimers();
    await render(<RiderOtpScreen {...otpProps} />);
    // The ring and the time left while the SMS is due; no resend yet. TalkBack hears what the screen says, and the wait.
    expect(allText()).toContain('Waiting for SMS');
    expect(allText()).toContain('0:30');
    expect(tree.root.findByProps({testID: 'rider-resend-wait'}).props.accessibilityLabel).toBe('Waiting for SMS, Resend code in 30s');
    expect(tree.root.findAll(node => node.props.testID === 'rider-resend')).toHaveLength(0);
    await act(async () => input('rider-code-input').props.onChangeText('4826'));
    for (let i = 0; i < 31; i += 1) {
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
    }
    expect(allText()).not.toContain('Waiting for SMS');
    expect(press('rider-resend').props.disabled).toBeFalsy();
    await act(async () => press('rider-resend').props.onPress());
    expect(mockSession.beginPhone).toHaveBeenCalledWith('+919848012345');
    // The old digits go, it says the new code is on its way, and the wait starts again for the new SMS.
    expect(input('rider-code-input').props.value).toBe('');
    expect(allText()).toContain('New code sent');
    expect(allText()).toContain('0:30');
    expect(tree.root.findAll(node => node.props.testID === 'rider-resend')).toHaveLength(0);
    for (let i = 0; i < 5; i += 1) {
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
    }
    expect(allText()).toContain('Waiting for SMS');
  });

  it('turns the boxes green and says the code is right, a beat before the next screen', async () => {
    jest.useFakeTimers();
    let entered = false;
    mockSession.confirmOtp.mockImplementationOnce(async (_code, beforeEntry) => {
      await beforeEntry?.();
      entered = true;
    });
    await render(<RiderOtpScreen {...otpProps} />);
    await act(async () => input('rider-code-input').props.onChangeText('123456'));
    expect(allText()).toContain('Code is right');
    expect(entered).toBe(false);
    await act(async () => {
      jest.advanceTimersByTime(700);
    });
    expect(entered).toBe(true);
  });

  it('starts with the four languages, each in its own script; a tap picks it and moves on to the number', async () => {
    jest.useFakeTimers();
    const languageProps = {route: {key: 'Language', name: 'Language' as const, params: undefined}, navigation: mockNavigation as never};
    await render(
      <RiderStringsProvider>
        <RiderLanguageScreen {...languageProps} />
      </RiderStringsProvider>,
    );
    expect(allText()).toContain('Craves Riders');
    for (const name of ['English', 'తెలుగు', 'हिन्दी', 'ಕನ್ನಡ']) {
      expect(allText()).toContain(name);
    }
    // Nothing is ticked until the rider picks.
    const tile = (code: string) => tree.root.findAll(node => node.props.testID === `rider-language-${code}` && node.props.accessibilityRole === 'radio')[0];
    for (const code of ['en', 'te', 'hi', 'kn']) {
      expect(tile(code).props.accessibilityState).toEqual({checked: false});
    }
    await act(async () => press('rider-language-te').props.onPress());
    // The tick moves at once; the number screen follows a beat later.
    expect(tile('te').props.accessibilityState).toEqual({checked: true});
    expect(mockNavigation.navigate).not.toHaveBeenCalled();
    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    expect(mockNavigation.navigate).toHaveBeenCalledWith('Phone');
  });
});

describe('Account status and the application', () => {
  const pending = {...me, status: 'PENDING' as const};
  const notRider = {...me, status: 'NOT_RIDER' as const, name: ''};
  const doc = (type: string, status: RiderProfile['documents'][number]['status'], reason?: string) => ({
    type,
    label: type,
    status,
    ...(reason ? {reason} : {}),
  });
  // Still applying: one photo sent back, one sent, the bank proof still to send, and the optional RC never sent.
  const applying: RiderProfile = {
    vehicle: {label: 'Honda Activa 6G', kind: 'PETROL', regNumberMasked: 'TS08xx4821'},
    documents: [doc('DL', 'VERIFIED'), doc('INSURANCE', 'REJECTED', 'The photo is blurry.'), doc('PAN', 'PENDING'), doc('BANK', 'MISSING')],
  };
  // Everything in, ops's turn (the bank proof was accepted early).
  const sent = (kind: VehicleKind = 'PETROL', extra: Partial<RiderProfile> = {}): RiderProfile => ({
    vehicle: {label: kind === 'PETROL' ? 'Honda Activa 6G' : 'Electric two-wheeler', kind, regNumberMasked: 'TS08xx4821'},
    documents: requiredDocuments(kind).map(type => doc(type, type === 'BANK' ? 'VERIFIED' : 'PENDING')),
    payoutAccountSubmitted: 'ra****@okaxis',
    ...extra,
  });
  const none = (testID: string) => tree.root.findAll(node => node.props.testID === testID).length === 0;
  /** Opens the photo chooser: the press waits on the dialog, so it isn't awaited. */
  const addPhoto = (type: string) =>
    act(() => {
      press(`rider-upload-${type}`).props.onPress();
    });
  /** Presses a button of the last dialog by its words (the photo chooser, the camera prompt), then lets the upload settle. */
  async function answer(text: string) {
    const calls = (Alert.alert as jest.Mock).mock.calls;
    const buttons = calls[calls.length - 1][2] as Array<{text: string; onPress?: () => void}>;
    await act(async () => buttons.find(button => button.text === text)?.onPress?.());
    await flush();
  }

  beforeEach(() => (riderApi.getProfile as jest.Mock).mockResolvedValue(applying));

  describe('a new rider applying', () => {
    it('asks for the name and age, then the vehicle, and sends the whole sign-up from the vehicle step', async () => {
      const client = await render(<AccountStatusScreen />, [[riderKeys.me, notRider]]);
      let text = allText();
      expect(text).toContain('3 steps to start | Takes about 5 minutes');
      expect(text).toContain('Joining is free. Craves never asks for a fee, deposit or kit cost.');
      expect(text).toContain('Mobile number | Done | 1 | About you | 3 left | 2 | Your vehicle | 3 left | 3 | Getting paid | 2 left');
      // Not a rider yet: GET /profile would answer 403.
      expect(riderApi.getProfile).not.toHaveBeenCalled();
      // Help calls a person.
      jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
      await act(async () => press('rider-help').props.onPress());
      expect(Linking.openURL).toHaveBeenCalledWith('tel:+910000000000');

      await act(async () => press('rider-apply-start').props.onPress());
      expect(allText()).toContain('Your full name | Use your name exactly as on your PAN card. Craves pays only into an account in this name.');
      expect(input('rider-stage-bar').props.accessibilityLabel).toBe('About you: 1 of 3');
      await act(async () => press('rider-apply-next').props.onPress());
      expect(allText()).toContain('Enter your name');
      expect(allText()).toContain('Tick this box');

      await act(async () => input('rider-join-name').props.onChangeText('  Ravi   Kumar '));
      await act(async () => press('rider-join-adult').props.onPress());
      await act(async () => press('rider-apply-next').props.onPress());
      // The sign-up takes the name together with the vehicle, so the vehicle comes next.
      expect(allText()).toContain('Your vehicle | Petrol bike or scooter | Electric bike or scooter | Read it from a photo | Number plate');
      expect(input('rider-stage-bar').props.accessibilityLabel).toBe('Your vehicle: 1 of 4');
      await act(async () => press('rider-apply-next').props.onPress());
      expect(allText()).toContain('Choose one');
      expect(allText()).toContain('Enter your number plate');
      await act(async () => input('rider-join-plate').props.onChangeText('TS 09'));
      await act(async () => press('rider-apply-next').props.onPress());
      expect(allText()).toContain('Like TS 09 EA 1234');
      expect(riderApi.signUp).not.toHaveBeenCalled();

      // Back on the three steps, what was typed is kept, and About you opens the name.
      await act(async () => press('rider-back').props.onPress());
      expect(allText()).toContain('3 steps left | About 4 minutes left');
      await act(async () => press('rider-apply-stage-you').props.onPress());
      expect(input('rider-join-name').props.value).toBe('Ravi Kumar');
      await act(async () => press('rider-apply-next').props.onPress());
      expect(input('rider-join-plate').props.value).toBe('TS 09');

      await act(async () => press('rider-join-ELECTRIC').props.onPress());
      (riderApi.signUp as jest.Mock).mockResolvedValueOnce(pending);
      (riderApi.getProfile as jest.Mock).mockResolvedValue({
        vehicle: {label: 'Electric two-wheeler', kind: 'ELECTRIC', regNumberMasked: 'TS09xx1234'},
        documents: requiredDocuments('ELECTRIC').map(type => doc(type, 'MISSING')),
      });
      await act(async () => input('rider-join-plate').props.onChangeText('ts 09-ea 1234'));
      await act(async () => press('rider-apply-next').props.onPress());
      expect(riderApi.signUp).toHaveBeenCalledWith({
        name: 'Ravi Kumar',
        language: 'en',
        vehicleKind: 'ELECTRIC',
        vehicleRegNumber: 'TS09EA1234',
        adult: true,
      });
      expect(client.getQueryData(riderKeys.me)).toMatchObject({status: 'PENDING'});
      await flush();
      // Signed up: the vehicle's papers come next, one per screen.
      text = allText();
      expect(text).toContain('Driving licence | Front side');
      // How to get it accepted the first time, in three short lines.
      expect(text).toContain('Lay it flat, in good light | All four corners in the photo, no glare or blur | The original, not a photocopy');
      expect(input('rider-stage-bar').props.accessibilityLabel).toBe('Your vehicle: 2 of 4');
      expect(press('rider-apply-later')).toBeTruthy();
    });

    it("ignores the phone's Back while the papers load after the sign-up", async () => {
      // The Back handlers this screen holds right now.
      const active = new Set<() => boolean | null | undefined>();
      const backPress = jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, listener) => {
        active.add(listener);
        return {remove: () => active.delete(listener)} as never;
      });
      const client = await render(<AccountStatusScreen />, [[riderKeys.me, notRider]]);
      // On the three steps the phone's Back is the phone's.
      expect(active.size).toBe(0);
      await act(async () => press('rider-apply-start').props.onPress());
      await act(async () => input('rider-join-name').props.onChangeText('Ravi Kumar'));
      await act(async () => press('rider-join-adult').props.onPress());
      await act(async () => press('rider-apply-next').props.onPress());
      expect(active.size).toBe(1);
      await act(async () => press('rider-join-PETROL').props.onPress());
      await act(async () => input('rider-join-plate').props.onChangeText('TS09EA1234'));
      // The papers never arrive in this test: the screen stays on loading, where Back would reopen the vehicle form.
      (riderApi.getProfile as jest.Mock).mockImplementation(() => new Promise(() => undefined));
      (riderApi.signUp as jest.Mock).mockResolvedValueOnce(pending);
      await act(async () => press('rider-apply-next').props.onPress());
      expect(client.getQueryData(riderKeys.me)).toMatchObject({status: 'PENDING'});
      expect(none('rider-application-loading')).toBe(false);
      expect(active.size).toBe(0);
      backPress.mockRestore();
    });

    it('offers no bicycle (removed in 1.3.4) and shows a phone already in use', async () => {
      await render(<AccountStatusScreen />, [[riderKeys.me, notRider]]);
      await act(async () => press('rider-apply-start').props.onPress());
      await act(async () => input('rider-join-name').props.onChangeText('Sita Devi'));
      await act(async () => press('rider-join-adult').props.onPress());
      await act(async () => press('rider-apply-next').props.onPress());
      expect(none('rider-join-BICYCLE')).toBe(true);
      await act(async () => press('rider-join-ELECTRIC').props.onPress());
      await act(async () => input('rider-join-plate').props.onChangeText('TS09EA1234'));
      (riderApi.signUp as jest.Mock).mockRejectedValueOnce(
        new AppApiError('PHONE_IN_USE', 'This number is already a Craves rider on another account. Call rider support.', 409),
      );
      await act(async () => press('rider-apply-next').props.onPress());
      expect(riderApi.signUp).toHaveBeenCalledWith({name: 'Sita Devi', language: 'en', vehicleKind: 'ELECTRIC', vehicleRegNumber: 'TS09EA1234', adult: true});
      expect(allText()).toContain('This number is already a Craves rider on another account.');
      expect(none('rider-apply-vehicle')).toBe(false);
    });

    it('signs out from the three steps, which have no way back', async () => {
      await render(<AccountStatusScreen />, [[riderKeys.me, notRider]]);
      expect(none('rider-back')).toBe(true);
      await act(async () => press('rider-sign-out').props.onPress());
      expect(signOut).toHaveBeenCalled();
    });
  });

  describe('the papers', () => {
    it('shows what is done, sent back and put off, and goes through one paper per screen', async () => {
      await render(<AccountStatusScreen />, [[riderKeys.me, pending], [riderKeys.profile, applying]]);
      let text = allText();
      expect(text).toContain('2 steps left | About 2 minutes left');
      expect(text).toContain('About you | Done');
      expect(text).toContain('Your vehicle | 1 left');
      expect(none('rider-apply-mini-DL-done')).toBe(false);
      expect(none('rider-apply-mini-INSURANCE-back')).toBe(false);
      expect(none('rider-apply-mini-RC-todo')).toBe(false);

      await act(async () => press('rider-apply-start').props.onPress());
      expect(allText()).toContain('Vehicle RC (optional) | Side with the number plate');
      expect(input('rider-stage-bar').props.accessibilityLabel).toBe('Your vehicle: 3 of 4');
      // Not with them now: the next paper; the three steps remember it.
      await act(async () => press('rider-apply-later').props.onPress());
      // Sent back: ops's reason on its own screen.
      expect(allText()).toContain('Insurance | Page with the dates | The photo is blurry.');
      await act(async () => press('rider-apply-later').props.onPress());
      text = allText();
      expect(text).toContain('2 steps left');
      expect(none('rider-apply-mini-RC-later')).toBe(false);
      expect(none('rider-apply-mini-INSURANCE-back')).toBe(false);
      // Continue skips what was put off: the payout account is next.
      await act(async () => press('rider-apply-start').props.onPress());
      expect(allText()).toContain('Where we pay you | Must be in your name');
    });

    it("marks a payout account ops set aside, and asks for it again in the rider's name", async () => {
      const returned = {...applying, payoutAccountReturned: true};
      (riderApi.getProfile as jest.Mock).mockResolvedValue(returned);
      await render(<AccountStatusScreen />, [[riderKeys.me, pending], [riderKeys.profile, returned]]);
      expect(none('rider-apply-mini-payout-back')).toBe(false);
      await act(async () => press('rider-apply-stage-pay').props.onPress());
      expect(allText()).toContain('Where we pay you | Must be in your name | Add a bank account in your name');
    });

    it('takes a paper from the camera or the gallery, says it is saved, then moves on', async () => {
      const client = await render(<AccountStatusScreen />, [[riderKeys.me, pending], [riderKeys.profile, applying]]);
      (riderApi.uploadDocument as jest.Mock).mockResolvedValue(undefined);
      const refetch = jest.spyOn(client, 'invalidateQueries');
      await act(async () => press('rider-apply-start').props.onPress());

      addPhoto('RC');
      expect(Alert.alert).toHaveBeenLastCalledWith('Vehicle RC', undefined, expect.any(Array), expect.objectContaining({cancelable: true}));
      await answer('Take a photo');
      expect(ImagePicker.launchCameraAsync).toHaveBeenCalledWith(expect.objectContaining({cameraType: 'back'}));
      expect(riderApi.uploadDocument).toHaveBeenCalledWith('RC', 'file:///photo.jpg');
      expect(refetch).toHaveBeenCalledWith({queryKey: riderKeys.profile});
      expect(allText()).toContain('Vehicle RC (optional) | Photo saved');
      // A beat later the next paper comes by itself.
      await act(async () => {
        await new Promise<void>(resolve => setTimeout(resolve, 850));
      });
      expect(allText()).toContain('Insurance | Page with the dates');

      addPhoto('INSURANCE');
      await answer('Choose from gallery');
      expect(ImagePicker.launchImageLibraryAsync).toHaveBeenCalledWith(expect.objectContaining({quality: 0.7}));
      expect(riderApi.uploadDocument).toHaveBeenLastCalledWith('INSURANCE', 'file:///gallery.png');
      // Next moves on at once: back to the steps, as the vehicle's papers end here.
      await act(async () => press('rider-apply-next').props.onPress());
      expect(allText()).toContain('2 steps left');

      // Cancel sends nothing.
      await act(async () => press('rider-apply-stage-vehicle').props.onPress());
      addPhoto('RC');
      await answer('Cancel');
      expect(riderApi.uploadDocument).toHaveBeenCalledTimes(2);
    });

    it('stays on a paper taken again: the move on waits for the new photo', async () => {
      await render(<AccountStatusScreen />, [[riderKeys.me, pending], [riderKeys.profile, applying]]);
      (riderApi.uploadDocument as jest.Mock).mockResolvedValue(undefined);
      await act(async () => press('rider-apply-start').props.onPress());
      addPhoto('RC');
      await answer('Take a photo');
      expect(allText()).toContain('Vehicle RC (optional) | Photo saved | Next | Take again');
      // Take again at once, then cancel: still on the RC, no move on.
      addPhoto('RC');
      await answer('Cancel');
      await act(async () => {
        await new Promise<void>(resolve => setTimeout(resolve, 850));
      });
      expect(allText()).toContain('Vehicle RC');
      expect(allText()).not.toContain('Insurance | Page with the dates');
    });

    it('takes the reference selfie live with the front camera, never from the gallery', async () => {
      const withSelfie = {...applying, documents: [...applying.documents, doc('SELFIE', 'MISSING')]};
      (riderApi.getProfile as jest.Mock).mockResolvedValue(withSelfie);
      await render(<AccountStatusScreen />, [[riderKeys.me, pending], [riderKeys.profile, withSelfie]]);
      await act(async () => press('rider-apply-stage-you').props.onPress());
      expect(allText()).toContain('Your photo | Face inside the oval. No helmet.');
      // The paper tips are not for a face.
      expect(allText()).not.toContain('Lay it flat');
      // Everyone has their face with them: no putting it off.
      expect(press('rider-apply-later')).toBeUndefined();
      (riderApi.uploadDocument as jest.Mock).mockResolvedValue(undefined);
      await act(async () => press('rider-upload-SELFIE').props.onPress());
      // No camera-or-gallery question: straight to the front camera.
      expect(Alert.alert).not.toHaveBeenCalled();
      expect(ImagePicker.launchCameraAsync).toHaveBeenCalledWith({cameraType: 'front', mediaTypes: ['images'], quality: 0.5});
      expect(ImagePicker.launchImageLibraryAsync).not.toHaveBeenCalled();
      // The phone looked for the face before sending (here it can't check, so the photo goes as it is).
      expect(riderDevice.faces).toHaveBeenCalledWith('file:///photo.jpg');
      expect(riderApi.uploadDocument).toHaveBeenCalledWith('SELFIE', 'file:///photo.jpg');
    });

    it('asks for the camera when it is denied, and never uploads', async () => {
      (ImagePicker.requestCameraPermissionsAsync as jest.Mock).mockResolvedValueOnce({granted: false});
      await render(<AccountStatusScreen />, [[riderKeys.me, pending], [riderKeys.profile, applying]]);
      await act(async () => press('rider-apply-start').props.onPress());
      addPhoto('RC');
      await answer('Take a photo');
      expect(Alert.alert).toHaveBeenLastCalledWith('Allow the camera to take a photo of the document.', undefined, expect.any(Array));
      expect(riderApi.uploadDocument).not.toHaveBeenCalled();
    });

    it("shows the server's message under the paper when the upload fails", async () => {
      (riderApi.uploadDocument as jest.Mock).mockRejectedValueOnce(
        new AppApiError('DOCUMENT_FILE_INVALID', 'Send a clear JPG, PNG or PDF of the document, under 10 MB.', 422),
      );
      await render(<AccountStatusScreen />, [[riderKeys.me, pending], [riderKeys.profile, applying]]);
      await act(async () => press('rider-apply-stage-vehicle').props.onPress());
      await act(async () => press('rider-apply-later').props.onPress());
      addPhoto('INSURANCE');
      await answer('Take a photo');
      expect(allText()).toContain('The photo is blurry. | Send a clear JPG, PNG or PDF of the document, under 10 MB.');
      expect(allText()).not.toContain('Photo saved');
    });

    it('offers a retry when the application cannot load', async () => {
      (riderApi.getProfile as jest.Mock).mockRejectedValueOnce(new AppApiError('HTTP_500', 'down', 500));
      await render(<AccountStatusScreen />, [[riderKeys.me, pending]]);
      await flush();
      expect(allText()).toContain("Craves isn't answering | The problem is on our side. Try again in a minute. | Try again");
      await act(async () => press('rider-retry').props.onPress());
      expect(riderApi.getProfile).toHaveBeenCalledTimes(2);
      expect(press('rider-help')).toBeTruthy();
    });

    it("goes back a screen with the phone's back button, and corrects the vehicle keeping the plate on file", async () => {
      const backPress = jest.spyOn(BackHandler, 'addEventListener');
      await render(<AccountStatusScreen />, [[riderKeys.me, pending], [riderKeys.profile, applying]]);
      await act(async () => press('rider-apply-start').props.onPress());
      const back = () => {
        const [, onBack] = backPress.mock.calls[backPress.mock.calls.length - 1];
        return (onBack as () => boolean)();
      };
      await act(async () => {
        expect(back()).toBe(true);
      });
      // The paper before: a licence ops already accepted has nothing to take again.
      expect(allText()).toContain('Driving licence | Accepted');
      expect(press('rider-upload-DL')).toBeUndefined();
      await act(async () => {
        expect(back()).toBe(true);
      });
      expect(allText()).toContain('Your vehicle');
      expect(input('rider-join-PETROL').props.selected).toBe(true);
      expect(allText()).toContain('Leave empty to keep TS08xx4821.');
      (riderApi.signUp as jest.Mock).mockResolvedValueOnce(pending);
      await act(async () => press('rider-apply-next').props.onPress());
      // No make and model sent: the one on file stays.
      expect(riderApi.signUp).toHaveBeenCalledWith({name: 'Ravi Kumar', language: 'en', vehicleKind: 'PETROL', vehicleRegNumber: '', adult: true});
      await flush();
      expect(allText()).toContain('Vehicle RC');
      backPress.mockRestore();
    });

    it('sends a new name with the vehicle on file, and warns that the payout account goes again', async () => {
      const withAccount = {...applying, payoutAccountSubmitted: 'ra****@okaxis'};
      (riderApi.getProfile as jest.Mock).mockResolvedValue(withAccount);
      await render(<AccountStatusScreen />, [[riderKeys.me, pending], [riderKeys.profile, withAccount]]);
      // A step that is done opens its first thing, to correct it.
      await act(async () => press('rider-apply-stage-you').props.onPress());
      expect(input('rider-join-name').props.value).toBe('Ravi Kumar');
      // Applied already: the age was confirmed then.
      expect(none('rider-join-adult')).toBe(true);
      // The same name sends nothing: back to the steps, nothing left in this one.
      await act(async () => press('rider-apply-next').props.onPress());
      expect(riderApi.signUp).not.toHaveBeenCalled();
      expect(allText()).toContain('2 steps left');

      await act(async () => press('rider-apply-stage-you').props.onPress());
      await act(async () => input('rider-join-name').props.onChangeText('Ravi Kumar Reddy'));
      expect(allText()).toContain('Your payout account is in your old name. After you save, send it again in the new name.');
      await act(async () => press('rider-apply-next').props.onPress());
      expect(allText()).toContain('Your vehicle');
      (riderApi.signUp as jest.Mock).mockResolvedValueOnce({...pending, name: 'Ravi Kumar Reddy'});
      await act(async () => press('rider-apply-next').props.onPress());
      expect(riderApi.signUp).toHaveBeenCalledWith({name: 'Ravi Kumar Reddy', language: 'en', vehicleKind: 'PETROL', vehicleRegNumber: '', adult: true});
    });
  });

  describe('the payout account', () => {
    const photosIn = () => sent('PETROL', {payoutAccountSubmitted: undefined});

    it('shows the bank account back with the name, and sending it completes the application', async () => {
      (riderApi.getProfile as jest.Mock).mockResolvedValue(photosIn());
      await render(<AccountStatusScreen />, [[riderKeys.me, pending], [riderKeys.profile, photosIn()]]);
      expect(allText()).toContain('1 step left');
      await act(async () => press('rider-apply-start').props.onPress());
      expect(allText()).toContain('Where we pay you | Must be in your name');
      expect(input('rider-stage-bar').props.accessibilityLabel).toBe('Getting paid: 1 of 2');
      // A bank account only: there is no UPI to choose.
      expect(tree.root.findAll(node => String(node.props.testID).startsWith('rider-payout-method'))).toHaveLength(0);

      await act(async () => input('rider-payout-account-number').props.onChangeText('123456789012'));
      await act(async () => input('rider-payout-account-again').props.onChangeText('123456789012'));
      await act(async () => input('rider-payout-ifsc').props.onChangeText('HDFC0001234'));
      await act(async () => press('rider-apply-next').props.onPress());
      // Shown back, with the name it must be in, before it goes.
      expect(allText()).toContain('Is this your account? | Account ending 9012 | RAVI KUMAR');
      await act(async () => press('rider-payout-no').props.onPress());
      expect(allText()).not.toContain('Is this your account?');
      expect(riderApi.submitPayoutAccount).not.toHaveBeenCalled();

      await act(async () => press('rider-apply-next').props.onPress());
      (riderApi.submitPayoutAccount as jest.Mock).mockResolvedValueOnce(undefined);
      (riderApi.getProfile as jest.Mock).mockResolvedValue(sent());
      await act(async () => press('rider-payout-yes').props.onPress());
      expect(riderApi.submitPayoutAccount).toHaveBeenCalledWith({method: 'BANK', holderName: 'Ravi Kumar', accountNumber: '123456789012', ifsc: 'HDFC0001234'});
      await flush();
      expect(allText()).toContain('Application sent | A person at Craves checks each document, usually within a day. The result shows here.');
    });

    it('checks a bank account typed twice and its IFSC, and says why the server refused it', async () => {
      (riderApi.getProfile as jest.Mock).mockResolvedValue(photosIn());
      await render(<AccountStatusScreen />, [[riderKeys.me, pending], [riderKeys.profile, photosIn()]]);
      await act(async () => press('rider-apply-start').props.onPress());
      await act(async () => press('rider-apply-next').props.onPress());
      expect(allText()).toContain('Enter your account number');
      expect(allText()).toContain('Enter the IFSC code');

      await act(async () => input('rider-payout-account-number').props.onChangeText('12345 678901'));
      await act(async () => input('rider-payout-account-again').props.onChangeText('12345678900'));
      await act(async () => input('rider-payout-ifsc').props.onChangeText('hdfc1234'));
      await act(async () => press('rider-apply-next').props.onPress());
      expect(allText()).toContain('Does not match. Type it again.');
      expect(allText()).toContain('Like HDFC0001234');

      await act(async () => input('rider-payout-account-again').props.onChangeText('12345678901'));
      await act(async () => input('rider-payout-ifsc').props.onChangeText('hdfc0001234'));
      await act(async () => press('rider-apply-next').props.onPress());
      expect(allText()).toContain('Is this your account? | Account ending 8901 | RAVI KUMAR');
      (riderApi.submitPayoutAccount as jest.Mock).mockRejectedValueOnce(
        new AppApiError('PAYOUT_INVALID', 'This account could not be checked. Try another.', 422),
      );
      await act(async () => press('rider-payout-yes').props.onPress());
      expect(riderApi.submitPayoutAccount).toHaveBeenCalledWith({method: 'BANK', holderName: 'Ravi Kumar', accountNumber: '12345678901', ifsc: 'HDFC0001234'});
      expect(allText()).not.toContain('Is this your account?');
      expect(allText()).toContain('This account could not be checked. Try another.');
    });
  });

  describe('sent: ops checks it', () => {
    it('says it went and when ops answers, asks again when the rider comes back, and has nothing to upload', async () => {
      // The test preset's AppState is a jest mock; spying on it and restoring would drop its implementation.
      const appState = AppState.addEventListener as jest.Mock;
      (riderApi.getMe as jest.Mock).mockResolvedValue(pending);
      (riderApi.getProfile as jest.Mock).mockResolvedValue(sent());
      const client = await render(<AccountStatusScreen />, [[riderKeys.me, pending], [riderKeys.profile, sent()]]);
      const text = allText();
      expect(text).toContain('Application sent | A person at Craves checks each document, usually within a day. The result shows here.');
      // Nothing to upload: the answer comes here by itself. Meanwhile the rate card is one tap away.
      expect(text).toContain('While you wait: read the rate card, so you can go online the moment you are approved. | Read the rate card');
      await act(async () => press('rider-application-rate-card').props.onPress());
      expect(mockNavigation.navigate).toHaveBeenCalledWith('Terms', {mode: 'view'});
      expect(tree.root.findAll(node => String(node.props.testID).startsWith('rider-upload-'))).toHaveLength(0);
      expect(text).not.toContain('Your details');

      const refetch = jest.spyOn(client, 'invalidateQueries');
      await act(async () => press('rider-application-check').props.onPress());
      expect(refetch).toHaveBeenCalledWith({queryKey: riderKeys.me});
      expect(refetch).toHaveBeenCalledWith({queryKey: riderKeys.profile});
      // A check that finds nothing new still says it looked.
      expect(allText()).toContain("Still checking. We'll tell you.");
      // One that couldn't look says why, never that nothing changed.
      (riderApi.getProfile as jest.Mock).mockRejectedValueOnce(new AppApiError('NETWORK_ERROR', 'No internet'));
      await act(async () => press('rider-application-check').props.onPress());
      expect(allText()).toContain('No internet. Check your connection and try again.');
      expect(allText()).not.toContain('Still checking');
      refetch.mockClear();
      const [, onChange] = appState.mock.calls.find(([event]) => event === 'change')!;
      await act(async () => (onChange as (state: string) => void)('active'));
      expect(refetch).toHaveBeenCalledWith({queryKey: riderKeys.me});
      // Ops's decision arrives as a push: the app asks at once, not at its next check.
      refetch.mockClear();
      await act(async () => {
        DeviceEventEmitter.emit(ACCOUNT_EVENT);
      });
      expect(refetch).toHaveBeenCalledWith({queryKey: riderKeys.me});

      await act(async () => press('rider-sign-out').props.onPress());
      expect(signOut).toHaveBeenCalled();
    });

    it('asks again every 15 seconds while ops checks, and stops listening once the screen closes', async () => {
      jest.useFakeTimers();
      const client = await render(<AccountStatusScreen />, [[riderKeys.me, pending], [riderKeys.profile, sent()]]);
      const refetch = jest.spyOn(client, 'invalidateQueries');
      await act(async () => {
        jest.advanceTimersByTime(15_000);
      });
      expect(refetch).toHaveBeenCalledWith({queryKey: riderKeys.me});
      refetch.mockClear();
      act(() => tree.unmount());
      await act(async () => {
        DeviceEventEmitter.emit(ACCOUNT_EVENT);
        jest.advanceTimersByTime(15_000);
      });
      expect(refetch).not.toHaveBeenCalled();
    });

    it('registers the phone the rider applied on, so the decision reaches it (live builds only)', async () => {
      mockApiMode = 'live';
      try {
        await render(<AccountStatusScreen />, [[riderKeys.me, pending], [riderKeys.profile, sent()]]);
        await flush();
        expect(registerPhone).toHaveBeenCalledTimes(1);
      } finally {
        mockApiMode = 'mock';
      }
      (registerPhone as jest.Mock).mockClear();
      await render(<AccountStatusScreen />, [[riderKeys.me, pending], [riderKeys.profile, sent()]]);
      await flush();
      expect(registerPhone).not.toHaveBeenCalled();
    });

    it('asks for notifications while ops checks, so the decision reaches a closed app', async () => {
      (riderDevice.notificationsGranted as jest.Mock).mockResolvedValueOnce(false);
      (riderDevice.requestNotifications as jest.Mock).mockResolvedValueOnce(true);
      await render(<AccountStatusScreen />, [[riderKeys.me, pending], [riderKeys.profile, sent()]]);
      await flush();
      // Why, then the button.
      expect(allText()).toContain(
        "Turn on notifications and we'll tell you the moment ops decides, even with the app closed. | Turn on notifications",
      );
      await act(async () => press('rider-application-notify-on').props.onPress());
      expect(riderDevice.requestNotifications).toHaveBeenCalled();
      expect(riderDevice.openAppSettings).not.toHaveBeenCalled();
      expect(allText()).not.toContain('Turn on notifications');
      // Refused for good: only the app's settings can turn them on.
      (riderDevice.notificationsGranted as jest.Mock).mockResolvedValueOnce(false);
      (riderDevice.requestNotifications as jest.Mock).mockResolvedValueOnce(false);
      await render(<AccountStatusScreen />, [[riderKeys.me, pending], [riderKeys.profile, sent()]]);
      await flush();
      await act(async () => press('rider-application-notify-on').props.onPress());
      expect(riderDevice.openAppSettings).toHaveBeenCalled();
      // Already on: nothing to ask.
      await render(<AccountStatusScreen />, [[riderKeys.me, pending], [riderKeys.profile, sent()]]);
      await flush();
      expect(allText()).not.toContain('Turn on notifications');
    });

    it('drops the pinned footer while the keyboard is up, so the forms keep the room', async () => {
      const listeners: Record<string, () => void> = {};
      const keyboard = jest.spyOn(Keyboard, 'addListener').mockImplementation((event, listener) => {
        listeners[event] = listener as () => void;
        return {remove: jest.fn()} as never;
      });
      await render(<AccountStatusScreen />, [[riderKeys.me, pending], [riderKeys.profile, sent()]]);
      expect(press('rider-application-check')).toBeTruthy();
      // async act: the footer's buttons, mounted again, read the reduce-motion setting inside it.
      await act(async () => listeners.keyboardDidShow());
      expect(press('rider-application-check')).toBeUndefined();
      await act(async () => listeners.keyboardDidHide());
      expect(press('rider-application-check')).toBeTruthy();
      keyboard.mockRestore();
    });

    describe('correcting the details', () => {
      const signedUp: RiderMe = {...pending, name: 'K Gopi'};

      it('changes them, warning that a new name means sending the payout account again', async () => {
        // A bicycle sign-up from before 1.3.4: the server still sends the kind, the app reads it as no choice made.
        const bicycle: RiderProfile = {
          vehicle: {label: 'Bicycle', kind: 'BICYCLE'},
          documents: ['PAN', 'BANK', 'SELFIE'].map(type => doc(type, type === 'BANK' ? 'VERIFIED' : 'PENDING')),
          payoutAccountSubmitted: '90****@axl',
        };
        const client = await render(<AccountStatusScreen />, [[riderKeys.me, signedUp], [riderKeys.profile, bicycle]]);
        // Out of the way until asked for.
        await act(async () => press('rider-application-change').props.onPress());
        expect(allText()).toContain('Your details | Name | K Gopi | App language | English | Vehicle | Bicycle');
        expect(allText()).not.toContain('Number plate |');

        await act(async () => press('rider-details-change').props.onPress());
        expect(input('rider-join-name').props.value).toBe('K Gopi');
        expect(none('rider-join-adult')).toBe(true);
        expect(none('rider-join-resend-payout')).toBe(true);
        await act(async () => input('rider-join-name').props.onChangeText('Kancharla Gopi Nishanth'));
        expect(allText()).toContain('Your payout account is in your old name. After you save, send it again in the new name.');

        // A bicycle had no plate, so a scooter needs one; neither form offers the bicycle again.
        expect(none('rider-join-BICYCLE')).toBe(true);
        await act(async () => press('rider-join-ELECTRIC').props.onPress());
        await act(async () => press('rider-join-submit').props.onPress());
        expect(allText()).toContain('Enter the number plate as on your RC, like TS09EA1234.');
        expect(riderApi.signUp).not.toHaveBeenCalled();

        (riderApi.signUp as jest.Mock).mockResolvedValueOnce({...signedUp, name: 'Kancharla Gopi Nishanth'});
        // The server set the old-name account aside, so it comes back to the rider.
        (riderApi.getProfile as jest.Mock).mockResolvedValue(sent('ELECTRIC', {payoutAccountSubmitted: undefined, payoutAccountReturned: true}));
        await act(async () => input('rider-join-plate').props.onChangeText('ts 08 ab 4821'));
        await act(async () => press('rider-join-submit').props.onPress());
        expect(riderApi.signUp).toHaveBeenCalledWith({
          name: 'Kancharla Gopi Nishanth',
          language: 'en',
          vehicleKind: 'ELECTRIC',
          vehicleRegNumber: 'TS08AB4821',
          adult: true,
        });
        expect(client.getQueryData(riderKeys.me)).toMatchObject({name: 'Kancharla Gopi Nishanth'});
        await flush();
        expect(allText()).toContain(
          'Fix 1 thing to go on | Ops checked your application and needs these again. Everything else is fine. | Bank account | Add a bank account in your name',
        );
        // Sent again in the new name: it is shown back with that name.
        await act(async () => press('rider-fix-payout').props.onPress());
        await act(async () => input('rider-payout-account-number').props.onChangeText('123456789012'));
        await act(async () => input('rider-payout-account-again').props.onChangeText('123456789012'));
        await act(async () => input('rider-payout-ifsc').props.onChangeText('HDFC0001234'));
        await act(async () => press('rider-apply-next').props.onPress());
        expect(allText()).toContain('Account ending 9012 | KANCHARLA GOPI NISHANTH');
      });

      it('keeps the plate on file when it is left empty, and Cancel sends nothing', async () => {
        await render(<AccountStatusScreen />, [[riderKeys.me, signedUp], [riderKeys.profile, sent()]]);
        await act(async () => press('rider-application-change').props.onPress());
        expect(allText()).toContain('Vehicle | Honda Activa 6G | Number plate | TS08xx4821');
        // The label keeps its own width and the value wraps in the rest, so a long name never squeezes "Name" to a sliver.
        const [label, value] = ['Name', 'K Gopi'].map(words =>
          StyleSheet.flatten(tree.root.findAllByType(Text).find(node => node.props.children === words)?.props.style),
        );
        expect(label).toMatchObject({maxWidth: '50%'});
        expect(label.flex).toBeUndefined();
        expect(value).toMatchObject({flex: 1, textAlign: 'right'});

        await act(async () => press('rider-details-change').props.onPress());
        expect(input('rider-join-PETROL').props.selected).toBe(true);
        expect(input('rider-join-plate').props.helperText).toBe('Leave empty to keep TS08xx4821.');
        await act(async () => press('rider-join-cancel').props.onPress());
        expect(none('rider-join-name')).toBe(true);
        expect(riderApi.signUp).not.toHaveBeenCalled();

        (riderApi.signUp as jest.Mock).mockResolvedValueOnce(signedUp);
        await act(async () => press('rider-details-change').props.onPress());
        await act(async () => press('rider-join-submit').props.onPress());
        expect(riderApi.signUp).toHaveBeenCalledWith({
          name: 'K Gopi',
          language: 'en',
          vehicleKind: 'PETROL',
          vehicleRegNumber: '',
          vehicleModel: 'Honda Activa 6G',
          adult: true,
        });
      });

      it("shows the server's words when ops already checked a document or account in the old name", async () => {
        await render(<AccountStatusScreen />, [[riderKeys.me, signedUp], [riderKeys.profile, sent()]]);
        await act(async () => press('rider-application-change').props.onPress());
        (riderApi.signUp as jest.Mock).mockRejectedValueOnce(
          new AppApiError('NAME_LOCKED', 'Ops has already checked your documents or payout account in this name. Call rider support to change it.', 422),
        );
        await act(async () => press('rider-details-change').props.onPress());
        await act(async () => input('rider-join-name').props.onChangeText('Ravi Kumar'));
        await act(async () => press('rider-join-submit').props.onPress());
        expect(allText()).toContain('Ops has already checked your documents or payout account in this name.');
        expect(input('rider-join-name').props.value).toBe('Ravi Kumar');
      });

      it("shows the server's words when ops already accepted the RC for this vehicle", async () => {
        await render(<AccountStatusScreen />, [[riderKeys.me, signedUp], [riderKeys.profile, sent()]]);
        await act(async () => press('rider-application-change').props.onPress());
        (riderApi.signUp as jest.Mock).mockRejectedValueOnce(
          new AppApiError('VEHICLE_LOCKED', 'Ops has already accepted your RC for this vehicle. Call rider support to change it.', 422),
        );
        await act(async () => press('rider-details-change').props.onPress());
        await act(async () => press('rider-join-ELECTRIC').props.onPress());
        await act(async () => press('rider-join-submit').props.onPress());
        expect(riderApi.signUp).toHaveBeenCalledWith(expect.objectContaining({vehicleKind: 'ELECTRIC', vehicleRegNumber: ''}));
        expect(allText()).toContain('Ops has already accepted your RC for this vehicle. Call rider support to change it.');
        // The form stays open with the rider's choice, so they can put it back or call support.
        expect(input('rider-join-ELECTRIC').props.selected).toBe(true);
      });
    });
  });

  describe('fixes asked', () => {
    const fixes: RiderProfile = {
      ...sent(),
      documents: requiredDocuments('PETROL').map(type =>
        type === 'DL' ? doc(type, 'REJECTED', 'The photo is blurry. Take it again in good light.') : doc(type, 'VERIFIED'),
      ),
      payoutAccountSubmitted: undefined,
      payoutAccountReturned: true,
    };

    it('lists only what ops sent back, with the reason, and says when a fix went', async () => {
      (riderApi.getProfile as jest.Mock).mockResolvedValue(fixes);
      await render(<AccountStatusScreen />, [[riderKeys.me, pending], [riderKeys.profile, fixes]]);
      const text = allText();
      expect(text).toContain('Fix 2 things to go on');
      expect(text).toContain('Driving licence | The photo is blurry. Take it again in good light.');
      expect(text).not.toContain('Vehicle RC');
      expect(text).toContain('Bank account | Add a bank account in your name');

      (riderApi.uploadDocument as jest.Mock).mockResolvedValueOnce(undefined);
      addPhoto('DL');
      await answer('Take a photo');
      expect(riderApi.uploadDocument).toHaveBeenCalledWith('DL', 'file:///photo.jpg');
      expect(allText()).toContain('Sent. Ops checks it again.');
    });

    it('says why a fix could not go, under that paper, and sends one photo at a time', async () => {
      (riderApi.getProfile as jest.Mock).mockResolvedValue(fixes);
      (riderApi.uploadDocument as jest.Mock).mockRejectedValueOnce(
        new AppApiError('DOCUMENT_FILE_INVALID', 'Send a clear JPG, PNG or PDF of the document, under 10 MB.', 422),
      );
      await render(<AccountStatusScreen />, [[riderKeys.me, pending], [riderKeys.profile, fixes]]);
      addPhoto('DL');
      // A second tap while the first photo is open does nothing.
      addPhoto('DL');
      expect(Alert.alert).toHaveBeenCalledTimes(1);
      await answer('Take a photo');
      expect(allText()).toContain('Send a clear JPG, PNG or PDF of the document, under 10 MB.');
      expect(allText()).not.toContain('Sent. Ops checks it again.');
    });

    it('says the application went again once the last fix is in', async () => {
      const payoutOnly = {...fixes, documents: requiredDocuments('PETROL').map(type => doc(type, 'VERIFIED'))};
      (riderApi.getProfile as jest.Mock).mockResolvedValue(payoutOnly);
      await render(<AccountStatusScreen />, [[riderKeys.me, pending], [riderKeys.profile, payoutOnly]]);
      expect(allText()).toContain('Fix 1 thing to go on');
      // The main button opens the payout account, which says why it is back.
      await act(async () => press('rider-fix-first').props.onPress());
      expect(allText()).toContain('Where we pay you | Must be in your name | Add a bank account in your name');
      await act(async () => input('rider-payout-account-number').props.onChangeText('123456789012'));
      await act(async () => input('rider-payout-account-again').props.onChangeText('123456789012'));
      await act(async () => input('rider-payout-ifsc').props.onChangeText('HDFC0001234'));
      await act(async () => press('rider-apply-next').props.onPress());
      (riderApi.submitPayoutAccount as jest.Mock).mockResolvedValueOnce(undefined);
      (riderApi.getProfile as jest.Mock).mockResolvedValue(sent());
      await act(async () => press('rider-payout-yes').props.onPress());
      await flush();
      expect(allText()).toContain('Application sent | Sent again. Ops checks it next, usually within a day.');

      // Ops asks for something again: a new round starts without the note that the last fix went.
      (riderApi.getMe as jest.Mock).mockResolvedValue(pending);
      (riderApi.getProfile as jest.Mock).mockResolvedValue(fixes);
      await act(async () => press('rider-application-check').props.onPress());
      await flush();
      expect(allText()).toContain('Fix 2 things to go on');
      expect(allText()).not.toContain('Sent. Ops checks it again.');
    });
  });

  describe('after the application', () => {
    it('tells an approved rider that pay rates come next, and asks again', async () => {
      (riderApi.getMe as jest.Mock).mockResolvedValue({...me, termsVersion: ''});
      await render(<AccountStatusScreen />, [[riderKeys.me, {...me, termsVersion: ''}]]);
      const text = allText();
      expect(text).toContain('Pay rates are on the way');
      expect(text).toContain("Application sent | You're approved | 3 | Pay rates for your area");
      expect(text).not.toContain('Checked at');
      await act(async () => press('rider-account-check-again').props.onPress());
      expect(riderApi.getMe).toHaveBeenCalled();
      expect(allText()).toMatch(/Checked at \d{1,2}:\d\d [ap]m\. No pay rates yet\./);
      (riderApi.getMe as jest.Mock).mockRejectedValueOnce(new AppApiError('HTTP_503', 'down', 503));
      await act(async () => press('rider-account-check-again').props.onPress());
      expect(allText()).toContain("Craves isn't answering right now. Try again in a minute.");
      expect(allText()).not.toContain('Checked at');
    });

    it('explains a paused account with the reason and how to appeal', async () => {
      await render(<AccountStatusScreen />, [
        [riderKeys.me, {...me, status: 'SUSPENDED', statusReason: 'A safety report is being reviewed.'}],
      ]);
      const text = allText();
      expect(text).toContain('Your account is paused');
      expect(text).toContain('A safety report is being reviewed.');
      expect(text).toContain('Disagree?');
      expect(text).not.toContain('Apply to ride');
    });

    it('asks for an update when the app is too old, with the download one tap away', async () => {
      await render(<AccountStatusScreen />, [[riderKeys.me, {...me, minAppVersion: '9.0.0'}]]);
      expect(allText()).toContain('Please update the app before your next shift | You have version');
      expect(allText()).toContain('Version 9.0.0 or newer is needed to go online');
      expect(allText()).not.toContain('Disagree?');
      jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
      await act(async () => press('rider-update-now').props.onPress());
      expect(Linking.openURL).toHaveBeenCalledWith('https://play.google.com/store/apps/details?id=com.cravesapp.rider');
    });
  });
});

describe('Terms', () => {
  const props = (mode: 'accept' | 'view') => ({
    route: {key: 'Terms', name: 'Terms' as const, params: {mode}},
    navigation: mockNavigation as never,
  });
  const firstTime = {...me, termsVersion: '2026-10-v1', acceptedTermsVersion: undefined};

  it('opens the first terms on "You\'re approved", shows them on Read pay terms, then accepts that version', async () => {
    const client = await render(<TermsScreen {...props('accept')} />, [[riderKeys.terms, terms], [riderKeys.me, firstTime]]);
    // A first acceptance comes right after approval: say so, and that this is the last step.
    expect(allText()).toContain("You're approved | One last step before your first order: read how you are paid, then accept.");
    expect(allText()).toContain('Read pay terms | Accept and start');
    expect(allText()).not.toContain('Base pay');
    await act(async () => press('rider-terms-read').props.onPress());
    const text = allText();
    expect(text).toContain('Version 2026-10-v1, in force from 19 Oct');
    expect(text).toContain('Draft pricing, not final');
    expect(text).toContain('Base pay, first 2 km of the drop | ₹40');
    expect(text).toContain('at least 14 days before it starts');
    expect(text).toContain("How you're paid");
    expect(text).toContain('Complaints and appeals');
    expect(text).not.toContain('What changed');
    expect(text).toContain('Accept and start');
    (riderApi.acceptTerms as jest.Mock).mockResolvedValueOnce(undefined);
    const refetch = jest.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
    await act(async () => press('rider-terms-accept').props.onPress());
    expect(riderApi.acceptTerms).toHaveBeenCalledWith('2026-10-v1');
    expect(refetch).toHaveBeenCalledWith({queryKey: riderKeys.me});
    // The first terms let the rider in: phone setup opens next, once.
    expect(takeAfterGate()).toBe('PhoneSetup');
    expect(takeAfterGate()).toBeNull();
  });

  it('accepts the first terms straight from the approved screen too', async () => {
    (riderApi.acceptTerms as jest.Mock).mockResolvedValueOnce(undefined);
    await render(<TermsScreen {...props('accept')} />, [[riderKeys.terms, terms], [riderKeys.me, firstTime]]);
    await act(async () => press('rider-terms-accept').props.onPress());
    expect(riderApi.acceptTerms).toHaveBeenCalledWith('2026-10-v1');
    expect(takeAfterGate()).toBe('PhoneSetup');
  });

  it('sends a rider who accepted changed terms straight back to work', async () => {
    (riderApi.acceptTerms as jest.Mock).mockResolvedValueOnce(undefined);
    await render(<TermsScreen {...props('accept')} />, [[riderKeys.terms, terms], [riderKeys.me, me]]);
    await act(async () => press('rider-terms-accept').props.onPress());
    expect(riderApi.acceptTerms).toHaveBeenCalled();
    expect(takeAfterGate()).toBeNull();
  });

  it('shows what changed to a rider who accepted an older version', async () => {
    await render(<TermsScreen {...props('accept')} />, [[riderKeys.terms, {...terms, draft: false}], [riderKeys.me, me]]);
    expect(allText()).toContain('What changed | Waiting pay now starts after 6 free minutes.');
    expect(allText()).not.toContain('Draft pricing, not final');
    expect(allText()).not.toContain("You're approved");
  });

  it('shows the upcoming terms in their own card, and nothing when there are none', async () => {
    const upcoming = {
      version: '2026-11-v1',
      effectiveFrom: '2026-11-05T12:00:00Z',
      summaryOfChanges: ['Each drop km after 2 km pays ₹10.'],
      rateCardLines: [{label: 'Each drop km after 2 km', value: '₹10'}],
    };
    await render(<TermsScreen {...props('view')} />, [[riderKeys.terms, {...terms, upcoming}], [riderKeys.me, me]]);
    expect(allText()).toContain('New terms from 5 Nov');
    expect(allText()).toContain('Each drop km after 2 km pays ₹10.');
    expect(allText()).toContain('Each drop km after 2 km | ₹10');
    await render(<TermsScreen {...props('view')} />, [[riderKeys.terms, terms], [riderKeys.me, me]]);
    expect(allText()).not.toContain('New terms from');
    expect(allText()).not.toContain('How you get orders');
  });

  it('says how orders are offered, and how they will be when that changes', async () => {
    const today = {offersAtOnce: 3, offerRounds: 1, offerSeconds: 40, radiusM: 5000, fairBandM: 0};
    const fair = {offersAtOnce: 1, offerRounds: 3, offerSeconds: 30, radiusM: 5000, fairBandM: 1500};
    const upcoming = {version: '2026-10-v1', effectiveFrom: '2026-11-05T12:00:00Z', summaryOfChanges: [], rateCardLines: [], offerRules: fair};
    await render(<TermsScreen {...props('view')} />, [[riderKeys.terms, {...terms, offerRules: today, upcoming}], [riderKeys.me, me]]);
    expect(allText()).toContain('How you get orders | Each order goes to 3 riders at once.');
    expect(allText()).toContain('Your acceptance rate and ratings never decide who gets an order.');
    expect(allText()).toContain('How you get orders then | Each order goes to one rider at a time. You get 30 seconds to decide.');
    // The same rules then: nothing new to read.
    await render(<TermsScreen {...props('view')} />, [[riderKeys.terms, {...terms, offerRules: today, upcoming: {...upcoming, offerRules: today}}], [riderKeys.me, me]]);
    expect(allText()).toContain('How you get orders |');
    expect(allText()).not.toContain('How you get orders then');
  });

  it("says why accepting failed and reloads the terms", async () => {
    (riderApi.acceptTerms as jest.Mock).mockRejectedValueOnce(new AppApiError('TERMS_CHANGED', 'The terms changed again.', 409));
    const client = await render(<TermsScreen {...props('accept')} />, [[riderKeys.terms, terms], [riderKeys.me, firstTime]]);
    const refetch = jest.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
    await act(async () => press('rider-terms-accept').props.onPress());
    expect(Alert.alert).toHaveBeenCalledWith('The terms changed again.');
    expect(refetch).toHaveBeenCalledWith({queryKey: riderKeys.terms});
  });

  it('only reads in view mode, with the way back to Profile; accepting, it is the only screen', async () => {
    await render(<TermsScreen {...props('view')} />, [[riderKeys.terms, terms], [riderKeys.me, me]]);
    expect(press('rider-terms-accept')).toBeUndefined();
    expect(press('rider-terms-full')).toBeTruthy();
    await act(async () => press('rider-back').props.onPress());
    expect(mockNavigation.goBack).toHaveBeenCalled();
    await render(<TermsScreen {...props('accept')} />, [[riderKeys.terms, terms], [riderKeys.me, me]]);
    expect(press('rider-terms-accept')).toBeTruthy();
    expect(press('rider-back')).toBeUndefined();
  });

  it('switches the app language from the chips on terms to accept and on the gates, and leaves it to Profile in the app', async () => {
    // The Pressable inside the chip, which carries what TalkBack reads.
    const chip = (code: string) =>
      tree.root.findAll(node => node.props.testID === `rider-language-${code}` && node.props.accessibilityState)[0];
    // Read from Profile: Profile → Language switches it, so no chips here.
    await render(<TermsScreen {...props('view')} />, [[riderKeys.terms, terms], [riderKeys.me, me]]);
    expect(chip('en')).toBeUndefined();
    // Read from the account or privacy gate: no tabs, so no Profile; the chips stay.
    mockStack.routeNames = ['Privacy', 'Sos', 'Terms', 'Rules'];
    await render(<TermsScreen {...props('view')} />, [[riderKeys.terms, terms], [riderKeys.me, me]]);
    expect(chip('en').props.accessibilityState).toEqual({checked: true});
    // Terms to accept always have them.
    mockStack.routeNames = IN_APP;
    await render(
      <RiderStringsProvider>
        <TermsScreen {...props('accept')} />
      </RiderStringsProvider>,
      [[riderKeys.terms, terms], [riderKeys.me, me]],
    );
    expect(chip('en').props.accessibilityState).toEqual({checked: true});
    expect(allText()).toContain('తెలుగు | हिन्दी | ಕನ್ನಡ');
    await act(async () => chip('te').props.onPress());
    expect(chip('te').props.accessibilityState).toEqual({checked: true});
    expect(chip('en').props.accessibilityState).toEqual({checked: false});
    // The screen now reads in Telugu.
    expect(allText()).toContain(te.terms.title);
  });

  it('offers a retry when the terms cannot load', async () => {
    (riderApi.getTerms as jest.Mock).mockRejectedValueOnce(new AppApiError('HTTP_500', 'down', 500)).mockResolvedValueOnce(terms);
    await render(<TermsScreen {...props('accept')} />, [[riderKeys.me, firstTime]]);
    await flush();
    expect(allText()).toContain("Craves isn't answering | The problem is on our side. Try again in a minute. | Try again");
    // Nothing to accept until the terms are here.
    expect(press('rider-terms-accept').props.disabled).toBe(true);
    await act(async () => press('rider-retry').props.onPress());
    await flush();
    expect(press('rider-terms-accept').props.disabled).toBe(false);
  });
});

describe('Privacy notice (P2-09)', () => {
  const privacyNotice = {version: '2027-05-v1', url: 'https://craves.in/riders/privacy/{language}', accepted: false};
  beforeEach(() => jest.spyOn(Linking, 'openURL').mockResolvedValue(true));

  it('opens the text in the language on screen, then accepts that version', async () => {
    const client = await render(<PrivacyNoticeScreen />, [[riderKeys.me, {...me, status: 'PENDING', privacyNotice}]]);
    // What Craves uses and why, in four short rows, and that customers never see the papers; the lawyer's full text is
    // one tap away. Help calls rider support.
    expect(allText()).toContain(
      'Your privacy | What Craves uses, and why | Mobile number | To sign you in and call you | Documents and selfies | A person at Craves checks it is you | Location | Only while you are online | Bank account | To pay you | Your documents and photos stay with Craves. Customers never see them.',
    );
    expect(allText()).toContain('Read full notice | I agree');
    expect(tree.root.findAll(node => node.props.testID === 'rider-help' && typeof node.props.onPress === 'function')).toHaveLength(1);
    await act(async () => press('rider-privacy-read').props.onPress());
    expect(Linking.openURL).toHaveBeenCalledWith('https://craves.in/riders/privacy/en');
    (riderApi.acceptPrivacyNotice as jest.Mock).mockResolvedValueOnce(undefined);
    const refetch = jest.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
    await act(async () => press('rider-privacy-accept').props.onPress());
    expect(riderApi.acceptPrivacyNotice).toHaveBeenCalledWith('2027-05-v1', 'en');
    expect(refetch).toHaveBeenCalledWith({queryKey: riderKeys.me});
  });

  it('says so when the notice changed while the rider read it, and reads it again', async () => {
    (riderApi.acceptPrivacyNotice as jest.Mock).mockRejectedValueOnce(new AppApiError('NOTICE_CHANGED', 'changed', 409));
    const client = await render(<PrivacyNoticeScreen />, [[riderKeys.me, {...me, privacyNotice}]]);
    const refetch = jest.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
    await act(async () => press('rider-privacy-accept').props.onPress());
    // Said on the screen, above the buttons, like every other problem in sign-in.
    expect(allText()).toContain('The notice changed. Read the new one.');
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(refetch).toHaveBeenCalledWith({queryKey: riderKeys.me});
  });

  it('lets a rider who used the wrong number go back: Back signs out to the number screen', async () => {
    await render(<PrivacyNoticeScreen />, [[riderKeys.me, {...me, privacyNotice}]]);
    expect(allText()).not.toContain('in English for now');
    await act(async () => press('rider-back').props.onPress());
    expect(signOut).toHaveBeenCalled();
  });

  it('tells a Kannada reader the full notice they open and accept is the English one', async () => {
    const saved = AsyncStorage.getItem as jest.Mock;
    saved.mockImplementation(async (key: string) => (key === 'rider.language' ? 'kn' : null));
    try {
      await render(
        <RiderStringsProvider>
          <PrivacyNoticeScreen />
        </RiderStringsProvider>,
        [[riderKeys.me, {...me, privacyNotice}]],
      );
      await flush();
      expect(allText()).toContain(kn.privacy.englishOnly);
      await act(async () => press('rider-privacy-read').props.onPress());
      expect(Linking.openURL).toHaveBeenCalledWith('https://craves.in/riders/privacy/en');
    } finally {
      saved.mockImplementation(async () => null);
    }
  });
});

describe('Phone setup', () => {
  const props = {route: {key: 'PhoneSetup', name: 'PhoneSetup' as const, params: undefined}, navigation: mockNavigation as never};
  const device = (manufacturer: string): DeviceState => ({
    manufacturer,
    ignoringBatteryOptimizations: true,
    powerSaveMode: false,
    locationEnabled: true,
    notificationsEnabled: true,
    fullScreenAllowed: true,
    // Not on yet: Back to Craves over Maps is the newest setting (app 1.4.4).
    overlayAllowed: false,
    overlayPossible: true,
  });
  /** The answers the rider gave on this phone before (autostart, recents lock, test ring). */
  const answered = (answers: Record<string, boolean>) =>
    (AsyncStorage.getItem as jest.Mock).mockImplementation(async (key: string) => (key === 'rider.setup.v1' ? JSON.stringify(answers) : null));
  afterEach(() => (AsyncStorage.getItem as jest.Mock).mockImplementation(async () => null));

  it('knows each phone family', () => {
    expect(['Xiaomi', 'redmi', 'POCO'].map(phoneBrand)).toEqual(['xiaomi', 'xiaomi', 'xiaomi']);
    expect(['oppo', 'realme', 'OnePlus'].map(phoneBrand)).toEqual(['coloros', 'coloros', 'coloros']);
    expect(['vivo', 'iQOO'].map(phoneBrand)).toEqual(['vivo', 'vivo']);
    expect(['samsung', 'motorola', undefined].map(phoneBrand)).toEqual(['samsung', 'other', 'other']);
  });

  it('lists the seven settings needed to go online and the test ring, and counts them', async () => {
    (riderDevice.state as jest.Mock).mockResolvedValueOnce(device('xiaomi'));
    await render(<PhoneSetupScreen {...props} />);
    const text = allText();
    expect(text).toContain(
      'Make sure offers reach you | Do this once so offers reach you, even with the screen off. Xiaomi, Oppo, Vivo and Realme phones close apps to save battery unless you allow them. | 4 of 7 done',
    );
    expect(text).toContain(
      'Needed to go online | Location while using the app | Done | Notifications | Done | Show offers over the lock screen | Done | Battery: no restrictions for Craves Riders | Done | Autostart on | Lock Craves Riders in recent apps | Craves button over Google Maps | Test ring',
    );
    expect(text).not.toContain('Recommended');
    expect(input('setup-autostart').props.accessibilityLabel).toBe('Autostart on: Not done yet');
    // The rider may leave; Go online waits for every step.
    expect(text).toContain('Continue | Done for now');
    await act(async () => press('rider-setup-start').props.onPress());
    expect(allText()).toContain('Autostart on | Needed to go online');
  });

  it("opens one setting per screen with this phone's steps, then moves on once it is on", async () => {
    jest.useFakeTimers();
    (riderDevice.state as jest.Mock).mockResolvedValueOnce(device('xiaomi'));
    await render(<PhoneSetupScreen {...props} />);
    await act(async () => press('setup-autostart').props.onPress());
    expect(allText()).toContain('Autostart on | Needed to go online | Security | Permissions | Autostart');
    expect(allText()).toContain('On your Xiaomi: open Security, then Permissions, then Autostart, and turn on Craves Riders.');
    expect(input('rider-setup-path').props.accessibilityLabel).toBe('Where to find it: Security, Permissions, Autostart');
    expect(input('rider-stage-bar').props.accessibilityLabel).toBe('Phone setup: 5 of 8');
    expect(press('rider-setup-yes')).toBeUndefined();
    await act(async () => press('rider-setup-action').props.onPress());
    expect(riderDevice.openAutostartSettings).toHaveBeenCalled();
    // Asked in the app's own sheet, which waits behind the settings page; never a native alert.
    expect(allText()).toContain("Did you turn on autostart? | Yes, it's done | Not yet");
    expect(Alert.alert).not.toHaveBeenCalled();
    await act(async () => press('rider-setup-yes').props.onPress());
    expect(press('rider-setup-yes')).toBeUndefined();
    // A tick and its line for a beat, then the next setting by itself.
    expect(allText()).toContain('Autostart on | Needed to go online | Autostart on');
    await act(async () => {
      await Promise.resolve();
      jest.advanceTimersByTime(800);
    });
    expect(allText()).toContain('Lock Craves Riders in recent apps | Needed to go online');
    expect(allText()).toContain('Open recent apps, press and hold the Craves Riders card, then tap the lock.');
    await act(async () => press('rider-setup-action').props.onPress());
    expect(AsyncStorage.setItem).toHaveBeenLastCalledWith('rider.setup.v1', JSON.stringify({autostart: true, recents: true}));
  });

  it("takes the rider's yes for battery on a Xiaomi, where Android's battery list has no such choice", async () => {
    jest.useFakeTimers();
    (riderDevice.state as jest.Mock).mockResolvedValueOnce({...device('xiaomi'), ignoringBatteryOptimizations: false});
    await render(<PhoneSetupScreen {...props} />);
    await act(async () => press('setup-battery').props.onPress());
    expect(allText()).toContain('Needed to go online | Tap the button, open Battery or Battery saver, and choose "No restrictions". | Open battery settings');
    await act(async () => press('rider-setup-action').props.onPress());
    expect(riderDevice.openAppSettings).toHaveBeenCalled();
    expect(riderDevice.openBatterySettings).not.toHaveBeenCalled();
    expect(allText()).toContain("Did you turn off battery restrictions? | Yes, it's done | Not yet");
    // Not yet: the step stays open.
    await act(async () => press('rider-setup-not-yet').props.onPress());
    expect(allText()).not.toContain('Battery set');
    await act(async () => press('rider-setup-action').props.onPress());
    await act(async () => press('rider-setup-yes').props.onPress());
    expect(allText()).toContain('Needed to go online | Battery set');
    expect(AsyncStorage.setItem).toHaveBeenLastCalledWith('rider.setup.v1', JSON.stringify({battery: true}));
  });

  it("opens Android's battery list on other phones, and stops asking once the phone says battery is set", async () => {
    jest.useFakeTimers();
    (riderDevice.state as jest.Mock).mockResolvedValueOnce({...device('motorola'), ignoringBatteryOptimizations: false});
    await render(<PhoneSetupScreen {...props} />);
    await act(async () => press('setup-battery').props.onPress());
    await act(async () => press('rider-setup-action').props.onPress());
    expect(riderDevice.openBatterySettings).toHaveBeenCalled();
    expect(riderDevice.openAppSettings).not.toHaveBeenCalled();
    expect(press('rider-setup-yes')).toBeTruthy();
    // Back from the list with the setting on.
    (riderDevice.state as jest.Mock).mockResolvedValueOnce(device('motorola'));
    const [, onActive] = (AppState.addEventListener as jest.Mock).mock.calls.filter(([event]) => event === 'change').pop()!;
    await act(async () => (onActive as (state: string) => void)('active'));
    expect(press('rider-setup-yes')).toBeUndefined();
    expect(allText()).toContain('Battery set');
  });

  it("uses the Samsung steps on a Samsung, and the app's own page on other phones", async () => {
    (riderDevice.state as jest.Mock).mockResolvedValueOnce(device('samsung'));
    await render(<PhoneSetupScreen {...props} />);
    await act(async () => press('setup-autostart').props.onPress());
    expect(allText()).toContain('On your Samsung: open Settings, then Battery, then Background usage limits');
    expect(input('rider-setup-path').props.accessibilityLabel).toBe('Where to find it: Battery, Background usage limits, Never sleeping apps');
    await act(async () => press('rider-back').props.onPress());
    await act(async () => press('setup-recents').props.onPress());
    expect(allText()).toContain('tap the Craves Riders icon above its card, then tap Keep open.');

    (riderDevice.state as jest.Mock).mockResolvedValueOnce(device('motorola'));
    await render(<PhoneSetupScreen {...props} />);
    await act(async () => press('setup-autostart').props.onPress());
    expect(allText()).toContain('Open Settings, then Apps, then Craves Riders. If you see Autostart or Auto launch, turn it on.');
  });

  it('needs offers over the lock screen to go online, and opens its settings', async () => {
    (riderDevice.state as jest.Mock).mockResolvedValueOnce({...device('xiaomi'), fullScreenAllowed: false});
    await render(<PhoneSetupScreen {...props} />);
    expect(allText()).toContain('3 of 7 done');
    expect(press('rider-setup-done')).toBeTruthy();
    await act(async () => press('setup-lock-screen').props.onPress());
    expect(allText()).toContain(
      'Show offers over the lock screen | Needed to go online | Tap the button and allow full screen notifications for Craves Riders. A new offer then opens by itself, even when the phone is locked.',
    );
    await act(async () => press('rider-setup-action').props.onPress());
    expect(riderDevice.openFullScreenSettings).toHaveBeenCalled();
    // Needed to go online, so no "Not now": Back leads to the list.
    expect(press('rider-setup-later')).toBeUndefined();
  });

  it('needs location to go online, with no Not now, and opens the app settings when it was refused for good', async () => {
    (riderDevice.locationGranted as jest.Mock).mockResolvedValue(false);
    (riderDevice.requestLocation as jest.Mock).mockResolvedValueOnce(false);
    try {
      await render(<PhoneSetupScreen {...props} />);
      await flush();
      expect(allText()).toContain('1 of 7 done | Needed to go online | Location while using the app | Notifications | Done');
      // Not ready to go online: no Done for now; Continue opens location first.
      expect(press('rider-setup-done')).toBeUndefined();
      await act(async () => press('rider-setup-start').props.onPress());
      expect(allText()).toContain(
        'Location while using the app | Needed to go online | Tap the button and allow location while using the app, with Precise on.',
      );
      expect(press('rider-setup-later')).toBeUndefined();
      await act(async () => press('rider-setup-action').props.onPress());
      expect(riderDevice.openAppSettings).toHaveBeenCalled();
    } finally {
      (riderDevice.locationGranted as jest.Mock).mockResolvedValue(true);
    }
  });

  it('moves on by itself once the rider allows location, and only then', async () => {
    jest.useFakeTimers();
    // Off when the screen opens; on once the rider allows it.
    (riderDevice.locationGranted as jest.Mock).mockResolvedValueOnce(false);
    await render(<PhoneSetupScreen {...props} />);
    await act(async () => press('rider-setup-start').props.onPress());
    expect(allText()).toContain('Location while using the app | Needed to go online');
    await act(async () => press('rider-setup-action').props.onPress());
    expect(riderDevice.requestLocation).toHaveBeenCalled();
    expect(riderDevice.openAppSettings).not.toHaveBeenCalled();
    expect(allText()).toContain('Location while using the app | Needed to go online | Location on');
    await act(async () => {
      await Promise.resolve();
      jest.advanceTimersByTime(800);
    });
    // Notifications are already on: the next one still off is the lock screen.
    expect(allText()).toContain('Show offers over the lock screen | Needed to go online');

    // Already on when its screen opens: Next, and no move by itself.
    await render(<PhoneSetupScreen {...props} />);
    await act(async () => press('setup-notifications').props.onPress());
    expect(allText()).toContain('Notifications | Needed to go online | Notifications on | Next');
    await act(async () => {
      jest.advanceTimersByTime(2000);
    });
    expect(allText()).toContain('Notifications on | Next');
  });

  it("takes the phone's Back from a setting to the list, and leaves Back to the phone on the list", async () => {
    const active = new Set<() => boolean | null | undefined>();
    const backPress = jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, listener) => {
      active.add(listener);
      return {remove: () => active.delete(listener)} as never;
    });
    try {
      await render(<PhoneSetupScreen {...props} />);
      expect(active.size).toBe(0);
      await act(async () => press('setup-battery').props.onPress());
      expect(active.size).toBe(1);
      await act(async () => {
        expect([...active][0]()).toBe(true);
      });
      expect(allText()).toContain('Make sure offers reach you');
      expect(active.size).toBe(0);
      expect(mockNavigation.goBack).not.toHaveBeenCalled();
    } finally {
      backPress.mockRestore();
    }
  });

  it('rings the phone, then marks the test done when the rider says it rang', async () => {
    await render(<PhoneSetupScreen {...props} />);
    await act(async () => press('setup-ring').props.onPress());
    expect(allText()).toContain('Test ring | Your phone rings and vibrates the way it does for an offer.');
    await act(async () => press('rider-setup-action').props.onPress());
    expect(riderOnlineService.testRing).toHaveBeenCalled();
    expect(allText()).toContain("Did your phone ring and vibrate? | Yes, it's done | Not yet");
    // Not yet: what to check, then ring again.
    await act(async () => press('rider-setup-not-yet').props.onPress());
    expect(press('rider-setup-not-yet')).toBeUndefined();
    expect(allText()).toContain('Test ring | Turn off silent mode, turn the volume up, then ring again. | Ring again');
    await act(async () => press('rider-setup-action').props.onPress());
    expect(riderOnlineService.testRing).toHaveBeenCalledTimes(2);
    await act(async () => press('rider-setup-yes').props.onPress());
    expect(allText()).toContain('Your phone rang and vibrated');
    expect(AsyncStorage.setItem).toHaveBeenLastCalledWith('rider.setup.v1', JSON.stringify({ring: true}));
    await act(async () => press('rider-ring-again').props.onPress());
    expect(riderOnlineService.testRing).toHaveBeenCalledTimes(3);
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('reads the phone again when the screen comes back from the quick settings panel', async () => {
    // The test preset's AppState is a jest mock; spying on it and restoring would drop its implementation.
    const appState = AppState.addEventListener as jest.Mock;
    (riderDevice.state as jest.Mock).mockResolvedValueOnce({...device('xiaomi'), fullScreenAllowed: false});
    await render(<PhoneSetupScreen {...props} />);
    expect(allText()).toContain('3 of 7 done');
    // Switched on in the panel: the app never left the front, so only the focus comes back.
    (riderDevice.state as jest.Mock).mockResolvedValueOnce(device('xiaomi'));
    const [, onFocus] = appState.mock.calls.filter(([event]) => event === 'focus').pop()!;
    await act(async () => (onFocus as () => void)());
    expect(allText()).toContain('4 of 7 done');
  });

  it('opens on "You\'re ready" right after the first pay terms', async () => {
    await render(<PhoneSetupScreen {...props} route={{...props.route, params: {first: true}}} />);
    expect(allText()).toContain("You're ready | Next, set up your phone so order offers reach you, even with the screen off. | Set up phone");
    await act(async () => press('rider-setup-begin').props.onPress());
    expect(allText()).toContain('Make sure offers reach you');
  });

  it('goes back a step from a setting, and finishes back where the rider came from', async () => {
    (riderDevice.locationGranted as jest.Mock).mockResolvedValue(false);
    try {
      await render(<PhoneSetupScreen {...props} />);
      await flush();
      await act(async () => press('setup-battery').props.onPress());
      await act(async () => press('rider-back').props.onPress());
      expect(allText()).toContain('Make sure offers reach you');
      expect(mockNavigation.goBack).not.toHaveBeenCalled();
      await act(async () => press('rider-back').props.onPress());
      expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
    } finally {
      (riderDevice.locationGranted as jest.Mock).mockResolvedValue(true);
    }

    // Leaving with steps still off: it says so.
    await render(<PhoneSetupScreen {...props} />);
    await flush();
    await act(async () => press('rider-setup-done').props.onPress());
    expect(allText()).toContain('A few steps left | Finish every step to go online. Come back any time from Profile.');
    await act(async () => press('rider-setup-finish').props.onPress());
    expect(mockNavigation.goBack).toHaveBeenCalledTimes(2);
    expect(mockNavigation.popTo).not.toHaveBeenCalled();
  });

  it("needs Back to Craves over Google Maps and opens the phone's Display over other apps", async () => {
    (riderDevice.state as jest.Mock).mockResolvedValueOnce(device('xiaomi'));
    await render(<PhoneSetupScreen {...props} />);
    expect(input('setup-overlay').props.accessibilityLabel).toBe('Craves button over Google Maps: Not done yet');
    await act(async () => press('setup-overlay').props.onPress());
    expect(allText()).toContain(
      'Craves button over Google Maps | Needed to go online | Tap the button and turn on Display over other apps for Craves Riders. On a trip, a round Craves button then sits over Google Maps: tap it to come back here. | Allow over other apps',
    );
    await act(async () => press('rider-setup-action').props.onPress());
    expect(riderDevice.openOverlaySettings).toHaveBeenCalled();
    // Turned on: the phone answers when the rider comes back, and the step says so.
    (riderDevice.state as jest.Mock).mockResolvedValueOnce({...device('xiaomi'), overlayAllowed: true});
    const [, onActive] = (AppState.addEventListener as jest.Mock).mock.calls.filter(([event]) => event === 'change').pop()!;
    await act(async () => (onActive as (state: string) => void)('active'));
    expect(allText()).toContain('The Craves button shows over Maps');
  });

  it('says the phone is ready once all seven and the test ring are done', async () => {
    (riderDevice.state as jest.Mock).mockResolvedValueOnce({...device('vivo'), overlayAllowed: true});
    answered({autostart: true, recents: true, ring: true});
    await render(<PhoneSetupScreen {...props} />);
    await flush();
    expect(allText()).toContain('7 of 7 done');
    expect(allText()).not.toContain('Done for now');
    await act(async () => press('rider-setup-done').props.onPress());
    expect(allText()).toContain('Your phone is ready | Offers ring even with the screen off. | Done');
  });

  it("leaves the Craves button over Maps out on an Android Go phone, which can't allow it, so setup still finishes", async () => {
    (riderDevice.state as jest.Mock).mockResolvedValueOnce({...device('xiaomi'), overlayPossible: false});
    await render(<PhoneSetupScreen {...props} />);
    expect(allText()).toContain('4 of 6 done');
    expect(allText()).toContain(
      'Show offers over the lock screen | Done | Battery: no restrictions for Craves Riders | Done | Autostart on | Lock Craves Riders in recent apps | Test ring',
    );
    expect(tree.root.findAll(node => node.props.testID === 'setup-overlay')).toHaveLength(0);
    await act(async () => press('setup-autostart').props.onPress());
    expect(input('rider-stage-bar').props.accessibilityLabel).toBe('Phone setup: 5 of 7');

    // The rest done: ready, with nothing left that this phone can't do.
    (riderDevice.state as jest.Mock).mockResolvedValueOnce({...device('vivo'), overlayPossible: false});
    answered({autostart: true, recents: true, ring: true});
    await render(<PhoneSetupScreen {...props} />);
    await flush();
    expect(allText()).toContain('6 of 6 done');
    await act(async () => press('rider-setup-done').props.onPress());
    expect(allText()).toContain('Your phone is ready');
  });
});

describe('Home', () => {
  // Built in local time so the 12-hour clock reads the same in every time zone.
  const at = (hours: number) => new Date(2026, 9, 20, hours, 0).toISOString();
  const offlineHome: HomeSummary = {
    online: false,
    todayEarningsPaise: 34700,
    todayTrips: 5,
    banner: {tone: 'warning', text: 'Heavy rain expected after 8 pm.'},
  };
  const onlineHome: HomeSummary = {
    ...offlineHome,
    online: true,
    shiftStartedAt: new Date(Date.now() - 42 * 60_000).toISOString(),
  };
  const seed = (home: HomeSummary, rider: RiderMe = me): Array<[readonly unknown[], unknown]> => [
    [riderKeys.home, home],
    [riderKeys.me, rider],
    [riderKeys.activeTrip, null],
  ];

  const verified = {label: 'Driving licence', status: 'VERIFIED' as const, expiresOn: '2031-05-02'};
  const setupDone = () =>
    (AsyncStorage.getItem as jest.Mock).mockImplementation(async (key: string) =>
      key === 'rider.setup.v1' ? JSON.stringify({autostart: true, recents: true}) : null,
    );
  afterEach(() => (AsyncStorage.getItem as jest.Mock).mockImplementation(async () => null));

  it('holds Go online for the one phone setup step still off, and opens that step', async () => {
    // Location and notifications are on; the rider never said autostart is on.
    await render(<HomeScreen />, [...seed(offlineHome), [riderKeys.profile, {documents: [verified]}]]);
    await act(async () => press('rider-go-online').props.onPress());
    expect(mockNavigation.navigate).not.toHaveBeenCalledWith('GoOnline');
    // In the app's own sheet, not a system alert.
    expect(allText()).toContain('Finish phone setup first | "Autostart on" is not done yet. Finish it to go online. | Fix now | Not now');
    await act(async () => press('rider-gate-fix').props.onPress());
    expect(mockNavigation.navigate).toHaveBeenCalledWith('PhoneSetup', {at: 'autostart'});
    expect(allText()).not.toContain('Finish phone setup first');
  });

  it('reads the setup answers again when the rider comes back, so a step just done no longer holds Go online', async () => {
    await render(<HomeScreen />, [...seed(offlineHome), [riderKeys.profile, {documents: [verified]}]]);
    await act(async () => press('rider-go-online').props.onPress());
    expect(allText()).toContain('Finish phone setup first');
    await act(async () => press('rider-gate-later').props.onPress());
    // Phone setup saved the answers meanwhile; coming back to the app reads them.
    setupDone();
    const [, onActive] = (AppState.addEventListener as jest.Mock).mock.calls.filter(([event]) => event === 'change').pop()!;
    await act(async () => (onActive as (state: string) => void)('active'));
    await act(async () => press('rider-go-online').props.onPress());
    expect(allText()).not.toContain('Finish phone setup first');
    expect(mockNavigation.navigate).toHaveBeenCalledWith('GoOnline');
  });

  it("goes online on a Xiaomi with the rider's yes for battery, and holds it without", async () => {
    const xiaomi: DeviceState = {
      manufacturer: 'xiaomi',
      ignoringBatteryOptimizations: false,
      powerSaveMode: false,
      locationEnabled: true,
      notificationsEnabled: true,
      fullScreenAllowed: true,
      overlayAllowed: true,
      overlayPossible: true,
    };
    const answers = (given: Record<string, boolean>) =>
      (AsyncStorage.getItem as jest.Mock).mockImplementation(async (key: string) => (key === 'rider.setup.v1' ? JSON.stringify(given) : null));
    answers({autostart: true, recents: true});
    (riderDevice.state as jest.Mock).mockResolvedValueOnce(xiaomi);
    await render(<HomeScreen />, [...seed(offlineHome), [riderKeys.profile, {documents: [verified]}]]);
    await act(async () => press('rider-go-online').props.onPress());
    expect(allText()).toContain('"Battery: no restrictions for Craves Riders" is not done yet.');
    expect(mockNavigation.navigate).not.toHaveBeenCalledWith('GoOnline');

    answers({battery: true, autostart: true, recents: true});
    (riderDevice.state as jest.Mock).mockResolvedValueOnce(xiaomi);
    await render(<HomeScreen />, [...seed(offlineHome), [riderKeys.profile, {documents: [verified]}]]);
    await act(async () => press('rider-go-online').props.onPress());
    expect(mockNavigation.navigate).toHaveBeenCalledWith('GoOnline');
  });

  it('holds Go online for a document that expired or is not verified, by name', async () => {
    setupDone();
    const expired = {label: 'Vehicle insurance', status: 'VERIFIED' as const, expiresOn: '2020-01-01'};
    await render(<HomeScreen />, [...seed(offlineHome), [riderKeys.profile, {documents: [verified, expired]}]]);
    await act(async () => press('rider-go-online').props.onPress());
    expect(allText()).toContain('Check your documents | Vehicle insurance has expired. Upload the new one to go online. | Open documents | Not now');
    await act(async () => press('rider-gate-fix').props.onPress());
    expect(mockNavigation.navigate).toHaveBeenCalledWith('Tabs', {screen: 'Profile'});

    const checking = {label: 'Driving licence', status: 'PENDING' as const};
    await render(<HomeScreen />, [...seed(offlineHome), [riderKeys.profile, {documents: [checking]}]]);
    await act(async () => press('rider-go-online').props.onPress());
    expect(allText()).toContain('Driving licence is not verified yet. You can go online once it is verified.');
    expect(mockNavigation.navigate).not.toHaveBeenCalledWith('GoOnline');
  });

  it('never holds Go online for the optional RC, expired or not checked', async () => {
    setupDone();
    const rc = {type: 'RC', label: 'Vehicle RC', status: 'VERIFIED' as const, expiresOn: '2020-01-01'};
    await render(<HomeScreen />, [...seed(offlineHome), [riderKeys.profile, {documents: [verified, rc]}]]);
    await act(async () => press('rider-go-online').props.onPress());
    expect(mockNavigation.navigate).toHaveBeenCalledWith('GoOnline');
  });

  it('offline: the status, the server banner and today, with Help and SOS on top', async () => {
    setupDone();
    await render(<HomeScreen />, [...seed(offlineHome), [riderKeys.profile, {documents: [verified]}]]);
    const text = allText();
    expect(text).toContain('Hi, Ravi');
    expect(text).toContain('SOS | Help | Offline');
    expect(text).toContain('Heavy rain expected after 8 pm.');
    expect(text).toContain("Today's earnings ₹347 | 5 trips");
    // The status is said once, in the heading: no chip under the name.
    expect(press('rider-status-chip')).toBeUndefined();
    expect(text).toContain('Go online | A quick selfie first. Battery and location are set up.');
    await act(async () => press('rider-go-online').props.onPress());
    expect(mockNavigation.navigate).toHaveBeenCalledWith('GoOnline');
    await act(async () => press('rider-help').props.onPress());
    expect(mockNavigation.navigate).toHaveBeenLastCalledWith('Help');
  });

  it('shows today with its trips and time online, one tap from Earnings, and the payout one tap from Payouts', async () => {
    await render(<HomeScreen />, seed(onlineHome));
    expect(allText()).toContain("Today's earnings ₹347 | 5 trips");
    expect(allText()).not.toContain('Online today');
    await render(<HomeScreen />, seed({...onlineHome, todayOnlineMinutes: 225, todayPerHourPaise: 9253, fleetPerHourPaise: 8500}));
    expect(allText()).toContain("Today's earnings ₹347 | 5 trips · Online today: 3 h 45 min");
    // Pay per online hour and the riders' middle are on Earnings.
    expect(allText()).not.toMatch(/Per online hour|Fleet middle/);
    await act(async () => press('rider-home-today').props.onPress());
    expect(mockNavigation.navigate).toHaveBeenCalledWith('Tabs', {screen: 'Earnings'});
  });

  // Booked slots were removed in 1.3.4; until the server's own change it may still send a slot, which Home ignores.
  it('shows no slot, guarantee or rest point even when the server still sends them', async () => {
    const fromServer = {
      nextSlot: {startsAt: at(19), endsAt: at(22), zoneName: 'Madhapur and Kondapur'},
      slotEndsAt: at(22),
      zoneName: 'Madhapur and Kondapur',
      guaranteedPerHourPaise: 8000,
      restPoint: {name: "Lakshmi's Kitchen", area: 'Madhapur'},
    };
    for (const home of [offlineHome, onlineHome]) {
      await render(<HomeScreen />, seed({...home, ...fromServer} as HomeSummary));
      expect(allText()).not.toMatch(/slot|an hour|Madhapur|Rest point/i);
    }
  });

  it('opens phone setup by itself right after the first pay terms, once', async () => {
    openAfterGate('PhoneSetup');
    await render(<HomeScreen />, seed(offlineHome));
    expect(mockNavigation.navigate).toHaveBeenCalledWith('PhoneSetup', {first: true});
    expect(mockNavigation.navigate).toHaveBeenCalledTimes(1);
    await render(<HomeScreen />, seed(offlineHome));
    expect(mockNavigation.navigate).toHaveBeenCalledTimes(1);
  });

  it('online: the shift, today, and Go offline', async () => {
    await render(<HomeScreen />, seed(onlineHome));
    const text = allText();
    expect(text).toContain('Online · waiting for orders | On shift');
    expect(tree.root.findByProps({testID: 'rider-shift-timer'}).props.children).toMatch(/^0:4[23]:\d\d$/);
    expect(text).toContain('Offers ring even with the screen off.');
    // Going offline asks once, so a pocket tap never ends the shift; Stay online keeps it.
    (riderApi.endShift as jest.Mock).mockResolvedValueOnce(undefined);
    await act(async () => press('rider-go-offline').props.onPress());
    expect(allText()).toContain("Go offline? | You won't get offers until you go online again. | Stay online | Go offline");
    await act(async () => press('rider-stay-online').props.onPress());
    expect(press('rider-offline-confirm')).toBeUndefined();
    expect(riderApi.endShift).not.toHaveBeenCalled();
    await act(async () => press('rider-go-offline').props.onPress());
    await act(async () => press('rider-offline-confirm').props.onPress());
    expect(riderOnlineService.stop).toHaveBeenCalled();
    expect(riderApi.endShift).toHaveBeenCalled();
    expect(press('rider-offline-confirm')).toBeUndefined();
  });

  it('says which step of the trip the rider is on, and the trip is one tap away', async () => {
    const trip = {tripId: 't1', step: 'AT_KITCHEN'};
    await render(<HomeScreen />, [[riderKeys.home, {...onlineHome, homeSaved: true}], [riderKeys.me, me], [riderKeys.activeTrip, trip]]);
    // The status says which step; going offline on a trip says the trip stays theirs, the safe answer first.
    expect(allText()).toContain('Trip · step 2 of 4 | On shift');
    await act(async () => press('rider-go-offline').props.onPress());
    expect(allText()).toContain('Go offline during a trip? | The trip stays yours. Ops will call you to sort it out. | Stay online | Go offline');
    await act(async () => press('rider-stay-online').props.onPress());
    await act(async () => press('rider-resume-trip').props.onPress());
    expect(mockNavigation.navigate).toHaveBeenCalledWith('Trip');
  });

  it('never offers Take a break on Home (removed in 1.4.4), even with rider choices on', async () => {
    const choosing = {...me, features: {...me.features, riderChoices: true}};
    await render(<HomeScreen />, seed(onlineHome, choosing));
    expect(press('rider-break-start')).toBeUndefined();
    expect(allText()).not.toMatch(/[Tt]ake a break/);
    expect(riderApi.pauseShift).not.toHaveBeenCalled();
  });

  it('shows a running break and comes back from it, even with rider choices off', async () => {
    const until = new Date(Date.now() + 15 * 60_000);
    (riderApi.resumeShift as jest.Mock).mockResolvedValueOnce(undefined);
    await render(<HomeScreen />, seed({...onlineHome, offersPausedUntil: until.toISOString()}));
    expect(tree.root.findByProps({testID: 'rider-on-break'}).props.children).toMatch(/^On a break until \d{1,2}:\d\d [ap]m$/);
    expect(allText()).toContain('No offers until then. Come back any time.');
    // Going offline for the day never needs asking for offers again first.
    expect(press('rider-go-offline')).toBeDefined();
    await act(async () => press('rider-break-end').props.onPress());
    expect(riderApi.resumeShift).toHaveBeenCalled();
    // A break that has ended shows nothing, until Home reloads.
    await render(<HomeScreen />, seed({...onlineHome, offersPausedUntil: new Date(Date.now() - 1000).toISOString()}));
    expect(allText()).not.toContain('On a break');
  });

  it('ends a break on screen when its time is up, and asks the server again', async () => {
    jest.useFakeTimers();
    await render(<HomeScreen />, seed({...onlineHome, offersPausedUntil: new Date(Date.now() + 2000).toISOString()}));
    expect(press('rider-break-end')).toBeDefined();
    (riderApi.getHome as jest.Mock).mockClear();
    act(() => {
      jest.advanceTimersByTime(2600);
    });
    expect(press('rider-break-end')).toBeUndefined();
    expect(allText()).toContain('Online · waiting for orders');
    expect(riderApi.getHome).toHaveBeenCalled();
  });

  it('never offers Head home on Home online, even with rider choices on and a home spot saved', async () => {
    const choosing = {...me, features: {...me.features, riderChoices: true}};
    await render(<HomeScreen />, seed({...onlineHome, homeSaved: true}, choosing));
    expect(press('rider-head-home')).toBeUndefined();
    expect(allText()).not.toMatch(/[Hh]ead(ing)? home/);
    expect(riderApi.headHome).not.toHaveBeenCalled();
  });

  it('still shows a heading home started before this version, and stops it', async () => {
    const until = new Date(Date.now() + 40 * 60_000);
    (riderApi.stopHeadingHome as jest.Mock).mockResolvedValueOnce(undefined);
    await render(<HomeScreen />, seed({...onlineHome, headingHomeUntil: until.toISOString()}));
    expect(tree.root.findByProps({testID: 'rider-heading-home'}).props.children).toMatch(/^Heading home until \d{1,2}:\d\d [ap]m$/);
    expect(allText()).toContain('You hear only of orders whose drop is on your way home. It ends when you get near home.');
    await act(async () => press('rider-heading-home-stop').props.onPress());
    expect(riderApi.stopHeadingHome).toHaveBeenCalled();
    await render(<HomeScreen />, seed({...onlineHome, headingHomeUntil: new Date(Date.now() - 1000).toISOString()}));
    expect(allText()).not.toContain('Heading home until');
  });

  it('opens the notice on its own screen', async () => {
    const notice = {title: 'Review of a delivery', reason: 'A customer says it did not arrive.', appealPhone: '+910000000000'};
    await render(<HomeScreen />, seed(offlineHome, {...me, notice}));
    expect(allText()).toContain('You have a notice | Review of a delivery');
    await act(async () => press('rider-open-notice').props.onPress());
    expect(mockNavigation.navigate).toHaveBeenCalledWith('Notice');
  });

  it('says when it is offline and offers a retry', async () => {
    (riderApi.getHome as jest.Mock).mockRejectedValueOnce(new AppApiError('NETWORK_ERROR', 'No internet', undefined, undefined, true));
    await render(<HomeScreen />, [[riderKeys.me, me], [riderKeys.activeTrip, null]]);
    await flush();
    expect(allText()).toContain("No internet | Check mobile data or Wi-Fi. This loads when you're back online. | Try again");
    expect(press('rider-retry')).toBeTruthy();
    expect(press('rider-go-online').props.disabled).toBe(true);
  });

  describe('what stops or slows the rider', () => {
    const phone = (overrides: Partial<DeviceState> = {}): DeviceState => ({
      manufacturer: 'xiaomi',
      ignoringBatteryOptimizations: true,
      powerSaveMode: false,
      locationEnabled: true,
      notificationsEnabled: true,
      fullScreenAllowed: true,
      overlayAllowed: true,
      overlayPossible: true,
      ...overrides,
    });
    /** The phone's answers, then the moment the pop-up waits. */
    const settle = async () => {
      await act(async () => {
        await Promise.resolve();
      });
      act(() => {
        jest.advanceTimersByTime(450);
      });
    };
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => {
      (riderDevice.locationGranted as jest.Mock).mockResolvedValue(true);
      (riderDevice.state as jest.Mock).mockResolvedValue(null);
    });

    it("locks Go online while location isn't allowed, pops up the fix once, and unlocks once it is allowed", async () => {
      (riderDevice.locationGranted as jest.Mock).mockResolvedValue(false);
      await render(<HomeScreen />, seed(offlineHome));
      expect(allText()).toContain("Offline | You can't go online yet | Location | Location is off. Turn it on to get orders. | Allow location");
      expect(press('rider-go-online').props).toMatchObject({locked: true, accessibilityHint: 'Fix what is listed first'});
      expect(allText()).not.toContain('A quick selfie first.');
      expect(press('rider-sheet-fix-location')).toBeUndefined();
      await settle();
      expect(press('rider-sheet-fix-location')).toBeDefined();
      await act(async () => press('rider-issues-later').props.onPress());
      expect(press('rider-sheet-fix-location')).toBeUndefined();
      // Once per app run: Home again, location still not allowed, and no pop-up by itself.
      await render(<HomeScreen />, seed(offlineHome));
      await settle();
      expect(press('rider-sheet-fix-location')).toBeUndefined();
      // The locked Go online opens it, and never the selfie.
      await act(async () => press('rider-go-online').props.onPress());
      expect(mockNavigation.navigate).not.toHaveBeenCalled();
      expect(allText()).toContain("You can't go online yet | Location | Location is off. Turn it on to get orders. | Allow location | Not now");
      (riderDevice.locationGranted as jest.Mock).mockResolvedValue(true);
      await act(async () => press('rider-sheet-fix-location').props.onPress());
      await act(async () => {
        await Promise.resolve();
      });
      expect(riderDevice.requestLocation).toHaveBeenCalled();
      expect(riderDevice.openAppSettings).not.toHaveBeenCalled();
      expect(press('rider-sheet-fix-location')).toBeUndefined();
      expect(allText()).not.toContain("You can't go online yet");
      expect(press('rider-go-online').props.locked).toBeUndefined();
    });

    it("says offers can't reach an online rider whose location is switched off, in red, and opens the location settings", async () => {
      (riderDevice.state as jest.Mock).mockResolvedValue(phone({locationEnabled: false}));
      await render(<HomeScreen />, seed(onlineHome));
      await settle();
      expect(allText()).toContain("Online · offers can't reach you | On shift");
      expect(allText()).toContain('Fix this to get offers | Location | Location is off. Turn it on to get orders. | Turn on location');
      expect(allText()).not.toContain('Offers ring even with the screen off.');
      expect(allText()).toContain("Offers can't reach you | Location");
      await act(async () => press('rider-fix-gps').props.onPress());
      expect(Linking.sendIntent).toHaveBeenCalledWith('android.settings.LOCATION_SOURCE_SETTINGS');
    });

    it('takes the pop-up away the moment location is switched on from the quick settings panel', async () => {
      // Seen on first, so the pop-up from an earlier test is forgotten and pops up again.
      (riderDevice.state as jest.Mock).mockResolvedValue(phone());
      await render(<HomeScreen />, seed(onlineHome));
      await settle();
      (riderDevice.state as jest.Mock).mockResolvedValue(phone({locationEnabled: false}));
      await render(<HomeScreen />, seed(onlineHome));
      await settle();
      expect(press('rider-sheet-fix-gps')).toBeDefined();
      // Switched on in the panel, over the pop-up: no app state or focus change, only the phone's own event.
      (riderDevice.state as jest.Mock).mockResolvedValue(phone());
      const [onChange] = (riderDevice.onChange as jest.Mock).mock.calls.at(-1)!;
      await act(async () => (onChange as () => void)());
      expect(press('rider-sheet-fix-gps')).toBeUndefined();
      expect(allText()).not.toContain('Location is off');
    });

    it('asks offline for location to be switched on soon, without locking Go online', async () => {
      // Seen on, so whatever popped up before is forgotten and pops up again when it comes back.
      (riderDevice.state as jest.Mock).mockResolvedValue(phone());
      await render(<HomeScreen />, seed(offlineHome));
      await settle();
      (riderDevice.state as jest.Mock).mockResolvedValue(phone({locationEnabled: false}));
      await render(<HomeScreen />, seed(offlineHome));
      await settle();
      expect(allText()).toContain('Offline | Location | Location is off. Turn it on to get orders. | Turn on location');
      expect(allText()).toContain('Do this soon | Location');
      expect(press('rider-go-online').props.locked).toBeUndefined();
      expect(allText()).toContain('Go online | A quick selfie first.');
      expect(allText()).not.toContain('Battery and location are set up.');
    });

    it('lists battery saver to fix soon with no pop-up, and opens the battery settings', async () => {
      (riderDevice.state as jest.Mock).mockResolvedValue(phone({powerSaveMode: true}));
      await render(<HomeScreen />, seed(offlineHome));
      await settle();
      expect(allText()).toContain('Battery | Battery saver is on. Offers may arrive late. | Open battery settings');
      expect(press('rider-issues-later')).toBeUndefined();
      // A phone with no battery saver page opens the app's battery settings instead.
      (Linking.sendIntent as jest.Mock).mockRejectedValueOnce(new Error('No activity'));
      await act(async () => press('rider-fix-battery').props.onPress());
      expect(Linking.sendIntent).toHaveBeenCalledWith('android.settings.BATTERY_SAVER_SETTINGS');
      expect(riderDevice.openBatterySettings).toHaveBeenCalled();
    });
  });
});

describe('Go online', () => {
  const props = {route: {key: 'GoOnline', name: 'GoOnline' as const, params: undefined}, navigation: mockNavigation as never};
  const shift = {shiftCredential: 'opaque', expiresAt: '2026-10-20T22:00:00Z'};

  it('explains the selfie, then starts the shift with the front-camera photo', async () => {
    (riderApi.startShift as jest.Mock).mockResolvedValueOnce(shift);
    const client = await render(<GoOnlineScreen {...props} />, [[riderKeys.home, {online: false, todayEarningsPaise: 0, todayTrips: 0}]]);
    expect(allText()).toContain("A quick selfie, then you're online | Face the camera in daylight or under a light. No helmet, no mask.");
    expect(allText()).toContain("Ops checks it's you. Customers never see this photo.");
    await act(async () => press('rider-selfie-shutter').props.onPress());
    expect(ImagePicker.launchCameraAsync).toHaveBeenCalledWith(expect.objectContaining({cameraType: 'front'}));
    expect(riderApi.startShift).toHaveBeenCalledWith('file:///photo.jpg', 'android-id-1');
    expect(riderOnlineService.start).toHaveBeenCalledWith(shift);
    expect(mockNavigation.goBack).toHaveBeenCalled();
    // Home reads online as soon as the rider lands there, not after its refetch.
    expect(client.getQueryData<HomeSummary>(riderKeys.home)?.online).toBe(true);
  });

  it('asks for the camera when it is denied', async () => {
    (ImagePicker.requestCameraPermissionsAsync as jest.Mock).mockResolvedValueOnce({granted: false});
    await render(<GoOnlineScreen {...props} />);
    await act(async () => press('rider-selfie-shutter').props.onPress());
    expect(allText()).toContain('Allow the camera to take the selfie.');
    expect(allText()).toContain('Open settings');
    expect(riderApi.startShift).not.toHaveBeenCalled();
  });

  // The server takes a selfie of 5 MB at most (FleetShiftService): say so before a long upload is refused.
  it('asks for the selfie again when the photo is too large to send', async () => {
    (ImagePicker.launchCameraAsync as jest.Mock).mockResolvedValueOnce({
      canceled: false,
      assets: [{uri: 'file:///selfie.jpg', fileSize: 6_000_000}],
    });
    await render(<GoOnlineScreen {...props} />);
    await act(async () => press('rider-selfie-shutter').props.onPress());
    expect(allText()).toContain('That photo is too large to send. Take it again.');
    expect(riderApi.startShift).not.toHaveBeenCalled();
  });

  it('stays put when the rider backs out of the camera', async () => {
    (ImagePicker.launchCameraAsync as jest.Mock).mockResolvedValueOnce({canceled: true, assets: null});
    await render(<GoOnlineScreen {...props} />);
    await act(async () => press('rider-selfie-shutter').props.onPress());
    expect(riderApi.startShift).not.toHaveBeenCalled();
    expect(mockNavigation.goBack).not.toHaveBeenCalled();
  });

  it('asks for the selfie again, saying why, until the phone sees a face', async () => {
    (riderApi.startShift as jest.Mock).mockResolvedValueOnce(shift);
    (ImagePicker.launchCameraAsync as jest.Mock)
      .mockResolvedValueOnce({canceled: false, assets: [{uri: 'file:///helmet.jpg'}]})
      .mockResolvedValueOnce({canceled: false, assets: [{uri: 'file:///face.jpg'}]});
    (riderDevice.faces as jest.Mock)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{widthRatio: 0.35, yaw: 3, roll: -2, leftEye: 0.9, rightEye: 0.95}]);
    (Alert.alert as jest.Mock).mockImplementationOnce((_title, _message, buttons) => buttons[1].onPress());
    await render(<GoOnlineScreen {...props} />);
    await act(async () => press('rider-selfie-shutter').props.onPress());
    const [title, message, buttons] = (Alert.alert as jest.Mock).mock.calls[0];
    expect([title, message]).toEqual([
      'Take the selfie again',
      "We couldn't see your face. Take off your helmet, mask and dark glasses, face the light and look at the camera.",
    ]);
    expect(buttons.map((button: {text: string}) => button.text)).toEqual(['Cancel', 'Take again']);
    expect(riderApi.startShift).toHaveBeenCalledTimes(1);
    expect(riderApi.startShift).toHaveBeenCalledWith('file:///face.jpg', 'android-id-1');
  });

  it('takes one selfie at a time, even on a double tap', async () => {
    (riderApi.startShift as jest.Mock).mockResolvedValueOnce(shift);
    await render(<GoOnlineScreen {...props} />);
    const shutter = press('rider-selfie-shutter').props;
    await act(async () => {
      await Promise.all([shutter.onPress(), shutter.onPress()]);
    });
    expect(ImagePicker.launchCameraAsync).toHaveBeenCalledTimes(1);
    expect(riderApi.startShift).toHaveBeenCalledTimes(1);
  });

  it('stays put when the rider cancels a selfie the phone refused', async () => {
    (riderDevice.faces as jest.Mock).mockResolvedValueOnce([{widthRatio: 0.3, yaw: 2, roll: 0, leftEye: 0.05, rightEye: 0.1}]);
    (Alert.alert as jest.Mock).mockImplementationOnce((_title, _message, buttons) => buttons[0].onPress());
    await render(<GoOnlineScreen {...props} />);
    await act(async () => press('rider-selfie-shutter').props.onPress());
    expect((Alert.alert as jest.Mock).mock.calls[0][1]).toBe('Keep your eyes open, and take off dark glasses.');
    expect(ImagePicker.launchCameraAsync).toHaveBeenCalledTimes(1);
    expect(riderApi.startShift).not.toHaveBeenCalled();
    expect(mockNavigation.goBack).not.toHaveBeenCalled();
  });

  /** What the API client makes of the server's refusal: a 403 keeps its code but not its message. */
  const refusal = (status: number, code: string, message: string) =>
    toAppApiError(new AxiosError('refused', 'ERR_BAD_REQUEST', undefined, undefined, {status, data: {code, message}, headers: {}} as never));

  it.each([
    ['DOCUMENTS_EXPIRED', 'A document has expired. Upload the new one in Profile, then go online.'],
    ['APP_UPDATE_REQUIRED', 'Update the Craves Riders app to go online.'],
    ['RIDER_NOT_ACTIVE', "Your account can't do this right now. Open your account page to see why."],
  ])('says why the server refused the shift (403 %s)', async (code, text) => {
    (riderApi.startShift as jest.Mock).mockRejectedValueOnce(refusal(403, code, 'Renew these before going online: Insurance'));
    await render(<GoOnlineScreen {...props} />);
    await act(async () => press('rider-selfie-shutter').props.onPress());
    expect(allText()).toContain(text);
    expect(riderOnlineService.start).not.toHaveBeenCalled();
    expect(mockNavigation.goBack).not.toHaveBeenCalled();
    expect(press('rider-selfie-shutter')).toBeTruthy();
  });

  it("shows the server's words for a refused selfie", async () => {
    (riderApi.startShift as jest.Mock).mockRejectedValueOnce(refusal(422, 'SELFIE_INVALID', 'Take a clear photo of your face and try again.'));
    await render(<GoOnlineScreen {...props} />);
    await act(async () => press('rider-selfie-shutter').props.onPress());
    expect(allText()).toContain('Take a clear photo of your face and try again.');
  });

  it("ends the server's shift when the online service can't start on this phone", async () => {
    (riderApi.startShift as jest.Mock).mockResolvedValueOnce(shift);
    // As the native module rejects: its code, and words already in the rider's language (RiderText.kt).
    const noLocation = Object.assign(new Error('Allow location to go online.'), {code: 'LOCATION_PERMISSION'});
    (riderOnlineService.start as jest.Mock).mockRejectedValueOnce(noLocation);
    await render(<GoOnlineScreen {...props} />);
    await act(async () => press('rider-selfie-shutter').props.onPress());
    expect(riderApi.endShift).toHaveBeenCalled();
    expect(allText()).toContain('Allow location to go online.');
    await act(async () => press('rider-go-online-setup').props.onPress());
    expect(mockNavigation.replace).toHaveBeenCalledWith('PhoneSetup');
    expect(mockNavigation.goBack).not.toHaveBeenCalled();
  });

  it('never shows a crash text: a native failure without a known code gets the plain words', async () => {
    (riderApi.startShift as jest.Mock).mockResolvedValueOnce(shift);
    const crash = Object.assign(new Error('startForegroundService() not allowed due to mAllowStartForeground false'), {code: 'START_FAILED'});
    (riderOnlineService.start as jest.Mock).mockRejectedValueOnce(crash);
    await render(<GoOnlineScreen {...props} />);
    await act(async () => press('rider-selfie-shutter').props.onPress());
    expect(allText()).toContain('Something went wrong. Try again.');
    expect(allText()).not.toContain('mAllowStartForeground');
  });

  it("shows the server's message when this phone isn't the rider's bound phone", async () => {
    (riderApi.startShift as jest.Mock).mockRejectedValueOnce(
      new AppApiError('DEVICE_NOT_BOUND', "This phone isn't approved yet. Call rider support to approve it.", 409),
    );
    await render(<GoOnlineScreen {...props} />);
    await act(async () => press('rider-selfie-shutter').props.onPress());
    expect(allText()).toContain("This phone isn't approved yet. Call rider support to approve it.");
    expect(riderOnlineService.start).not.toHaveBeenCalled();
    expect(mockNavigation.goBack).not.toHaveBeenCalled();
  });

  it('closes without going online', async () => {
    await render(<GoOnlineScreen {...props} />);
    await act(async () => press('rider-go-online-close').props.onPress());
    expect(mockNavigation.goBack).toHaveBeenCalled();
    expect(ImagePicker.launchCameraAsync).not.toHaveBeenCalled();
  });
});

describe('Offer', () => {
  const offer: Offer = {
    offerId: 'o1',
    tripId: 't1',
    expiresAt: '2026-10-20T10:00:40Z',
    expiresInSec: 40,
    payPaise: 6700,
    pickupDistanceM: 2000,
    dropDistanceM: 4000,
    kitchenArea: 'Madhapur',
    customerLocality: 'Kondapur',
    estMinutes: 28,
    itemsCount: 2,
    payLines: [
      {label: 'base', amountPaise: 4000},
      {label: 'drop distance', amountPaise: 1800},
      {label: 'ride to the kitchen', amountPaise: 900},
    ],
  };
  const props = (received = Date.now()) => ({
    route: {key: 'Offer', name: 'Offer' as const, params: {offer, receivedAtMs: received}},
    navigation: mockNavigation as never,
  });

  it('puts the locked pay first as one amount, then distances and the route', async () => {
    // Fake timers hold the clock, so a slow render cannot take seconds off the 40 s countdown.
    jest.useFakeTimers();
    await render(<OfferScreen {...props()} />);
    const text = allText();
    // A slow first render under load can take a second or two off the 40 s countdown.
    expect(text).toMatch(/New order \| (40|39|38)s left \| You get at least \| ₹67 \| Plus any tip\. Pay is locked before you accept\./);
    // As drawn: the whole trip, the two legs side by side, then the kitchen and the drop area.
    expect(text).toContain(
      'Pay is locked before you accept. | 6.0 km in all | about 28 min | 2.0 km | To the kitchen | 4.0 km | Kitchen to customer | Madhapur | Kondapur | Drop area | Accept | Not this one',
    );
    // One amount: the parts the server sends are never listed.
    expect(text).not.toContain('base');
    expect(text).toContain('Saying no is free. Nothing is counted.');
    const pay = tree.root.findByProps({testID: 'rider-offer-pay'});
    expect(StyleSheet.flatten(pay.props.style)).toMatchObject({fontSize: 48, fontFamily: 'BarlowCondensed-ExtraBold'});
    expect(pay.props.adjustsFontSizeToFit).toBe(true);
  });

  it('says why the offer came to this rider, when the server says', async () => {
    const withReason = {...props(), route: {...props().route, params: {offer: {...offer, reason: {rule: 'FAIR' as const, place: 1, riders: 3, atOnce: 1, round: 1, bandM: 1500, bandRiders: 2, earnedPerHourPaise: 0, freeMinutes: 40}}, receivedAtMs: Date.now()}}};
    await render(<OfferScreen {...withReason} />);
    expect(allText()).toContain(
      "Kondapur | Drop area | Fair turns: free riders near the kitchen who have earned less per online hour today hear first. It's your turn. Only you are being asked right now. | Accept",
    );
    await render(<OfferScreen {...props()} />);
    expect(allText()).not.toContain('Fair turns');
    expect(allText()).toContain('Kondapur | Drop area | Accept');
  });

  it('tells a rider heading home how much nearer home the drop leaves them', async () => {
    const homeward = {rule: 'NEAREST' as const, place: 1, riders: 2, atOnce: 1, round: 1, homeNearerM: 3240};
    await render(<OfferScreen {...{...props(), route: {...props().route, params: {offer: {...offer, reason: homeward}, receivedAtMs: Date.now()}}}} />);
    expect(allText()).toContain("You're the nearest free rider. Only you are being asked right now. | On your way home: the drop leaves you 3.2 km nearer home. | Accept");
  });

  it('shows the food-ready row only when the kitchen has said, and the minutes to the kitchen only when the server sends them', async () => {
    const withTimes = (extra: Partial<Offer>) => ({...props(), route: {...props().route, params: {offer: {...offer, ...extra}, receivedAtMs: Date.now()}}});
    await render(<OfferScreen {...withTimes({})} />);
    expect(allText()).toContain('2.0 km | To the kitchen | 4.0 km | Kitchen to customer');
    expect(allText()).not.toContain('Food ready in');
    await render(<OfferScreen {...withTimes({foodReadyInMinutes: 8, pickupMinutes: 5})} />);
    expect(allText()).toContain('2.0 km · 5 min | To the kitchen | 4.0 km | Kitchen to customer | Madhapur | Kondapur | Drop area | Food ready in | about 8 min');
  });

  it('answers from the order card over another app as its own buttons do, for this offer only', async () => {
    const heard = () => (riderOnlineService.onOfferAnswer as jest.Mock).mock.calls.slice(-1)[0][0] as (answered: {offerId: string; answer: string}) => void;
    (riderApi.declineOffer as jest.Mock).mockResolvedValue(undefined);
    await render(<OfferScreen {...props()} />);
    await act(async () => heard()({offerId: 'another', answer: 'decline'}));
    expect(riderApi.declineOffer).not.toHaveBeenCalled();
    await act(async () => heard()({offerId: 'o1', answer: 'decline'}));
    expect(riderApi.declineOffer).toHaveBeenCalledWith('o1', 'rider-decline-o1-r1');
    expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);

    // Accept on the card: the same accept, and the trip opens.
    (riderApi.acceptOffer as jest.Mock).mockResolvedValueOnce({tripId: 't1'});
    await render(<OfferScreen {...props()} />);
    await act(async () => heard()({offerId: 'o1', answer: 'accept'}));
    expect(riderApi.acceptOffer).toHaveBeenCalledWith('o1', 'rider-accept-o1-r1');
    expect(mockNavigation.replace).toHaveBeenCalledWith('Trip');
  });

  it('declines for free and closes, once', async () => {
    jest.useFakeTimers();
    (riderApi.declineOffer as jest.Mock).mockResolvedValueOnce(undefined);
    await render(<OfferScreen {...props()} />);
    await act(async () => press('rider-offer-decline').props.onPress());
    expect(riderApi.declineOffer).toHaveBeenCalledWith('o1', 'rider-decline-o1-r1');
    // The offer's time running out afterwards never closes a second screen.
    await act(async () => {
      jest.advanceTimersByTime(41_000);
    });
    expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
  });

  it("holds the phone's Back while the offer is live, like an incoming call, and closes quietly when time runs out", async () => {
    jest.useFakeTimers();
    const remove = jest.fn();
    const backPress = jest.spyOn(BackHandler, 'addEventListener').mockImplementation(() => ({remove}));
    try {
      await render(<OfferScreen {...props()} />);
      expect(backPress).toHaveBeenCalledTimes(1);
      const [event, onBack] = backPress.mock.calls[0];
      expect(event).toBe('hardwareBackPress');
      // Handled, so the screen stays: the offer couldn't be opened again.
      expect((onBack as () => boolean)()).toBe(true);
      expect(mockNavigation.goBack).not.toHaveBeenCalled();
      expect(riderApi.declineOffer).not.toHaveBeenCalled();
      await act(async () => {
        jest.advanceTimersByTime(41_000);
      });
      // No "Offer expired": the screen just closes, and its buttons go so a late tap can't answer.
      expect(allText()).not.toContain('Too late by a moment');
      expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
      expect(press('rider-offer-accept')).toBeUndefined();
      expect(press('rider-offer-decline')).toBeUndefined();
      expect(riderApi.declineOffer).not.toHaveBeenCalled();
    } finally {
      backPress.mockRestore();
    }
  });

  it('tells TalkBack the time at 30, 20, 10 and 5 seconds only', async () => {
    jest.useFakeTimers();
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
    await render(<OfferScreen {...props()} />);
    for (let i = 0; i < 36; i += 1) {
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
    }
    expect(announce.mock.calls.map(([message]) => message)).toEqual(['30s left', '20s left', '10s left', '5s left']);
    announce.mockRestore();
  });

  it('says the offer expired when the server says so, and hides the buttons', async () => {
    (riderApi.acceptOffer as jest.Mock).mockRejectedValueOnce(new AppApiError('OFFER_EXPIRED', 'expired', 410));
    await render(<OfferScreen {...props()} />);
    await act(async () => press('rider-offer-accept').props.onPress());
    // As drawn: a pop-up says why, with Back to waiting; it still closes by itself.
    expect(allText()).toContain('Too late by a moment | The offer ended just before your tap reached us. Nothing is counted. | Back to waiting');
    expect(press('rider-offer-accept')).toBeUndefined();
    await act(async () => press('rider-offer-ended-back').props.onPress());
    expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
  });

  it("shows the server's words for a 409 that isn't a lost race", async () => {
    (riderApi.acceptOffer as jest.Mock).mockRejectedValueOnce(
      new AppApiError('TRIP_IN_PROGRESS', 'Finish your current trip before you take another order.', 409),
    );
    await render(<OfferScreen {...props()} />);
    await act(async () => press('rider-offer-accept').props.onPress());
    expect(allText()).toContain('Finish your current trip before you take another order.');
    expect(allText()).not.toContain('Order taken');
  });

  it('shows just the lock when the server sends no breakdown', async () => {
    await render(<OfferScreen {...props()} route={{key: 'Offer', name: 'Offer', params: {offer: {...offer, payLines: []}, receivedAtMs: Date.now()}}} />);
    expect(allText()).toContain('You get at least | ₹67 | Plus any tip. Pay is locked before you accept. | 6.0 km in all');
  });

  it("keeps rain mode's top-up inside the one amount, the server's total", async () => {
    const rainy = {...offer, payPaise: 8700, payLines: [...offer.payLines, {component: 'rain', label: 'rain top-up', amountPaise: 2000}]};
    await render(<OfferScreen {...props()} route={{key: 'Offer', name: 'Offer', params: {offer: rainy, receivedAtMs: Date.now()}}} />);
    expect(allText()).toContain('You get at least | ₹87 | Plus any tip. Pay is locked before you accept. | 6.0 km in all');
    expect(allText()).not.toContain('rain top-up');
  });

  it('says why when an Accept on its way fails after time ran out, then closes once', async () => {
    jest.useFakeTimers();
    let fail: (error: unknown) => void = () => undefined;
    (riderApi.acceptOffer as jest.Mock).mockImplementationOnce(() => new Promise((_resolve, reject) => (fail = reject)));
    await render(<OfferScreen {...props()} />);
    await act(async () => {
      press('rider-offer-accept').props.onPress();
    });
    await act(async () => {
      jest.advanceTimersByTime(41_000);
    });
    expect(mockNavigation.goBack).not.toHaveBeenCalled();
    await act(async () => fail(new AppApiError('NETWORK', 'Offline', undefined, undefined, true)));
    // No retry once the offer is over: the reason shows, then the screen closes.
    expect(allText()).toContain('No internet. Check your connection and try again.');
    expect(press('rider-offer-accept')).toBeUndefined();
    await act(async () => {
      jest.advanceTimersByTime(2_100);
    });
    expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
  });

  it("never closes a newer offer on the same screen with the old one's timer", async () => {
    jest.useFakeTimers();
    const client = await render(<OfferScreen {...props()} />);
    await act(async () => {
      jest.advanceTimersByTime(30_000);
    });
    const newer = {key: 'Offer', name: 'Offer' as const, params: {offer: {...offer, offerId: 'o2'}, receivedAtMs: Date.now()}};
    await act(async () =>
      tree.update(
        <QueryClientProvider client={client}>
          <RiderShellContext.Provider value={{riderId: 'r1', signOut}}>
            <OfferScreen {...props()} route={newer} />
          </RiderShellContext.Provider>
        </QueryClientProvider>,
      ),
    );
    await act(async () => {
      jest.advanceTimersByTime(15_000);
    });
    // The first offer's 40 s are over; the newer one still has 25 s.
    expect(mockNavigation.goBack).not.toHaveBeenCalled();
    await act(async () => {
      jest.advanceTimersByTime(26_000);
    });
    expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
  });

  it('lets an Accept already on its way finish when time runs out', async () => {
    jest.useFakeTimers();
    let answer: (trip: unknown) => void = () => undefined;
    (riderApi.acceptOffer as jest.Mock).mockImplementationOnce(() => new Promise(resolve => (answer = resolve)));
    await render(<OfferScreen {...props()} />);
    await act(async () => {
      press('rider-offer-accept').props.onPress();
    });
    await act(async () => {
      jest.advanceTimersByTime(41_000);
    });
    expect(mockNavigation.goBack).not.toHaveBeenCalled();
    await act(async () => answer({tripId: 't1'}));
    expect(mockNavigation.replace).toHaveBeenCalledWith('Trip');
    expect(mockNavigation.goBack).not.toHaveBeenCalled();
  });

  it('stops the ring and holds Decline while Accept is on its way; with no answer, the offer stays and both come back', async () => {
    let fail: (error: unknown) => void = () => undefined;
    (riderApi.acceptOffer as jest.Mock).mockImplementationOnce(() => new Promise((_resolve, reject) => (fail = reject)));
    await render(<OfferScreen {...props()} />);
    await act(async () => {
      press('rider-offer-accept').props.onPress();
    });
    expect(riderOnlineService.stopRinging).toHaveBeenCalledWith('o1');
    expect(press('rider-offer-decline').props.disabled).toBe(true);
    await act(async () => fail(new AppApiError('NETWORK', 'Offline', undefined, undefined, true)));
    expect(allText()).toContain('No internet. Check your connection and try again. | Accept | Not this one');
    expect(press('rider-offer-accept').props.disabled).toBe(false);
    expect(press('rider-offer-decline').props.disabled).toBe(false);
    // A second accept may go (the server gives the same trip to a repeat).
    (riderApi.acceptOffer as jest.Mock).mockResolvedValueOnce({tripId: 't1'});
    await act(async () => press('rider-offer-accept').props.onPress());
    expect(mockNavigation.replace).toHaveBeenCalledWith('Trip');
  });

  it('holds Accept once Decline is tapped', async () => {
    await render(<OfferScreen {...props()} />);
    await act(async () => press('rider-offer-decline').props.onPress());
    expect(press('rider-offer-accept').props.disabled).toBe(true);
  });

  it('counts down to the native deadline, so a push that came 8 s late shows 32 s, not 40', async () => {
    jest.useFakeTimers();
    const now = Date.now();
    await render(<OfferScreen {...props(now)} route={{...props(now).route, params: {offer, receivedAtMs: now, deadlineMs: now + 32_000}}} />);
    expect(allText()).toMatch(/New order \| (32|31|30)s left/);
  });
});
