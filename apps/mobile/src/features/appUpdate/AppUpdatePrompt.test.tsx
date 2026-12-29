import React from 'react';
import {AppState, Linking, Modal, NativeModules} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {AppUpdatePrompt} from './AppUpdatePrompt';

jest.mock('../../design/reducedMotion', () => ({useReducedMotionPreference: () => true}));
jest.mock('react-native-safe-area-context', () => ({useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

describe('AppUpdatePrompt', () => {
  const native = {isAvailable: jest.fn(), start: jest.fn()};
  let tree: renderer.ReactTestRenderer;
  let changeState: (state: string) => void;
  let openURL: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    NativeModules.CravesAppUpdate = native;
    native.isAvailable.mockResolvedValue(true);
    native.start.mockResolvedValue(true);
    openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined as never);
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_, listener) => {
      changeState = listener as (state: string) => void;
      return {remove: jest.fn()} as never;
    });
  });
  afterEach(() => {
    act(() => tree.unmount());
    jest.restoreAllMocks();
  });

  const show = () => act(async () => {
    tree = renderer.create(<AppUpdatePrompt />);
  });
  const visible = () => tree.root.findByType(Modal).props.visible;
  const press = (label: string) => act(async () => {
    tree.root.findAll(node => typeof node.type !== 'string' && node.props.label === label)[0].props.onPress();
  });

  it('shows only when Google Play has a newer version', async () => {
    await show();
    expect(visible()).toBe(true);
    act(() => tree.unmount());
    native.isAvailable.mockResolvedValue(false);
    await show();
    expect(visible()).toBe(false);
  });

  it('stays quiet where the native module is missing (iOS)', async () => {
    delete NativeModules.CravesAppUpdate;
    await show();
    expect(visible()).toBe(false);
  });

  it('Update opens the Play update screen and does not also open the store page', async () => {
    await show();
    await press('Update');
    expect(native.start).toHaveBeenCalledTimes(1);
    expect(openURL).not.toHaveBeenCalled();
    expect(visible()).toBe(false);
  });

  it('Update falls back to the store page, then to the web page', async () => {
    native.start.mockResolvedValue(false);
    openURL.mockRejectedValueOnce(new Error('no Play Store'));
    await show();
    await press('Update');
    expect(openURL.mock.calls.map(call => call[0])).toEqual([
      'market://details?id=com.cravesapp',
      'https://play.google.com/store/apps/details?id=com.cravesapp',
    ]);
  });

  it('Later closes it until the app is opened again, not after a short trip to another app', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(0);
    await show();
    await press('Later');
    expect(native.start).not.toHaveBeenCalled();
    const leaveFor = (minutes: number) => act(async () => {
      changeState('background');
      now.mockReturnValue(Date.now() + minutes * 60_000);
      changeState('active');
    });
    await leaveFor(5);
    expect(visible()).toBe(false);
    await leaveFor(31);
    expect(visible()).toBe(true);
  });
});
