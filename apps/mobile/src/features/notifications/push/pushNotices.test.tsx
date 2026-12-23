import React from 'react';
import {PermissionsAndroid, Platform, Switch, Text} from 'react-native';
import renderer, {act} from 'react-test-renderer';

const mockStore = new Map<string, string>();
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async (key: string) => mockStore.get(key) ?? null),
    setItem: jest.fn(async (key: string, value: string) => {
      mockStore.set(key, value);
    }),
    removeItem: jest.fn(async (key: string) => {
      mockStore.delete(key);
    }),
  },
}));
const mockDeleteToken = jest.fn(async () => undefined);
const mockOpened: {handler?: (message: unknown) => void} = {};
jest.mock(
  '@react-native-firebase/messaging',
  () => ({
    getMessaging: () => 'messaging',
    getToken: jest.fn(async () => 'token-1'),
    deleteToken: () => mockDeleteToken(),
    getInitialNotification: jest.fn(async () => null),
    onNotificationOpenedApp: (_messaging: unknown, handler: (message: unknown) => void) => {
      mockOpened.handler = handler;
      return () => undefined;
    },
    onTokenRefresh: jest.fn(() => () => undefined),
  }),
  {virtual: true},
);
const mockPost = jest.fn(async (..._args: unknown[]) => ({}));
jest.mock('../../../core/http/httpClient', () => ({httpClient: {post: (...args: unknown[]) => mockPost(...args), get: jest.fn(), put: jest.fn()}}));
const mockPrefs = {list: jest.fn(), set: jest.fn()};
jest.mock('../../chefPreferences/api/notificationPreferencesApi', () => ({
  notificationPreferencesApi: {list: () => mockPrefs.list(), set: (...args: unknown[]) => mockPrefs.set(...args)},
  isChannelEnabled: (saved: {enabled: boolean}[]) => saved[0]?.enabled ?? true,
}));

// The module reads the platform once, when it loads.
Platform.OS = 'android';
Object.defineProperty(Platform, 'Version', {configurable: true, get: () => 34});
const push = require('./pushNotices') as typeof import('./pushNotices');
const {PushNoticesRow} = require('./PushNoticesRow') as typeof import('./PushNoticesRow');

const ORDER = '22222222-2222-4222-8222-222222222222';
const flush = () => act(async () => new Promise(resolve => setTimeout(() => resolve(undefined), 5)));
let check: jest.SpyInstance;
let request: jest.SpyInstance;

function Probe({signedOut, role}: {signedOut: boolean; role: 'CUSTOMER' | 'CHEF' | null}) {
  push.usePushRegistration(signedOut, role);
  return null;
}

describe('push notices', () => {
  beforeEach(() => {
    mockStore.clear();
    jest.clearAllMocks();
    check = jest.spyOn(PermissionsAndroid, 'check').mockResolvedValue(true);
    request = jest.spyOn(PermissionsAndroid, 'request').mockResolvedValue('granted' as never);
  });

  it('opens only pages it knows, from ids the server issues', () => {
    const read = (data: unknown) => push.readPushNotice({data});
    expect(read({role: 'CHEF', targetType: 'ORDER', targetId: ORDER})).toEqual({role: 'CHEF', open: {kind: 'ORDER', orderId: ORDER}});
    expect(read({role: 'CUSTOMER', targetType: 'DELIVERY', targetId: ORDER})).toEqual({role: 'CUSTOMER', open: {kind: 'DELIVERY', orderId: ORDER}});
    expect(read({role: 'ADMIN', targetType: 'ORDER', targetId: '../x'})).toEqual({role: null, open: {kind: 'NOTICES'}});
    expect(read(undefined)).toEqual({role: null, open: {kind: 'NOTICES'}});
    expect(push.readPushNotice(null)).toBeNull();
    const open = jest.fn();
    push.onPushNoticeOpened(open);
    mockOpened.handler!({data: {role: 'CHEF', targetType: 'PAYOUT'}});
    expect(open).toHaveBeenCalledWith({role: 'CHEF', open: {kind: 'NOTICES'}});
  });

  it('gives the server the phone address after sign-in and drops it after sign-out', async () => {
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(<Probe role="CUSTOMER" signedOut={false} />);
    });
    await flush();
    expect(mockPost).toHaveBeenCalledWith('/api/v1/notifications/devices', expect.objectContaining({platform: 'ANDROID', deviceToken: 'token-1'}));
    expect(request).not.toHaveBeenCalled();
    act(() => tree.update(<Probe role={null} signedOut />));
    await flush();
    expect(mockDeleteToken).toHaveBeenCalledTimes(1);
    act(() => tree.unmount());
  });

  it('asks a chef once, and sends nothing without a yes', async () => {
    check.mockResolvedValue(false);
    request.mockResolvedValue('denied' as never);
    act(() => {
      renderer.create(<Probe role="CHEF" signedOut={false} />);
    });
    await flush();
    await push.askForPushNotices();
    expect(request).toHaveBeenCalledTimes(1);
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('saves the switch, and says when Android itself has it off', async () => {
    check.mockResolvedValue(false);
    mockPrefs.list.mockResolvedValue([{enabled: true}]);
    mockPrefs.set.mockResolvedValue({channel: 'PUSH', enabled: false});
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(<PushNoticesRow />);
    });
    await flush();
    const texts = () => tree.root.findAllByType(Text).map(node => node.props.children);
    expect(texts()).toContain('Off in your phone’s settings. Open settings');
    expect(tree.root.findByType(Switch).props.value).toBe(true);
    act(() => tree.root.findByType(Switch).props.onValueChange(false));
    await flush();
    expect(mockPrefs.set).toHaveBeenCalledWith('PUSH', false);
    expect(tree.root.findByType(Switch).props.value).toBe(false);
    act(() => tree.unmount());
  });
});
