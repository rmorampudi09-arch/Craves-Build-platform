import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = 'craves:chef-missed-dismissed:v1';
const KEEP = 50;

async function read(): Promise<string[]> {
  try {
    const parsed: unknown = JSON.parse((await AsyncStorage.getItem(KEY)) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

/** Missed-order notices the chef has closed. Storage trouble means the notice shows again, never an error. */
export const missedOrderDismissals = {
  async load(): Promise<ReadonlySet<string>> {
    return new Set(await read());
  },
  async dismiss(orderId: string): Promise<void> {
    try {
      const ids = [...(await read()).filter(id => id !== orderId), orderId].slice(-KEEP);
      await AsyncStorage.setItem(KEY, JSON.stringify(ids));
    } catch {
      // Nothing to do: the notice will simply show again.
    }
  },
};
