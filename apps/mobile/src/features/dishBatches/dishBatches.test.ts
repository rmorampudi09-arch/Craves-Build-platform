import {isAdvancedFeatureOn} from '../../core/advanced/advancedFeatures';
import {AppApiError} from '../../core/http/apiError';
import {batchProblem, batchTimes} from './ChefBatchSection';
import {batchClock, batchHoldKeeper, batchState, dishBatchesApi, indiaMoment, parseChefBatch, parseDishBatches, type DishBatch} from './dishBatches';

jest.mock('../../core/advanced/advancedFeatures', () => ({useAdvancedFeature: () => true, isAdvancedFeatureOn: jest.fn()}));

const batch = (next: Partial<DishBatch> = {}): DishBatch => ({
  id: 'b1',
  menuItemId: 'dish-1',
  portions: 20,
  remaining: 12,
  orderCutoff: '2026-12-22T06:30:00Z',
  readyAt: '2026-12-22T07:30:00Z',
  open: true,
  ...next,
});
const dish = (next = {}) => ({menuItemId: 'dish-1', itemName: 'Haleem', quantity: 2, ...next});
const NOW = Date.parse('2026-12-22T05:10:00Z');

describe('what customers see', () => {
  it('reads batches and leaves out rows it cannot use', () => {
    expect(parseDishBatches([{...batch(), version: 3}, {id: 'b2'}, null])).toEqual([batch()]);
    expect(parseDishBatches([{...batch(), readyAt: 'soon', open: undefined}])[0]).toMatchObject({readyAt: null, open: false});
    expect(() => parseDishBatches({})).toThrow('DISH_BATCHES_INVALID_RESPONSE');
    expect(parseChefBatch({...batch(), held: 3, status: 'ODD'})).toMatchObject({held: 3, confirmed: 0, status: 'CLOSED', version: 0});
  });

  it('says how many are left and when they are ready', () => {
    expect(batchState([])).toBeNull();
    expect(batchState([batch()])).toEqual({canOrder: true, remaining: 12, text: '12 of 20 left, ready 1 pm', orderBy: 'Order by 12 pm'});
    expect(batchState([batch({id: 'later', readyAt: '2026-12-22T09:00:00Z', remaining: 5}), batch()])?.remaining).toBe(12);
    expect(batchState([batch({remaining: 0})])).toMatchObject({canOrder: false, text: 'Today’s batch is sold out'});
    expect(batchState([batch({open: false})])).toMatchObject({canOrder: false, text: 'Today’s batch is closed for orders'});
  });
});

describe('what the chef publishes', () => {
  it('offers the half hours left today in India', () => {
    const times = batchTimes(NOW);
    expect([times[0], times[times.length - 1]].map(batchClock)).toEqual(['11 am', '11:30 pm']);
    expect(batchTimes(Date.parse(indiaMoment('2026-12-22', 23 * 60 + 40)))).toEqual([]);
  });

  it('checks the portions and that orders stop before the food is ready', () => {
    const [early, late] = ['2026-12-22T06:30:00.000Z', '2026-12-22T07:30:00.000Z'];
    expect(batchProblem('0', early, late)).toBe('Enter how many portions you will cook, 1 to 1000.');
    expect(batchProblem('1001', early, late)).toContain('1 to 1000');
    expect(batchProblem('20', early, null)).toBe('Pick when it will be ready.');
    expect(batchProblem('20', null, late)).toBe('Pick until when customers can order.');
    expect(batchProblem('20', late, early)).toBe('Orders must stop before the food is ready.');
    expect(batchProblem('20', early, late)).toBeNull();
  });
});

describe('keeping portions for a checkout', () => {
  const today = jest.spyOn(dishBatchesApi, 'today');
  const hold = jest.spyOn(dishBatchesApi, 'hold');
  const release = jest.spyOn(dishBatchesApi, 'release');
  beforeEach(() => {
    jest.clearAllMocks();
    batchHoldKeeper.resetForTests();
    jest.mocked(isAdvancedFeatureOn).mockReturnValue(true);
    today.mockImplementation(async id => (id === 'dish-1' ? [batch()] : []));
    hold.mockResolvedValue('hold-1');
    release.mockResolvedValue(undefined);
  });

  it('holds only dishes cooked in batches, and sends the same hold on another try', async () => {
    const cart = [dish(), dish({menuItemId: 'dish-2'})];
    expect(await batchHoldKeeper.take(cart, NOW)).toEqual([{holdId: 'hold-1', menuItemId: 'dish-1'}]);
    expect(await batchHoldKeeper.take(cart, NOW + 60_000)).toEqual([{holdId: 'hold-1', menuItemId: 'dish-1'}]);
    expect(hold).toHaveBeenCalledTimes(1);
    expect(hold).toHaveBeenCalledWith('b1', 2);
  });

  it('takes a new hold for another cart or when the old one is about to run out', async () => {
    await batchHoldKeeper.take([dish()], NOW);
    await batchHoldKeeper.take([dish({quantity: 3})], NOW);
    await batchHoldKeeper.take([dish({quantity: 3})], NOW + 9 * 60_000);
    expect(hold.mock.calls.map(call => call[1])).toEqual([2, 3, 3]);
    expect(release).toHaveBeenCalledTimes(2);
  });

  it('gives a hold left by an earlier try back first', async () => {
    hold.mockRejectedValueOnce(new AppApiError('HOLD_EXISTS', 'You already hold this', 409, undefined, undefined, undefined, ['old-hold']));
    expect(await batchHoldKeeper.take([dish()], NOW)).toHaveLength(1);
    expect(release).toHaveBeenCalledWith('old-hold');
  });

  it('says why a dish cannot be kept and gives the others back', async () => {
    today.mockImplementation(async id => [batch({id, menuItemId: id, remaining: id === 'dish-2' ? 0 : 12})]);
    await expect(batchHoldKeeper.take([dish(), dish({menuItemId: 'dish-2', itemName: 'Biryani'})], NOW)).rejects.toThrow(
      'Biryani: Today’s batch is sold out. Take it out of your cart.',
    );
    expect(release).toHaveBeenCalledWith('hold-1');
    today.mockResolvedValue([batch()]);
    await expect(batchHoldKeeper.take(['1', '2', '3', '4'].map(id => dish({menuItemId: id})), NOW)).rejects.toThrow('up to 3 small-batch dishes');
  });

  it('holds nothing when the feature is off or orders do not take holds', async () => {
    jest.mocked(isAdvancedFeatureOn).mockReturnValue(false);
    expect(await batchHoldKeeper.take([dish()], NOW)).toEqual([]);
    jest.mocked(isAdvancedFeatureOn).mockReturnValue(true);
    batchHoldKeeper.stop();
    expect(await batchHoldKeeper.take([dish()], NOW)).toEqual([]);
    expect(hold).not.toHaveBeenCalled();
  });
});
