import React from 'react';
import renderer, {act} from 'react-test-renderer';
import type {ChefMenuItem, ChefMenuItemImage} from '../api/chefMenuApi';
import {ChefToastProvider} from '../../chefShell/components/ui';
import {DishPhotoStrip} from './DishPhotoStrip';

const mockApi = {setPrimaryImage: jest.fn(), deleteImage: jest.fn()};
const mockPhoto = {pick: jest.fn(), add: jest.fn()};

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: require('react-native').View,
  useSafeAreaInsets: () => ({top: 0, right: 0, bottom: 0, left: 0}),
}));
jest.mock('../../../design/reducedMotion', () => ({useReducedMotionPreference: () => true}));
jest.mock('../api/chefMenuApi', () => ({
  chefMenuApi: {
    setPrimaryImage: (...args: unknown[]) => mockApi.setPrimaryImage(...args),
    deleteImage: (...args: unknown[]) => mockApi.deleteImage(...args),
  },
}));
jest.mock('./dishPhoto', () => ({
  pickDishPhoto: (...args: unknown[]) => mockPhoto.pick(...args),
  addDishPhoto: (...args: unknown[]) => mockPhoto.add(...args),
}));

const DISH = '123e4567-e89b-42d3-a456-426614174001';
const image = (n: number, primary = false): ChefMenuItemImage => ({
  id: `123e4567-e89b-42d3-a456-4266141741${String(n).padStart(2, '0')}`,
  menuItemId: DISH,
  blobContainer: 'menu',
  blobName: `photo-${n}.jpg`,
  contentType: 'image/jpeg',
  fileSizeBytes: 1000,
  publicUrl: `https://media.craves.in/photo-${n}.jpg`,
  sortOrder: n,
  primary,
  createdAt: '2026-12-01T10:00:00Z',
});
const dish = (images: ChefMenuItemImage[]) => ({id: DISH, itemName: 'Chicken biryani', images}) as ChefMenuItem;

let tree: renderer.ReactTestRenderer;
const onChanged = jest.fn(() => Promise.resolve());
const labelled = (label: string) =>
  tree.root.findAll(node => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function')[0];
const press = async (label: string) => {
  await act(async () => {
    labelled(label)!.props.onPress();
  });
};
const mount = (images: ChefMenuItemImage[]) =>
  act(() => {
    tree = renderer.create(
      <ChefToastProvider>
        <DishPhotoStrip disabled={false} dish={dish(images)} onChanged={onChanged} />
      </ChefToastProvider>,
    );
  });

describe('DishPhotoStrip', () => {
  beforeEach(() => jest.clearAllMocks());
  afterEach(() => act(() => tree.unmount()));

  it('makes another photo the cover and reloads the dish', async () => {
    mockApi.setPrimaryImage.mockResolvedValue({});
    mount([image(1, true), image(2), image(3)]);

    await press('Photo 2');
    await press('Make this the cover');
    expect(mockApi.setPrimaryImage).toHaveBeenCalledWith(DISH, image(2).id);
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it('removes a photo, and does not offer "Make this the cover" on the cover itself', async () => {
    mockApi.deleteImage.mockResolvedValue(undefined);
    mount([image(1, true), image(2)]);

    await press('Photo 1, cover');
    expect(labelled('Make this the cover')).toBeUndefined();
    await press('Remove photo');
    expect(mockApi.deleteImage).toHaveBeenCalledWith(DISH, image(1).id);
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it('adds a photo without touching the cover; a cancelled pick changes nothing', async () => {
    mount([image(1, true)]);
    mockPhoto.pick.mockResolvedValueOnce(null);
    await press('Add another photo');
    await press('Choose from gallery');
    expect(mockPhoto.add).not.toHaveBeenCalled();
    expect(onChanged).not.toHaveBeenCalled();

    const photo = {uri: 'file:///photo.jpg'};
    mockPhoto.pick.mockResolvedValueOnce({photo});
    mockPhoto.add.mockResolvedValueOnce(true);
    await press('Add another photo');
    await press('Take photo');
    expect(mockPhoto.pick).toHaveBeenLastCalledWith('camera');
    expect(mockPhoto.add).toHaveBeenCalledWith(DISH, photo);
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it('has no "+" once the dish holds five photos, and shows nothing for a dish with none', () => {
    mount([image(1, true), image(2), image(3), image(4), image(5)]);
    expect(labelled('Add another photo')).toBeUndefined();
    expect(labelled('Photo 5')).toBeDefined();
    act(() => tree.unmount());

    mount([]);
    expect(labelled('Add another photo')).toBeUndefined();
  });
});
