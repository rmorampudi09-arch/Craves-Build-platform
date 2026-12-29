import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {CustomerKitchenMenuCard} from './CustomerKitchenMenuCard';
import type {CustomerKitchenMenuItemSummary} from '../api/kitchenProfileApi';
import type {CartLine} from '../../cart/domain/cartTypes';

function mockStub() {
  return new Proxy({__esModule: true} as Record<string, unknown>, {
    get: (target, key) => (key in target ? target[key as string] : () => null),
  });
}
const mockFlight = jest.fn();
jest.mock('../../cart/cartFlight', () => ({launchCartFlight: (flight: unknown) => mockFlight(flight)}));
jest.mock('expo-blur', () => ({BlurTargetView: require('react-native').View}));
jest.mock('../../favorites/components/CustomerFavoriteHeartButton', () => mockStub());
jest.mock('../../../shared/components/Icon', () => mockStub());
jest.mock('../../../shared/components/LiquidGlassSurface', () => ({LiquidGlassSurface: require('react-native').View}));

const item = {
  id: 'd1',
  itemName: 'Gongura pappu',
  foodType: 'VEG',
  price: {amount: 120, currency: 'INR'},
  servesCount: 1,
  preparationTimeMinutes: 20,
  images: [{id: 'i1', url: 'https://x.test/d1.jpg', primary: true, sortOrder: 0}],
} as unknown as CustomerKitchenMenuItemSummary;
const line = {lineId: 'l1', menuItemId: 'd1', quantity: 2} as unknown as CartLine;

let tree: renderer.ReactTestRenderer;
const card = (kitchenOffline: boolean, cartLine: CartLine | null = null) => (
  <CustomerKitchenMenuCard
    busy={false}
    cartLine={cartLine}
    favorite={false}
    favoriteDisabled={false}
    favoritePending={false}
    item={item}
    kitchenOffline={kitchenOffline}
    onDecrease={jest.fn()}
    onFavoriteToggle={jest.fn()}
    onIncrease={jest.fn()}
    onOpen={jest.fn()}
  />
);
const draw = (kitchenOffline: boolean, cartLine: CartLine | null = null) =>
  act(() => {
    tree = renderer.create(card(kitchenOffline, cartLine));
  });
const words = () => tree.root.findAllByType(Text).map(node => [node.props.children].flat().join(''));

describe('dish on a kitchen page', () => {
  // React Native's jest View stubs measure without calling back; report a fixed frame instead.
  beforeEach(() => {
    jest
      .spyOn((View as unknown as {prototype: {measureInWindow: () => void}}).prototype, 'measureInWindow')
      .mockImplementation(((callback: (...frame: number[]) => void) => callback(1, 2, 116, 116)) as () => void);
  });
  afterEach(() => {
    act(() => tree.unmount());
    jest.restoreAllMocks();
    mockFlight.mockClear();
  });

  it('can be added while the kitchen is live', () => {
    draw(false);
    expect(words()).toContain('Add');
  });

  it('is only to look at while the kitchen is closed: same colours, no Add, nothing to open', () => {
    const colours = () => tree.root.findAll(node => Boolean(node.props.style)).map(node => StyleSheet.flatten(node.props.style)).filter(style => style?.filter || style?.mixBlendMode);
    const textColours = () => tree.root.findAllByType(Text).slice(0, 2).map(node => StyleSheet.flatten(node.props.style).color);
    draw(false);
    const live = textColours();
    act(() => tree.unmount());
    draw(true);
    expect(words()).toEqual(['Gongura pappu', '₹120', '20 min · Serves 1']);
    expect(colours()).toEqual([]);
    expect(textColours()).toEqual(live);
    const buttons = tree.root.findAll(node => typeof node.props.onPress === 'function');
    expect(buttons.length).toBeGreaterThan(0);
    expect(buttons.every(node => node.props.disabled)).toBe(true);
  });

  it('sends the photo to the cart button once a tapped add has landed', () => {
    draw(false);
    act(() => tree.root.findAll(node => node.props.accessibilityLabel === 'Add Gongura pappu to cart' && node.props.onPress)[0].props.onPress());
    expect(mockFlight).not.toHaveBeenCalled();
    act(() => tree.update(card(false, line)));
    expect(mockFlight).toHaveBeenCalledWith({imageUrl: 'https://x.test/d1.jpg', x: 1, y: 2, width: 116, height: 116});
  });

  it('shows no plus and minus for a dish already in the cart', () => {
    draw(true, line);
    expect(words()).not.toContain('+');
  });
});
