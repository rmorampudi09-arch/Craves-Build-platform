import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {Modal, Text, View} from 'react-native';
import {HomeFoodTypeMenu, foodTypePillLabel} from './HomeFoodTypeMenu';
import {buildTopKitchenCards} from './HomePromoAndKitchens';
import type {NearbyKitchen} from '../../chefDiscovery/api/nearbyChefDiscoveryApi';
import type {NearbyDish} from '../api/homeFeedApi';

jest.mock('../../../design/reducedMotion', () => ({
  useReducedMotionPreference: () => false,
}));

describe('home food type menu', () => {
  let tree: renderer.ReactTestRenderer;
  // React Native's jest View stubs measure without calling back; report a fixed frame instead.
  beforeEach(() => {
    jest
      .spyOn((View as unknown as {prototype: {measure: () => void}}).prototype, 'measure')
      .mockImplementation(((callback: (...frame: number[]) => void) => callback(0, 0, 90, 52, 240, 120)) as () => void);
  });
  afterEach(() => {
    act(() => tree?.unmount());
    jest.restoreAllMocks();
  });

  const render = (diets: ('VEG' | 'EGG' | 'NON_VEG')[], onChange = jest.fn()) => {
    act(() => {
      tree = renderer.create(<HomeFoodTypeMenu diets={diets} onChange={onChange} />);
    });
    return onChange;
  };
  const open = () => {
    act(() => tree.root.findByProps({testID: 'home-food-type-pill'}).props.onPress());
    const backdrop = tree.root.findByProps({accessibilityLabel: 'Close food type choices'});
    act(() => backdrop.props.onLayout());
  };
  const row = (label: string) =>
    tree.root.findAll(node => node.props.accessibilityRole === 'radio' && node.props.accessibilityLabel === label)[0];

  it('names the button by the chosen diets', () => {
    expect(foodTypePillLabel([])).toBe('Include non-veg');
    expect(foodTypePillLabel(['VEG'])).toBe('Only veg');
    expect(foodTypePillLabel(['EGG'])).toBe('Only egg');
    expect(foodTypePillLabel(['NON_VEG'])).toBe('Only non-veg');
    expect(foodTypePillLabel(['VEG', 'EGG'])).toBe('Only veg +1');
  });

  it('offers Include non-veg, Only veg and Only egg, in that order, and no All', () => {
    render([]);
    open();
    const labels = tree.root
      .findAll(node => node.props.accessibilityRole === 'radio' && typeof node.props.onPress === 'function')
      .map(node => node.props.accessibilityLabel);
    expect(labels).toEqual(['Include non-veg', 'Only veg', 'Only egg']);
  });

  it('opens under the button and applies one diet, then closes', () => {
    const onChange = render([]);
    expect(tree.root.findByType(Modal).props.visible).toBe(false);
    open();
    expect(tree.root.findByType(Modal).props.visible).toBe(true);
    expect(row('Include non-veg').props.accessibilityState).toEqual({checked: true});
    act(() => row('Only veg').props.onPress());
    expect(onChange).toHaveBeenCalledWith(['VEG']);
    expect(tree.root.findByType(Modal).props.visible).toBe(false);
  });

  it('is a round button with only the food symbol: no words, no arrow', () => {
    render(['EGG']);
    const button = tree.root.findAll(node => node.props.testID === 'home-food-type-pill' && node.props.accessibilityRole === 'button')[0];
    expect(button?.props.accessibilityLabel).toBe('Food type, Only egg');
    expect(button.findAllByType(Text)).toHaveLength(0);
    expect(button.findAll(node => node.props.name === 'chevron-down')).toHaveLength(0);
    expect(button.findAll(node => node.props.accessibilityLabel === 'Contains egg').length).toBeGreaterThan(0);
  });

  it('shows the non-veg symbol while all food is included', () => {
    render([]);
    const button = tree.root.findAll(node => node.props.testID === 'home-food-type-pill' && node.props.accessibilityRole === 'button')[0];
    expect(button.findAll(node => node.props.accessibilityLabel === 'Non-vegetarian').length).toBeGreaterThan(0);
  });

  it('takes the colour of the choice, the same wherever it sits', () => {
    const styleOf = (diets: ('VEG' | 'EGG' | 'NON_VEG')[]) => {
      act(() => {
        tree = renderer.create(<HomeFoodTypeMenu diets={diets} onChange={jest.fn()} testID="h" />);
      });
      const button = tree.root.findAll(node => node.props.testID === 'h' && typeof node.props.style === 'function')[0];
      const style = Object.assign({}, ...[button.props.style({pressed: false})].flat().filter(Boolean));
      act(() => tree.unmount());
      return style;
    };
    expect(styleOf([])).toMatchObject({width: 44, height: 44, backgroundColor: '#FDEAE8', borderColor: '#C72C21'});
    expect(styleOf(['VEG'])).toMatchObject({backgroundColor: '#E8F7F1', borderColor: '#166B49'});
    expect(styleOf(['EGG'])).toMatchObject({backgroundColor: '#FFF4DF', borderColor: '#D98C16'});
    tree = undefined as unknown as renderer.ReactTestRenderer;
  });

  it('goes back to all food with Include non-veg and checks nothing when Filter & sort set two', () => {
    const onChange = render(['VEG', 'EGG']);
    open();
    expect(['Include non-veg', 'Only veg', 'Only egg'].map(label => row(label).props.accessibilityState.checked)).toEqual([
      false,
      false,
      false,
    ]);
    act(() => row('Include non-veg').props.onPress());
    expect(onChange).toHaveBeenCalledWith([]);
  });
});

describe('top kitchens with a food type', () => {
  const kitchen = (id: string) => ({id, kitchenName: `Kitchen ${id}`}) as unknown as NearbyKitchen;
  const dish = (kitchenId: string, foodType: NearbyDish['foodType'], price: number) =>
    ({kitchenId, foodType, price, currency: 'INR', primaryImageUrl: `${kitchenId}-${foodType}.jpg`}) as unknown as NearbyDish;
  const kitchens = [kitchen('a'), kitchen('b')];
  const dishes = [dish('a', 'VEG', 120), dish('a', 'NON_VEG', 90), dish('b', 'NON_VEG', 150)];

  it('keeps every kitchen when no diet is chosen', () => {
    expect(buildTopKitchenCards(kitchens, dishes).map(card => card.kitchenId)).toEqual(['a', 'b']);
  });

  it('drops kitchens without a matching dish and uses only matching photos and prices', () => {
    const cards = buildTopKitchenCards(kitchens, dishes, ['VEG']);
    expect(cards.map(card => card.kitchenId)).toEqual(['a']);
    expect(cards[0]?.imageUrls).toEqual(['a-VEG.jpg']);
    expect(cards[0]?.startingPriceLabel).toContain('120');
  });
});
