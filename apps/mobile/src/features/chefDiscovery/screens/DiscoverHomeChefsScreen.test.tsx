import React from 'react';
import {Image, StyleSheet, Text} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import type {NearbyKitchen} from '../api/nearbyChefDiscoveryApi';
import {KitchenCard} from './DiscoverHomeChefsScreen';

jest.mock('@react-navigation/native', () => ({useNavigation: () => ({})}));
jest.mock('../../../app/navigation/CustomerBottomNavController', () => ({useCustomerBottomNavScroll: () => ({})}));
jest.mock('../../customerShell/components/CustomerChefFace', () => ({CustomerChefFace: () => null}));
jest.mock('../../customerShell/components/CustomerHeader', () => ({CustomerHeader: () => null}));
jest.mock('../../customerShell/components/CustomerLocationSelector', () => ({CustomerLocationSelector: () => null}));
jest.mock('../../favorites/components/CustomerFavoriteHeartButton', () => ({CustomerFavoriteHeartButton: () => null}));
jest.mock('../query/nearbyChefDiscoveryQueries', () => ({}));

const kitchen = {
  id: 'k1', kitchenName: 'Lakshmi Kitchen', displayName: null, description: null, areaName: 'Tolichowki', city: 'Hyderabad',
  distanceMeters: 1200, activeMenuItemCount: 4, chefPhotoUrl: null, kitchenPhotoUrls: [], dishPhotoUrls: ['https://x.test/dish.jpg'],
} as unknown as NearbyKitchen;
const summary = {imageUrls: [], preparationTimeLabel: '20 min', startingPriceLabel: '₹90'};

let tree: renderer.ReactTestRenderer;
const draw = (availableNow?: boolean) => act(() => {
  tree = renderer.create(
    <KitchenCard kitchen={{...kitchen, availableNow}} summary={summary} favorite={false} favoritePending={false} onFavorite={jest.fn()} onViewKitchen={jest.fn()} />,
  );
});
const words = () => tree.root.findAllByType(Text).map(node => [node.props.children].flat().join(''));

describe('kitchen on the Kitchens tab', () => {
  afterEach(() => act(() => tree.unmount()));

  it('shows time, dishes and price for a live kitchen', () => {
    draw(true);
    expect(words()).toEqual(expect.arrayContaining(['20 min  ·  4 dishes', 'From ₹90']));
  });

  it('keeps its colours with one line for a closed kitchen, dish photos included', () => {
    draw(false);
    expect(words()).toContain('Not available right now');
    expect(words().join(' ')).not.toMatch(/₹|dishes|min/);
    const styles = tree.root.findAll(node => Boolean(node.props.style)).map(node => StyleSheet.flatten(node.props.style));
    expect(styles.filter(style => style?.filter || style?.mixBlendMode)).toEqual([]);
    expect(tree.root.findByType(Image).props.source).toEqual({uri: 'https://x.test/dish.jpg'});
    expect(tree.root.findAll(node => node.props.accessibilityLabel === 'View Lakshmi Kitchen kitchen, not available right now').length).toBeGreaterThan(0);
  });

  it('counts a kitchen as live when an older server does not say', () => {
    draw(undefined);
    expect(words()).toContain('From ₹90');
  });
});
