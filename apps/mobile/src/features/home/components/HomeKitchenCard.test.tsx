import React from 'react';
import {Image, StyleSheet, Text} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {HomeKitchenCard} from './HomeKitchenCard';
import type {HomeKitchenCardModel} from '../../chefDiscovery/chefDiscoveryPresentation';

function mockStub() {
  return new Proxy({__esModule: true} as Record<string, unknown>, {
    get: (target, key) => (key in target ? target[key as string] : () => null),
  });
}
let mockEnabled: unknown;
jest.mock('@tanstack/react-query', () => ({
  useQuery: (options: {enabled: boolean}) => {
    mockEnabled = options.enabled;
    return {data: options.enabled ? {reviewCount: 3, overallAverage: 4.6} : undefined};
  },
}));
jest.mock('../../kitchenProfile/api/publicKitchenReviewApi', () => ({PUBLIC_KITCHEN_REVIEWS_AVAILABLE: true, publicKitchenReviewApi: {}}));
jest.mock('expo-blur', () => ({BlurTargetView: require('react-native').View}));
jest.mock('react-native-svg', () => mockStub());
jest.mock('../../favorites/components/CustomerFavoriteHeartButton', () => mockStub());
jest.mock('../../../shared/components/Icon', () => mockStub());
jest.mock('../../../shared/components/LiquidGlassSurface', () => ({LiquidGlassSurface: require('react-native').View}));

const live: HomeKitchenCardModel = {
  kitchenId: 'k1',
  kitchenName: 'Lakshmi Kitchen',
  biography: 'Andhra meals',
  chefPhotoUrl: 'https://x.test/face.jpg',
  imageUrl: 'https://x.test/kitchen.jpg',
  live: true,
  preparationTimeLabel: '15–25 min',
  startingPriceLabel: 'Starts from ₹90',
};

let tree: renderer.ReactTestRenderer;
const draw = (kitchen: HomeKitchenCardModel, onPress = jest.fn()) => {
  act(() => {
    tree = renderer.create(
      <HomeKitchenCard favorite={false} favoritePending={false} kitchen={kitchen} onFavorite={jest.fn()} onPress={onPress} />,
    );
  });
  return onPress;
};
const words = () => tree.root.findAllByType(Text).map(node => [node.props.children].flat().join(''));
const greyed = () => tree.root.findAll(node => {
  const style = StyleSheet.flatten(node.props.style);
  return Boolean(style?.filter || style?.mixBlendMode);
});

describe('Home kitchen card', () => {
  afterEach(() => act(() => tree.unmount()));

  it('shows rating, time and price of a live kitchen', () => {
    draw(live);
    expect(words()).toEqual(['Lakshmi Kitchen', '4.6 · 15–25 min', 'Andhra meals', 'Starts from ₹90']);
  });

  it('shows a closed kitchen in its own colours, with one line and no price', () => {
    draw({...live, live: false, preparationTimeLabel: null, startingPriceLabel: null});
    expect(words()).toEqual(['Lakshmi Kitchen', 'Not available right now', 'Andhra meals']);
    expect(greyed()).toEqual([]);
    expect(mockEnabled).toBe(false);
  });

  it('opens the kitchen, offline or not, and says so to screen readers', () => {
    const onPress = draw({...live, live: false});
    const button = tree.root.findAll(node => node.props.accessibilityLabel && typeof node.props.onPress === 'function')[0];
    expect(button.props.accessibilityLabel).toBe('Open Lakshmi Kitchen, not available right now');
    act(() => button.props.onPress());
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('keeps the card readable when the photo is missing or does not load', () => {
    draw(live);
    const photo = () => tree.root.findAllByType(Image).filter(node => node.props.source.uri === live.imageUrl);
    act(() => photo()[0].props.onError());
    expect(photo()).toHaveLength(0);
  });
});
