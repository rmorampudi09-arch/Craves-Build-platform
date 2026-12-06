import {apiClient} from '../../core/http/apiClient';
import {publicApiClient} from '../../core/http/transport';
import {NOT_BUSY, busyUntil, kitchenLoadApi, parseKitchenLoad} from './kitchenLoad';

jest.mock('../../core/http/apiClient', () => ({apiClient: {put: jest.fn()}}));
jest.mock('../../core/http/transport', () => ({publicApiClient: {get: jest.fn()}}));

const KITCHEN = '11111111-1111-4111-8111-111111111111';
const NOW = Date.parse('2026-12-06T10:00:00Z');

describe('kitchen busy time', () => {
  beforeEach(() => jest.clearAllMocks());

  it('reads a busy kitchen, and treats off, ended or broken answers as not busy or invalid', () => {
    expect(parseKitchenLoad({kitchenId: KITCHEN, extraPrepMinutes: 20, until: '2026-12-06T15:30:00Z'}, NOW)).toEqual({
      extraMinutes: 20,
      until: '2026-12-06T15:30:00.000Z',
    });
    expect(parseKitchenLoad({extraPrepMinutes: 0, until: null}, NOW)).toBe(NOT_BUSY);
    expect(parseKitchenLoad({extraPrepMinutes: 20, until: '2026-12-06T09:00:00Z'}, NOW)).toBe(NOT_BUSY);
    expect(parseKitchenLoad({extraPrepMinutes: 20, until: null}, NOW)).toBe(NOT_BUSY);
    expect(parseKitchenLoad({extraPrepMinutes: 999, until: '2026-12-06T15:30:00Z'}, NOW)).toBeNull();
    expect(parseKitchenLoad(null, NOW)).toBeNull();
  });

  it('ends at 9 pm today, or 3 hours later once it is past 8 pm', () => {
    const at = (hour: number, minute = 0) => new Date(2026, 11, 6, hour, minute);
    expect(busyUntil(at(13, 15))).toEqual(at(21));
    expect(busyUntil(at(19, 59))).toEqual(at(21));
    expect(busyUntil(at(20, 0))).toEqual(at(23));
    expect(busyUntil(at(23, 30))).toEqual(new Date(2026, 11, 7, 2, 30));
  });

  it("reads any kitchen without signing in and sets the chef's own with an end time", async () => {
    (publicApiClient.get as jest.Mock).mockResolvedValue({data: {extraPrepMinutes: 0, until: null}});
    await expect(kitchenLoadApi.get(KITCHEN)).resolves.toBe(NOT_BUSY);
    expect((publicApiClient.get as jest.Mock).mock.calls[0][0]).toBe(
      `/api/v1/advanced/kitchen-capacity/kitchens/${KITCHEN}/load`,
    );

    const now = new Date(2026, 11, 6, 13, 0);
    const until = new Date(2026, 11, 6, 21, 0).toISOString();
    (apiClient.put as jest.Mock).mockResolvedValue({data: {extraPrepMinutes: 20, until: new Date(Date.now() + 3_600_000).toISOString()}});
    await expect(kitchenLoadApi.set(20, now)).resolves.toMatchObject({extraMinutes: 20});
    expect(apiClient.put).toHaveBeenCalledWith('/api/v1/advanced/kitchen-capacity/chef/load', {extraPrepMinutes: 20, until});
  });
});
