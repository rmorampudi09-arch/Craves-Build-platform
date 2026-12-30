import {Alert, Linking} from 'react-native';

/** Starts a call. A device that cannot call (most iPads) shows the number instead of doing nothing. */
export function callPhone(phone: string): Promise<unknown> {
  return Linking.openURL(`tel:${phone}`).catch(() => Alert.alert('Calling is not available here', `Call ${phone} from your phone.`));
}
