import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {toggleContains} from '../../foodFacts/domain/foodFacts';
import {ALLERGENS_NOT_ANSWERED, useChefFoodFacts, type ChefFoodFactsModel} from './useChefFoodFacts';

const mockApi = {chefFacts: jest.fn(), saveAndPublish: jest.fn(), remove: jest.fn()};
jest.mock('../../../core/advanced/advancedFeatures', () => ({useAdvancedFeature: () => true}));
jest.mock('../../foodFacts/api/foodFactsApi', () => ({
  FoodFactsConflictError: class FoodFactsConflictError extends Error {},
  foodFactsApi: {
    chefFacts: (...args: unknown[]) => mockApi.chefFacts(...args),
    saveAndPublish: (...args: unknown[]) => mockApi.saveAndPublish(...args),
    remove: (...args: unknown[]) => mockApi.remove(...args),
  },
}));

const ID = '11111111-1111-4111-8111-111111111111';
let model: ChefFoodFactsModel;
let tree: renderer.ReactTestRenderer;
const onError = jest.fn();
function Host() {
  model = useChefFoodFacts(ID, onError);
  return null;
}
const mount = async () => {
  await act(async () => {
    tree = renderer.create(<Host />);
  });
};
const published = (draft: ChefFoodFactsModel['draft'], version: number) => ({draft, version, published: true, warnings: []});

describe('useChefFoodFacts', () => {
  beforeEach(() => jest.clearAllMocks());
  afterEach(() => act(() => tree.unmount()));

  it('does not send ingredients to customers until the allergen question is answered', async () => {
    mockApi.chefFacts.mockResolvedValue(null);
    await mount();
    act(() => model.setDraft({...model.draft, ingredients: 'Rice, ghee'}));

    let saved = true;
    await act(async () => {
      saved = await model.save(ID);
    });
    expect(saved).toBe(false);
    expect(mockApi.saveAndPublish).not.toHaveBeenCalled();
    expect(model.error).toBe(ALLERGENS_NOT_ANSWERED);
    expect(onError).toHaveBeenCalledWith(ALLERGENS_NOT_ANSWERED);

    // "None of these" is an answer.
    const answered = toggleContains(model.draft, 'NONE');
    mockApi.saveAndPublish.mockResolvedValue(published(answered, 2));
    act(() => model.setDraft(answered));
    await act(async () => {
      saved = await model.save(ID);
    });
    expect(saved).toBe(true);
    expect(mockApi.saveAndPublish).toHaveBeenCalledWith(ID, answered, null);
    expect(model.changed).toBe(false);
  });

  it('takes the facts away when the chef empties the section, and sends nothing when nothing changed', async () => {
    const draft = {allergens: ['MILK' as const], noneOfThese: false, mayContain: [], ingredients: 'Paneer'};
    mockApi.chefFacts.mockResolvedValue(published(draft, 3));
    await mount();
    expect(model.changed).toBe(false);
    await act(async () => {
      await model.save(ID);
    });
    expect(mockApi.saveAndPublish).not.toHaveBeenCalled();

    mockApi.remove.mockResolvedValue(undefined);
    act(() => model.setDraft({allergens: [], noneOfThese: false, mayContain: [], ingredients: ''}));
    let saved = false;
    await act(async () => {
      saved = await model.save(ID);
    });
    expect(saved).toBe(true);
    expect(mockApi.remove).toHaveBeenCalledWith(ID);
  });

  it('publishes a saved draft whose publish step did not finish last time', async () => {
    const draft = {allergens: ['EGGS' as const], noneOfThese: false, mayContain: [], ingredients: ''};
    mockApi.chefFacts.mockResolvedValue({draft, version: 5, published: false, warnings: []});
    mockApi.saveAndPublish.mockResolvedValue(published(draft, 7));
    await mount();
    expect(model.changed).toBe(true);
    await act(async () => {
      await model.save(ID);
    });
    expect(mockApi.saveAndPublish).toHaveBeenCalledWith(ID, draft, 5);
    expect(model.changed).toBe(false);
  });
});
