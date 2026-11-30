import AsyncStorage from '@react-native-async-storage/async-storage';
import {missedOrderDismissals} from './missedOrderDismissals';

jest.mock('@react-native-async-storage/async-storage', () => {
  const store = new Map<string, string>();
  return {
    __esModule: true,
    default: {
      getItem: jest.fn(async (k: string) => store.get(k) ?? null),
      setItem: jest.fn(async (k: string, v: string) => {
        store.set(k, v);
      }),
    },
  };
});

describe('missedOrderDismissals', () => {
  it('dismissedOrdersAreRemembered', async () => {
    await missedOrderDismissals.dismiss('a');
    await missedOrderDismissals.dismiss('b');
    expect([...(await missedOrderDismissals.load())]).toEqual(expect.arrayContaining(['a', 'b']));
  });

  it('keeps only the 50 most recent', async () => {
    for (let i = 0; i < 55; i += 1) {
      await missedOrderDismissals.dismiss(`o${i}`);
    }
    const ids = await missedOrderDismissals.load();
    expect(ids.size).toBe(50);
    expect(ids.has('o54')).toBe(true);
    expect(ids.has('o0')).toBe(false);
  });

  it('storageFailureDoesNotThrow', async () => {
    (AsyncStorage.getItem as jest.Mock).mockRejectedValueOnce(new Error('disk'));
    await expect(missedOrderDismissals.load()).resolves.toEqual(new Set());
    (AsyncStorage.getItem as jest.Mock).mockRejectedValueOnce(new Error('disk'));
    (AsyncStorage.setItem as jest.Mock).mockRejectedValueOnce(new Error('disk'));
    await expect(missedOrderDismissals.dismiss('x')).resolves.toBeUndefined();
  });
});
