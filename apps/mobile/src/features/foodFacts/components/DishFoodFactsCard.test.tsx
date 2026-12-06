import React from 'react';
import {Text} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {DishFoodFactsCard} from './DishFoodFactsCard';

let mockOn = true;
const mockFacts = jest.fn();
jest.mock('../../../core/advanced/advancedFeatures', () => ({useAdvancedFeature: () => mockOn}));
jest.mock('../api/foodFactsApi', () => ({foodFactsApi: {publicFacts: (...args: unknown[]) => mockFacts(...args)}}));

const ID = '11111111-1111-4111-8111-111111111111';
let tree: renderer.ReactTestRenderer;
const mount = async () => {
  await act(async () => {
    tree = renderer.create(<DishFoodFactsCard menuItemId={ID} />);
  });
};
const lines = () => tree.root.findAllByType(Text).map(node => [node.props.children].flat().join(''));

describe('DishFoodFactsCard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockOn = true;
  });
  afterEach(() => act(() => tree.unmount()));

  it('shows what the dish contains, may contain, its ingredients and the notice', async () => {
    mockFacts.mockResolvedValue({
      allergens: ['MILK', 'TREE_NUTS'],
      mayContain: ['GLUTEN_CEREALS'],
      ingredients: ['Paneer', 'cream', 'cashew'],
      disclaimer: 'Declared by the home chef.',
    });
    await mount();
    expect(lines()).toEqual([
      'INGREDIENTS & ALLERGENS',
      'Contains',
      'Milk',
      'Tree nuts',
      'May contain gluten',
      'Paneer, cream, cashew',
      'Declared by the home chef.',
    ]);
  });

  it('says so when the chef declared no allergen', async () => {
    mockFacts.mockResolvedValue({allergens: [], mayContain: [], ingredients: [], disclaimer: ''});
    await mount();
    expect(lines()).toEqual(['INGREDIENTS & ALLERGENS', 'The chef says it has none of the listed allergens.']);
  });

  it('shows nothing when the dish has no facts, the read fails, or the feature is off', async () => {
    mockFacts.mockResolvedValueOnce(null);
    await mount();
    expect(tree.toJSON()).toBeNull();
    act(() => tree.unmount());

    mockFacts.mockRejectedValueOnce(new Error('offline'));
    await mount();
    expect(tree.toJSON()).toBeNull();
    act(() => tree.unmount());

    mockOn = false;
    await mount();
    expect(tree.toJSON()).toBeNull();
    expect(mockFacts).toHaveBeenCalledTimes(2);
  });
});
