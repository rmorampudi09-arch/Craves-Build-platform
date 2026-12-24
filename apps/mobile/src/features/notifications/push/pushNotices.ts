import React from 'react';
import {PermissionsAndroid, Platform} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  deleteToken,
  getInitialNotification,
  getMessaging,
  getToken,
  onNotificationOpenedApp,
  onTokenRefresh,
} from '@react-native-firebase/messaging';
import {isInboundResourceId, type InboundAuthorizedRole, type InboundRouteCandidate} from '../../../app/navigation/inboundRouting';
import {httpClient} from '../../../core/http/httpClient';
import {CUSTOMER_APP_VERSION} from '../../customerSettings/domain/customerSettingsChildModel';

/**
 * Notices on the phone while Craves is closed: this phone's address goes to the server, which sends a copy of every in-app
 * notice to it (notification-service, Firebase Cloud Messaging). Android shows them by itself.
 * shortcut: Android only; an iPhone needs an Apple push key in Firebase and the push entitlement first.
 */
const available = Platform.OS === 'android';
const PERMISSION = 'android.permission.POST_NOTIFICATIONS' as never;
const ASKED_KEY = 'craves.push.asked';
const REGISTERED_KEY = 'craves.push.registered';

export interface PushNotice {
  /** The side of the app it was sent to; null when the server did not say. */
  role: InboundAuthorizedRole | null;
  open: InboundRouteCandidate;
}

/** The notice text is shown by Android; only what a tap opens is read here, and anything unknown opens the notices page. */
export function readPushNotice(message: {data?: unknown} | null): PushNotice | null {
  if (!message) return null;
  const data = (message.data ?? {}) as Record<string, unknown>;
  const role = data.role === 'CUSTOMER' || data.role === 'CHEF' ? data.role : null;
  const id = data.targetId;
  if (isInboundResourceId(id)) {
    if (data.targetType === 'ORDER') return {role, open: {kind: 'ORDER', orderId: id}};
    if (data.targetType === 'DELIVERY') return {role, open: {kind: 'DELIVERY', orderId: id}};
    if (data.targetType === 'KITCHEN' && role !== 'CHEF') return {role, open: {kind: 'KITCHEN', kitchenId: id}};
  }
  return {role, open: {kind: 'NOTICES'}};
}

/** Whether Android lets Craves show notices. Before Android 13 there is nothing to ask. */
export async function phoneAllowsNotices(): Promise<boolean> {
  return available && (Number(Platform.Version) < 33 || (await PermissionsAndroid.check(PERMISSION)));
}

// One at a time: signing out forgets the address, and the next sign-in must not pass it.
let queue: Promise<unknown> = Promise.resolve();
const inTurn = (step: () => Promise<unknown>): Promise<void> => {
  // Notices on the phone are an extra: without them every notice is still in the app.
  queue = queue.then(step).catch(() => undefined);
  return queue.then(() => undefined);
};

const register = () =>
  inTurn(async () => {
    if (!(await phoneAllowsNotices())) return;
    const deviceToken = await getToken(getMessaging());
    await AsyncStorage.setItem(REGISTERED_KEY, '1');
    await httpClient.post('/api/v1/notifications/devices', {platform: 'ANDROID', deviceToken, appVersion: CUSTOMER_APP_VERSION});
  });

/** After sign-out the old address stops working, so the last person's notices never show on this phone. */
const forget = () =>
  inTurn(async () => {
    if (!available || !(await AsyncStorage.getItem(REGISTERED_KEY))) return;
    await deleteToken(getMessaging());
    await AsyncStorage.removeItem(REGISTERED_KEY);
  });

/** Asks once per install, at a moment the person waits for news: a chef's kitchen, or an order on its way. */
export async function askForPushNotices(): Promise<void> {
  try {
    if (!available || (await phoneAllowsNotices()) || (await AsyncStorage.getItem(ASKED_KEY))) return;
    await AsyncStorage.setItem(ASKED_KEY, '1');
    if ((await PermissionsAndroid.request(PERMISSION)) === PermissionsAndroid.RESULTS.GRANTED) await register();
  } catch {
    // The next app start registers when the person allowed it.
  }
}

/** Keeps the server's address for this phone right: on sign-in, on every start, when Firebase changes it, and on sign-out. */
export function usePushRegistration(signedOut: boolean, role: InboundAuthorizedRole | null): void {
  React.useEffect(() => {
    if (!available) return undefined;
    if (signedOut) {
      void forget();
      return undefined;
    }
    if (!role) return undefined;
    void register();
    if (role === 'CHEF') void askForPushNotices();
    return onTokenRefresh(getMessaging(), () => {
      void register();
    });
  }, [role, signedOut]);
}

/** The notice whose tap started the app. */
export async function initialPushNotice(): Promise<PushNotice | null> {
  try {
    return available ? readPushNotice(await getInitialNotification(getMessaging())) : null;
  } catch {
    return null;
  }
}

/** A tap while the app was behind another one. */
export function onPushNoticeOpened(open: (notice: PushNotice) => void): () => void {
  if (!available) return () => undefined;
  return onNotificationOpenedApp(getMessaging(), message => {
    const notice = readPushNotice(message);
    if (notice) open(notice);
  });
}
