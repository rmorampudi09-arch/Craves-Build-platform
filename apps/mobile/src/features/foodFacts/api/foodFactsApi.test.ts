import {AppApiError} from '../../../core/http/apiError';
import {apiClient} from '../../../core/http/apiClient';
import {publicApiClient} from '../../../core/http/transport';
import {FoodFactsConflictError, foodFactsApi} from './foodFactsApi';

jest.mock('../../../core/http/apiClient', () => ({
  apiClient: {get: jest.fn(), put: jest.fn(), post: jest.fn(), delete: jest.fn()},
}));
jest.mock('../../../core/http/transport', () => ({publicApiClient: {get: jest.fn()}}));

const ID = '11111111-1111-4111-8111-111111111111';
const CHEF_ROUTE = `/api/v1/advanced/food-facts/chef/menu-items/${ID}`;
const http = (status: number) => new AppApiError(`HTTP_${status}`, 'failed', status);
const view = (version: number, status: string, allergens: string[] = ['MILK']) => ({
  menuItemId: ID,
  status,
  version,
  content: {source: 'CHEF_DECLARED', ingredients: [{name: 'Paneer'}, {name: 'Cream'}], allergens, mayContain: ['PEANUTS']},
  warnings: [],
});

describe('foodFactsApi', () => {
  beforeEach(() => jest.clearAllMocks());

  it('reads what a customer sees, and null when the dish has none', async () => {
    (publicApiClient.get as jest.Mock).mockResolvedValueOnce({
      data: {menuItemId: ID, allergens: ['MILK'], mayContain: [], ingredients: [{name: 'Paneer'}], disclaimer: 'Ask the chef.'},
    });
    await expect(foodFactsApi.publicFacts(ID)).resolves.toEqual({
      allergens: ['MILK'],
      mayContain: [],
      ingredients: ['Paneer'],
      disclaimer: 'Ask the chef.',
    });

    (publicApiClient.get as jest.Mock).mockRejectedValueOnce(http(404));
    await expect(foodFactsApi.publicFacts(ID)).resolves.toBeNull();
  });

  it('does not trust an answer with an allergen this app does not know', async () => {
    (publicApiClient.get as jest.Mock).mockResolvedValueOnce({data: {allergens: ['KRYPTONITE'], mayContain: [], ingredients: []}});
    await expect(foodFactsApi.publicFacts(ID)).rejects.toThrow('FOOD_FACTS_INVALID_RESPONSE');
  });

  it("reads the chef's saved facts; no allergen saved means None of these", async () => {
    (apiClient.get as jest.Mock).mockResolvedValueOnce({data: view(4, 'SUBMITTED', [])});
    await expect(foodFactsApi.chefFacts(ID)).resolves.toEqual({
      draft: {allergens: [], noneOfThese: true, mayContain: ['PEANUTS'], ingredients: 'Paneer, Cream'},
      version: 4,
      published: true,
      warnings: [],
    });
    (apiClient.get as jest.Mock).mockRejectedValueOnce(http(404));
    await expect(foodFactsApi.chefFacts(ID)).resolves.toBeNull();
  });

  it('saves, then publishes with the version the save answered', async () => {
    (apiClient.put as jest.Mock).mockResolvedValue({data: view(5, 'DRAFT')});
    (apiClient.post as jest.Mock).mockResolvedValue({data: view(6, 'SUBMITTED')});

    const saved = await foodFactsApi.saveAndPublish(
      ID,
      {allergens: ['MILK'], noneOfThese: false, mayContain: ['PEANUTS'], ingredients: 'Paneer, Cream'},
      4,
    );

    expect(apiClient.put).toHaveBeenCalledWith(
      CHEF_ROUTE,
      {source: 'CHEF_DECLARED', ingredients: [{name: 'Paneer'}, {name: 'Cream'}], allergens: ['MILK'], mayContain: ['PEANUTS']},
      {headers: {'If-Match': '"4"'}},
    );
    expect(apiClient.post).toHaveBeenCalledWith(`${CHEF_ROUTE}/submit`, undefined, {headers: {'If-Match': '"5"'}});
    expect(saved).toMatchObject({version: 6, published: true});
  });

  it('reports facts that changed somewhere else, and treats already-removed facts as removed', async () => {
    (apiClient.put as jest.Mock).mockRejectedValue(http(412));
    await expect(
      foodFactsApi.saveAndPublish(ID, {allergens: [], noneOfThese: true, mayContain: [], ingredients: ''}, 2),
    ).rejects.toBeInstanceOf(FoodFactsConflictError);

    (apiClient.delete as jest.Mock).mockRejectedValue(http(404));
    await expect(foodFactsApi.remove(ID)).resolves.toBeUndefined();
  });
});
