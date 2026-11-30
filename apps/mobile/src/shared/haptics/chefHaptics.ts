import {Platform, Vibration} from 'react-native';

const LAST_CHANCE_VIBRATION_MS = 400;

/** One alarm pulse; optional hardware feedback must never break the order screen. */
function lastChanceBeat(): void {
  try {
    if (Platform.OS === 'android') {
      Vibration.vibrate(LAST_CHANCE_VIBRATION_MS);
    } else if (Platform.OS === 'ios') {
      const haptics: typeof import('expo-haptics') = require('expo-haptics');
      void haptics.notificationAsync(haptics.NotificationFeedbackType.Warning).catch(() => undefined);
    }
  } catch {
    // Missing native module and unsupported hardware are safe no-ops.
  }
}

export const chefHaptics = {lastChanceBeat};
