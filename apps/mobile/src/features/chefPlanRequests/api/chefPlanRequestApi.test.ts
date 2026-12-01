import {AppApiError} from '../../../core/http/apiError';
import {httpClient} from '../../../core/http/httpClient';
import {chefPlanRequestApi} from './chefPlanRequestApi';

jest.mock('../../../core/http/httpClient', () => ({
  httpClient: {get: jest.fn(), post: jest.fn()},
}));

const get = httpClient.get as jest.Mock;
const post = httpClient.post as jest.Mock;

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
  status: 'WAITING_CHEF',
  answerBy: null,
  replacementUsed: false,
  suggestion: null,
};
const request = (requestId: string, bucket = 'TO_ANSWER') => ({
  requestId,
  bucket,
  status: 'WAITING',
  customerFirstName: 'Asha',
  customerArea: 'Madhapur',
  billingPeriod: 'WEEKLY',
  weeks: 1,
  weeklyAmount: '120.00',
  totalAmount: 120,
  answerBy: null,
  meals: [meal],
  swapQuestions: [],
});

beforeEach(() => jest.clearAllMocks());

describe('chef plan request api', () => {
  it('listSkipsAnUnreadableRow', async () => {
    get.mockResolvedValue([request('r1'), request('r2', 'SOMETHING_NEW'), request('r3')]);
    const rows = await chefPlanRequestApi.list();
    expect(rows.map(r => r.requestId)).toEqual(['r1', 'r3']);
    expect(rows[0].totalAmount).toBe('120');
  });

  it('get throws a plain error for an unreadable object', async () => {
    get.mockResolvedValue({requestId: 'r1'});
    const error = await chefPlanRequestApi.get('r1').catch(e => e);
    expect(error).toBeInstanceOf(AppApiError);
    expect(error.code).toBe('CHEF_PLAN_REQUEST_INVALID_RESPONSE');
    expect(error.message).toBe(
      'This plan request could not be read. Please refresh and try again.',
    );
  });

  it('suggestSendsOnlyTheFieldsGiven', async () => {
    post.mockResolvedValue(request('r1'));
    await chefPlanRequestApi.suggest('r1', 'm1', {menuItemId: 'd2', note: '  less spicy  '});
    expect(post).toHaveBeenLastCalledWith('/api/v1/chef/plan-requests/r1/meals/m1/suggest', {
      menuItemId: 'd2',
      note: 'less spicy',
    });
    await chefPlanRequestApi.suggest('r1', 'm1', {
      isoDayOfWeek: 3,
      mealSlotCode: 'DINNER',
      note: '  ',
    });
    expect(post).toHaveBeenLastCalledWith('/api/v1/chef/plan-requests/r1/meals/m1/suggest', {
      isoDayOfWeek: 3,
      mealSlotCode: 'DINNER',
    });
  });

  it('answerSwapPostsYesOrNo', async () => {
    post.mockResolvedValue(request('r1'));
    await chefPlanRequestApi.answerSwap('r1', 's1', 'YES');
    expect(post).toHaveBeenLastCalledWith('/api/v1/chef/plan-requests/r1/swaps/s1/answer', {
      answer: 'YES',
    });
  });

  it('accept, reject and week use the meal routes', async () => {
    post.mockResolvedValue(request('r1'));
    await chefPlanRequestApi.accept('r1', 'm1');
    expect(post).toHaveBeenLastCalledWith('/api/v1/chef/plan-requests/r1/meals/m1/accept');
    await chefPlanRequestApi.reject('r1', 'm1');
    expect(post).toHaveBeenLastCalledWith('/api/v1/chef/plan-requests/r1/meals/m1/reject');
    get.mockResolvedValue([
      {isoDayOfWeek: 1, mealSlotCode: 'LUNCH', state: 'YOURS'},
      {isoDayOfWeek: 1, mealSlotCode: 'DINNER', state: 'UNKNOWN'},
    ]);
    const week = await chefPlanRequestApi.week('r1', 'm1');
    expect(week).toEqual([{isoDayOfWeek: 1, mealSlotCode: 'LUNCH', state: 'YOURS'}]);
  });
});
