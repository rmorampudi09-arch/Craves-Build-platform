import {Platform, Vibration} from 'react-native';
import * as Haptics from 'expo-haptics';
import {chefHaptics} from './chefHaptics';

describe('chef last-chance haptics', () => {
  const originalOS = Platform.OS;
  afterEach(() => { Platform.OS = originalOS; jest.restoreAllMocks(); jest.clearAllMocks(); });
  it('vibrates 400 ms on Android', () => {
    Platform.OS = 'android';
    const vibrate = jest.spyOn(Vibration, 'vibrate').mockImplementation(() => undefined);
    chefHaptics.lastChanceBeat();
    expect(vibrate).toHaveBeenCalledWith(400);
  });
  it('gives a warning notification haptic on iOS', () => {
    Platform.OS = 'ios';
    chefHaptics.lastChanceBeat();
    expect(Haptics.notificationAsync).toHaveBeenCalledWith(Haptics.NotificationFeedbackType.Warning);
  });
  it('never throws when the hardware fails', () => {
    Platform.OS = 'android';
    jest.spyOn(Vibration, 'vibrate').mockImplementation(() => { throw new Error('no'); });
    expect(() => chefHaptics.lastChanceBeat()).not.toThrow();
  });
});
