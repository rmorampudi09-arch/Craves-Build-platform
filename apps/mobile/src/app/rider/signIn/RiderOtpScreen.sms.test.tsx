// A live build fills in the sign-in code from its SMS (SMS User Consent API, or with no tap the SMS Retriever for the
// rider template; RiderSmsCodeModule) and checks it at once.
import React from 'react';
import {Text} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {AppApiError} from '../../../core/http/apiError';
import {RiderOtpScreen} from './RiderOtpScreen';

const mockSession = {
  beginPhone: jest.fn(async (_phone: string) => ({autoRead: false})),
  confirmOtp: jest.fn(async (_code: string, _beforeEntry?: () => Promise<void>) => undefined),
};
const mockSms = {onCode: (_code: string) => undefined as void, started: true, starts: 0, stops: 0, modes: [] as boolean[]};

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
jest.mock('../useRiderSession', () => ({useRiderSession: () => mockSession}));
jest.mock('../../../features/rider/riderConfig', () => ({
  ...jest.requireActual('../../../features/rider/riderConfig'),
  riderApiMode: 'live',
  isDemo: false,
}));
jest.mock('../../../features/rider/native/smsCode', () => ({
  listenForSmsCode: (onCode: (code: string) => void, autoRead = false) => {
    mockSms.onCode = onCode;
    mockSms.starts += 1;
    mockSms.modes.push(autoRead);
    return {started: Promise.resolve(mockSms.started), stop: () => (mockSms.stops += 1)};
  },
}));

jest.setTimeout(30_000);

const navigation = {goBack: jest.fn()};
const props = {route: {key: 'Otp', name: 'Otp' as const, params: {phone: '+919848012345'}}, navigation: navigation as never};
let tree: renderer.ReactTestRenderer | undefined;

const allText = () =>
  tree!.root
    .findAllByType(Text)
    .map(node => [node.props.children].flat().join(''))
    .join(' | ');
const press = (testID: string) => tree!.root.findAll(node => node.props.testID === testID && typeof node.props.onPress === 'function')[0];
const codeInput = () => tree!.root.findByProps({testID: 'rider-code-input'});
/** Moves fake time on, as the screen's beats and the countdown need. */
const wait = (ms: number) =>
  act(async () => {
    jest.advanceTimersByTime(ms);
  });

async function render(autoRead?: boolean) {
  const route = {...props.route, params: {...props.route.params, autoRead}};
  await act(async () => {
    tree = renderer.create(<RiderOtpScreen {...props} route={route} />);
  });
}

function close() {
  act(() => tree?.unmount());
  tree = undefined;
}

beforeEach(() => {
  mockSession.confirmOtp.mockReset().mockResolvedValue(undefined);
  mockSession.beginPhone.mockReset().mockResolvedValue({autoRead: false});
  Object.assign(mockSms, {started: true, starts: 0, stops: 0, modes: []});
});

afterEach(() => {
  close();
  jest.useRealTimers();
});

it('says to tap Allow, fills in the code from the SMS and checks it without a tap', async () => {
  jest.useFakeTimers();
  await render();
  expect(allText()).toContain('When the SMS comes, tap Allow and the code fills in by itself.');
  await act(async () => mockSms.onCode('482615'));
  expect(codeInput().props.value).toBe('482615');
  // The SMS's code shows as filled for a beat, then it is checked.
  expect(allText()).toContain('Code filled from SMS');
  expect(allText()).not.toContain('tap Allow');
  expect(mockSession.confirmOtp).not.toHaveBeenCalled();
  await wait(500);
  expect(mockSession.confirmOtp).toHaveBeenCalledTimes(1);
  expect(mockSession.confirmOtp).toHaveBeenCalledWith('482615', expect.any(Function));
});

it('waits for the new SMS after a resend, and stops waiting when the screen closes', async () => {
  jest.useFakeTimers();
  try {
    await render();
    expect(mockSms.starts).toBe(1);
    for (let i = 0; i < 31; i += 1) {
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
    }
    await act(async () => press('rider-resend').props.onPress());
    expect(mockSession.beginPhone).toHaveBeenCalledWith('+919848012345');
    expect(mockSms.starts).toBe(2);
    expect(mockSms.stops).toBe(1);
    close();
    expect(mockSms.stops).toBe(2);
  } finally {
    jest.useRealTimers();
  }
});

it('checks one code at a time: a code changed meanwhile is checked once the first answer is in', async () => {
  jest.useFakeTimers();
  let answer!: (error: unknown) => void;
  mockSession.confirmOtp.mockImplementationOnce(() => new Promise((_, wrong) => (answer = wrong)));
  await render();
  await act(async () => codeInput().props.onChangeText('482615'));
  // The SMS arrives while the typed code is being checked.
  await act(async () => mockSms.onCode('482616'));
  expect(mockSession.confirmOtp.mock.calls.map(([code]) => code)).toEqual(['482615']);
  expect(tree!.root.findAll(node => node.props.testID === 'rider-code-checking').length).toBeGreaterThan(0);
  await act(async () => answer(new AppApiError('OTP_INVALID', 'wrong', 422)));
  // The answer was about the typed code, no longer on screen: no red boxes over the SMS's code.
  expect(allText()).not.toContain('Wrong code.');
  await wait(500);
  expect(mockSession.confirmOtp.mock.calls.map(([code]) => code)).toEqual(['482615', '482616']);
});

it('never checks the same code twice by itself; when a check got no answer, a new code is offered at once', async () => {
  mockSession.confirmOtp.mockRejectedValueOnce(new AppApiError('OTP_INVALID', 'wrong', 422));
  await render();
  await act(async () => codeInput().props.onChangeText('482615'));
  expect(allText()).toContain('Wrong code. Try again.');
  await act(async () => mockSms.onCode('482615'));
  expect(mockSession.confirmOtp).toHaveBeenCalledTimes(1);
  // A wrong code is never offered again.
  expect(tree!.root.findAll(node => node.props.testID === 'rider-verify')).toHaveLength(0);
  // No signal while checking the next code: sign-in dropped that code (authService), so Resend shows before the 30 s.
  mockSession.confirmOtp.mockRejectedValueOnce(new AppApiError('NETWORK_ERROR', 'We could not reach Craves. Check your connection and try again.'));
  await act(async () => codeInput().props.onChangeText('482616'));
  expect(allText()).toContain('No internet. Check your connection and try again.');
  expect(mockSession.confirmOtp).toHaveBeenCalledTimes(2);
  await act(async () => press('rider-resend').props.onPress());
  expect(mockSession.beginPhone).toHaveBeenCalledWith('+919848012345');
  expect(codeInput().props.value).toBe('');
});

it('after the rate limit keeps the code: Try again (or the keyboard\'s Done) checks it once more, and Resend waits', async () => {
  mockSession.confirmOtp.mockRejectedValueOnce(new AppApiError('OTP_RATE_LIMIT', 'Too many tries. Wait a few minutes and try again.', 429));
  await render();
  await act(async () => codeInput().props.onChangeText('482615'));
  expect(allText()).toContain('Too many tries.');
  expect(tree!.root.findAll(node => node.props.testID === 'rider-resend')).toHaveLength(0);
  await act(async () => press('rider-verify').props.onPress());
  expect(mockSession.confirmOtp).toHaveBeenCalledTimes(2);
  expect(mockSession.confirmOtp).toHaveBeenLastCalledWith('482615', expect.any(Function));
  // A code found wrong is never sent again by the Done key.
  mockSession.confirmOtp.mockRejectedValueOnce(new AppApiError('OTP_INVALID', 'wrong', 422));
  await act(async () => codeInput().props.onChangeText('482616'));
  await act(async () => codeInput().props.onSubmitEditing?.());
  expect(mockSession.confirmOtp).toHaveBeenCalledTimes(3);
});

it('checks a code again when it is typed back after its answer came for a code no longer on screen', async () => {
  let answer!: (error: unknown) => void;
  mockSession.confirmOtp.mockImplementationOnce(() => new Promise((_, wrong) => (answer = wrong)));
  await render();
  await act(async () => codeInput().props.onChangeText('482615'));
  // One digit taken back while it is being checked; the answer is about the old code.
  await act(async () => codeInput().props.onChangeText('48261'));
  await act(async () => answer(new AppApiError('NETWORK_ERROR', 'offline')));
  expect(allText()).not.toContain('No internet');
  await act(async () => codeInput().props.onChangeText('482615'));
  expect(mockSession.confirmOtp).toHaveBeenCalledTimes(2);
});

it('reads the rider template SMS with no tap and no Allow sheet, and never asks for both', async () => {
  jest.useFakeTimers();
  await render(true);
  expect(mockSms.modes).toEqual([true]);
  expect(allText()).not.toContain('tap Allow');
  await act(async () => mockSms.onCode('482615'));
  expect(codeInput().props.value).toBe('482615');
  // The picture of the SMS shows the code it brought.
  expect(tree!.root.findByProps({testID: 'rider-sms-picture'}).findAllByType(Text).map(node => node.props.children)).toContain('482615');
  await wait(500);
  expect(mockSession.confirmOtp).toHaveBeenCalledWith('482615', expect.any(Function));
});

it('follows the server after a resend: one-tap Allow when the SMS no longer carries the app hash', async () => {
  jest.useFakeTimers();
  try {
    await render(true);
    for (let i = 0; i < 31; i += 1) {
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
    }
    await act(async () => press('rider-resend').props.onPress());
    // Listening restarts in the mode the new answer gives; every earlier listener has stopped (never two at once).
    expect(mockSms.modes[0]).toBe(true);
    expect(mockSms.modes[mockSms.modes.length - 1]).toBe(false);
    expect(mockSms.stops).toBe(mockSms.starts - 1);
    expect(allText()).toContain('tap Allow');
  } finally {
    jest.useRealTimers();
  }
});

it('says nothing about the SMS where the phone cannot read it, and the rider types the code', async () => {
  mockSms.started = false;
  await render();
  expect(allText()).not.toContain('tap Allow');
  await act(async () => codeInput().props.onChangeText('482615'));
  expect(mockSession.confirmOtp).toHaveBeenCalledWith('482615', expect.any(Function));
});

describe('listenForSmsCode on a phone', () => {
  it('passes on only a 6-digit code from the rider app, and stops listening', () => {
    jest.isolateModules(() => {
      const rn = require('react-native');
      const start = jest.fn(async () => true);
      const startRetriever = jest.fn(async () => true);
      const stop = jest.fn();
      const os = rn.Platform.OS;
      rn.Platform.OS = 'android';
      rn.NativeModules.CravesRiderSmsCode = {start, startRetriever, stop};
      try {
        // The real module (this file mocks it for the screen tests above).
        const {listenForSmsCode, SMS_CODE_EVENT} = jest.requireActual('../../../features/rider/native/smsCode');
        const codes: string[] = [];
        const sms = listenForSmsCode((code: string) => codes.push(code));
        rn.DeviceEventEmitter.emit(SMS_CODE_EVENT, '482615');
        rn.DeviceEventEmitter.emit(SMS_CODE_EVENT, 'not a code');
        rn.DeviceEventEmitter.emit(SMS_CODE_EVENT, '4826150');
        expect(codes).toEqual(['482615']);
        expect(start).toHaveBeenCalled();
        sms.stop();
        rn.DeviceEventEmitter.emit(SMS_CODE_EVENT, '111111');
        expect(codes).toEqual(['482615']);
        expect(stop).toHaveBeenCalled();
        // The rider template's SMS: the Retriever only, never the Allow sheet too.
        expect(startRetriever).not.toHaveBeenCalled();
        listenForSmsCode(() => undefined, true).stop();
        expect(startRetriever).toHaveBeenCalledTimes(1);
        expect(start).toHaveBeenCalledTimes(1);
      } finally {
        delete rn.NativeModules.CravesRiderSmsCode;
        rn.Platform.OS = os;
      }
    });
  });
});
