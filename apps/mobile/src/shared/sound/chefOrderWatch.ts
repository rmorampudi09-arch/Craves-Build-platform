import AsyncStorage from '@react-native-async-storage/async-storage';
import {NativeModules, PermissionsAndroid, Platform} from 'react-native';

/**
 * Android: keeps the app checking for orders while a chef has it behind another app or the phone locked, and rings for
 * a new order (native ChefOrderWatch). Elsewhere, and in builds without the native part, every call does nothing.
 */
interface NativeWatch {
  start(title: string, body: string): void;
  stop(): void;
  alert(title: string, body: string): void;
  clearAlert(): void;
  runsFreely(): Promise<boolean>;
  askToRunFreely(): void;
}

const native: NativeWatch | null =
  Platform.OS === 'android' ? ((NativeModules.CravesChefOrderWatch as NativeWatch | undefined) ?? null) : null;

// shortcut: background listening is off for the first Play release (Play wants a foreground service declaration with a
// video); to turn it on, set true and restore ChefOrderWatchService + the FOREGROUND_SERVICE permissions in AndroidManifest.xml.
const BACKGROUND_WATCH = false;
const watching = native !== null && BACKGROUND_WATCH;

const telugu = (() => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale.toLowerCase().startsWith('te');
  } catch {
    return false;
  }
})();
const words = telugu
  ? {
      kitchen: 'Craves కిచెన్',
      listening: 'కొత్త ఆర్డర్ల కోసం వింటోంది',
      newOrder: 'కొత్త ఆర్డర్ వచ్చింది',
      open: 'అంగీకరించడానికి Craves తెరవండి.',
    }
  : {
      kitchen: 'Craves kitchen',
      listening: 'Listening for new orders',
      newOrder: 'New order',
      open: 'Open Craves to accept it.',
    };

const ASKED_KEY = 'craves.chefOrderWatch.askedToRunFreely';

/** Starts listening. Asks for notifications (Android 13+) and, once per install, to run in the background. */
async function start(): Promise<void> {
  if (!watching || !native) return;
  try {
    if (Number(Platform.Version) >= 33) {
      await PermissionsAndroid.request('android.permission.POST_NOTIFICATIONS' as never);
    }
    native.start(words.kitchen, words.listening);
    if (!(await native.runsFreely()) && (await AsyncStorage.getItem(ASKED_KEY)) === null) {
      await AsyncStorage.setItem(ASKED_KEY, '1');
      native.askToRunFreely();
    }
  } catch {
    // Listening in the background is an extra: the kitchen screen works without it.
  }
}

export const chefOrderWatch = {
  /** True where the app can keep checking for orders in the background. */
  available: watching,
  start,
  stop: () => {
    if (watching) native?.stop();
  },
  newOrder: () => native?.alert(words.newOrder, words.open),
  clearAlert: () => native?.clearAlert(),
};
