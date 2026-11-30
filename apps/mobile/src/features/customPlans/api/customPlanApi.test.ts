import {AppApiError} from '../../../core/http/apiError';
import {httpClient} from '../../../core/http/httpClient';
import {customPlanApi} from './customPlanApi';

jest.mock('../../../core/http/httpClient', () => ({
  httpClient: {get: jest.fn(), post: jest.fn()},
}));

const get = httpClient.get as jest.Mock;
const post = httpClient.post as jest.Mock;

const suggestion = {
  id: 's1',
  kind: 'SWAP',
  menuItemId: null,
  itemName: null,
  unitPrice: null,
  isoDayOfWeek: 2,
  mealSlotCode: 'DINNER',
  swapWithMealId: 'm2',
  note: null,
  status: 'WAITING_CUSTOMER',
};
const meal = {
  id: 'm1',
  isoDayOfWeek: 1,
  mealSlotCode: 'LUNCH',
  chefIdentityId: 'c1',
  kitchenId: 'k1',
  kitchenName: 'Lakshmi Foods',
  menuItemId: 'd1',
  itemName: 'Thali',
  quantity: 1,
  unitPrice: 120,
  status: 'SWAP_ASKED',
  answerBy: null,
  replacementUsed: false,
  suggestion,
};
const request = (id: string, status = 'WAITING') => ({
  id,
  status,
  closeReason: null,
  billingPeriod: 'WEEKLY',
  weeks: 1,
  deliveryAddressId: 'a1',
  payBy: null,
  weeklyPrice: '120.00',
  totalPrice: 120,
  currency: 'INR',
  createdAt: '2026-12-01T10:00:00Z',
  meals: [meal],
  extraKey: true,
});

beforeEach(() => jest.clearAllMocks());

describe('customPlanApi', () => {
  it('config404MeansOff', async () => {
    get.mockRejectedValue(new AppApiError('HTTP_404', 'nope', 404));
    await expect(customPlanApi.getConfig()).resolves.toEqual({
      enabled: false,
      chefAnswerHours: 24,
      customerAnswerHours: 24,
      payHours: 24,
    });
  });

  it('other config errors still throw', async () => {
    get.mockRejectedValue(new AppApiError('HTTP_500', 'boom', 500));
    await expect(customPlanApi.getConfig()).rejects.toMatchObject({status: 500});
  });

  it('parsesARequestWithASwapSuggestion', async () => {
    get.mockResolvedValue(request('r1'));
    const parsed = await customPlanApi.get('r1');
    expect(parsed.totalPrice).toBe('120');
    expect(parsed.meals[0].unitPrice).toBe('120');
    expect(parsed.meals[0].suggestion?.swapWithMealId).toBe('m2');
  });

  it('anUnreadableRequestIsSkippedInLists', async () => {
    get.mockResolvedValue([request('r1'), request('r2', 'NEW_THING'), request('r3')]);
    const rows = await customPlanApi.listMine();
    expect(rows.map(row => row.id)).toEqual(['r1', 'r3']);
  });

  it('aSingleUnreadableRequestThrowsTheContractError', async () => {
    get.mockResolvedValue(request('r1', 'NEW_THING'));
    await expect(customPlanApi.get('r1')).rejects.toMatchObject({
      code: 'CUSTOM_PLAN_INVALID_RESPONSE',
      message: 'Your plan request could not be read. Please refresh and try again.',
    });
  });

  const input = {
    deliveryAddressId: 'a1',
    billingPeriod: 'WEEKLY' as const,
    meals: [
      {
        isoDayOfWeek: 1,
        mealSlotCode: 'LUNCH' as const,
        chefIdentityId: 'c1',
        menuItemId: 'd1',
        quantity: 1,
      },
    ],
  };

  it('createSendsTheIdempotencyKeyHeader', async () => {
    post.mockResolvedValue(request('r1'));
    await customPlanApi.create(input, 'key-1');
    expect(post).toHaveBeenCalledWith('/api/v1/subscriptions/plan-requests', input, {
      headers: {'Idempotency-Key': 'key-1'},
    });
  });

  it('createRefusesAnEmptyKey', async () => {
    await expect(customPlanApi.create(input, '  ')).rejects.toBeInstanceOf(AppApiError);
    expect(post).not.toHaveBeenCalled();
  });

  it('eligibleChefsSendsTheThreeQueryParameters', async () => {
    get.mockResolvedValue([
      {
        chefIdentityId: 'c1',
        kitchenId: 'k1',
        kitchenName: 'K',
        distanceMeters: 900,
        full: false,
        blockedMenuItemIds: [],
      },
      {bad: true},
    ]);
    const rows = await customPlanApi.listEligibleChefs({
      addressId: 'a1',
      isoDayOfWeek: 3,
      mealSlotCode: 'DINNER',
    });
    expect(rows).toHaveLength(1);
    expect(get).toHaveBeenCalledWith(
      '/api/v1/subscriptions/plan-requests/eligible-chefs',
      expect.objectContaining({
        params: {addressId: 'a1', isoDayOfWeek: 3, mealSlotCode: 'DINNER'},
      }),
    );
  });

  it('cancelAnswerAndReplacePostToTheirOwnUrls', async () => {
    const base = '/api/v1/subscriptions/plan-requests/r1';
    post.mockResolvedValue(request('r1'));
    await customPlanApi.cancel('r1');
    expect(post).toHaveBeenLastCalledWith(`${base}/cancel`);
    await customPlanApi.answerSuggestion('r1', 'm1', 'DECLINE');
    expect(post).toHaveBeenLastCalledWith(`${base}/meals/m1/suggestion/answer`, {answer: 'DECLINE'});
    const body = {chefIdentityId: 'c2', menuItemId: 'd2', quantity: 3};
    await customPlanApi.replaceChef('r1', 'm1', body);
    expect(post).toHaveBeenLastCalledWith(`${base}/meals/m1/replace`, body);
  });
});
