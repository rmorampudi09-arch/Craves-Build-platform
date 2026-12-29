import React from 'react';
import {Image} from 'react-native';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {CRAVES_LETTERS, RiderBike} from './MapPins';
import {OrderMap} from './OrderMap';

jest.mock('@maplibre/maplibre-react-native', () => ({
  Map: 'Map',
  Camera: 'Camera',
  Marker: 'Marker',
  GeoJSONSource: 'GeoJSONSource',
  Layer: 'Layer',
}));
jest.mock('expo-blur', () => ({BlurTargetView: 'BlurTargetView', BlurView: 'BlurView'}));
jest.mock('../../maps/OlaMapPicker', () => ({useMapTilesReferer: jest.fn()}));
const mockStyle: {data: unknown; isError: boolean} = {data: {version: 8, layers: []}, isError: false};
jest.mock('../../maps/softMapStyle', () => ({useSoftMapStyle: () => mockStyle}));
const mockRoad = jest.fn();
jest.mock('../query/useOwnRoadRoute', () => ({useOwnRoadRoute: (...args: unknown[]) => mockRoad(...args)}));

const HOME = {latitude: 17.4842, longitude: 78.397};
const KITCHEN = {latitude: 17.501, longitude: 78.404};
const RIDER = {latitude: 17.493, longitude: 78.4};

const mounted: ReactTestRenderer.ReactTestRenderer[] = [];
function show(props: Partial<React.ComponentProps<typeof OrderMap>> = {}) {
  let tree!: ReactTestRenderer.ReactTestRenderer;
  act(() => {
    tree = ReactTestRenderer.create(
      <OrderMap
        accessibilityLabel="Delivery map"
        blurred={false}
        courier={RIDER}
        home={HOME}
        homeName="Ananya"
        kitchen={KITCHEN}
        kitchenName="Amma Vanta"
        orderId="order"
        {...props}
      />,
    );
  });
  mounted.push(tree);
  return tree.root;
}
const marker = (root: ReactTestRenderer.ReactTestInstance, id: string) =>
  root.findAll(node => (node.type as unknown) === 'Marker' && node.props.id === id)[0];
const texts = (node: ReactTestRenderer.ReactTestInstance) =>
  node.findAll(entry => typeof entry.type === 'string' && typeof entry.props.children === 'string').map(entry => entry.props.children);

beforeEach(() => {
  mockRoad.mockReset().mockReturnValue(null);
  mockStyle.data = {version: 8, layers: []};
  mockStyle.isError = false;
});
afterEach(() => act(() => mounted.splice(0).forEach(tree => tree.unmount())));

describe('the live order map', () => {
  it('names the kitchen and the customer under their pins, and never the rider', () => {
    const root = show();
    expect(texts(marker(root, 'order-kitchen'))).toContain('Amma Vanta');
    expect(texts(marker(root, 'order-home'))).toContain('Ananya');
    expect(texts(marker(root, 'order-courier'))).toEqual([]);
  });

  it("puts the chef's face in the kitchen pin", () => {
    const pin = marker(show({chefPhotoUrl: 'https://craves.in/media/chef.jpg'}), 'order-kitchen');
    expect(pin.findByType(Image).props.source).toEqual({uri: 'https://craves.in/media/chef.jpg'});
  });

  it.each([false, true])('writes Craves on the bike box, never backwards (riding left: %s)', facingLeft => {
    let tree!: ReactTestRenderer.ReactTestRenderer;
    act(() => {
      tree = ReactTestRenderer.create(<RiderBike facingLeft={facingLeft} />);
    });
    mounted.push(tree);
    const drawn = (start: string) => tree.root.findAll(node => typeof node.props.d === 'string' && node.props.d.startsWith(start));
    expect(CRAVES_LETTERS).toBeTruthy();
    // The whole bike is mirrored when it rides left, so the letters are mirrored back.
    expect(drawn(CRAVES_LETTERS)[0].props.transform).toContain(facingLeft ? 'scale(-0.42 0.42)' : 'scale(0.42 0.42)');
    expect(drawn('M0 6 C-8 0')).toHaveLength(0);
  });

  it('shows no kitchen pin until the server says where to draw it', () => {
    expect(marker(show({kitchen: null}), 'order-kitchen')).toBeUndefined();
  });

  it('parks the bike beside the kitchen pin, without a line, until the rider has left', () => {
    const root = show({courier: {...KITCHEN}});
    expect(marker(root, 'order-courier').props.offset[0]).toBeGreaterThan(0);
    expect(root.findAll(node => (node.type as unknown) === 'GeoJSONSource')).toHaveLength(0);
    // No road is asked for either: it would start at the pin.
    expect(mockRoad).toHaveBeenLastCalledWith('order', false);
  });

  it('draws the road from the rider to the door', () => {
    mockRoad.mockReturnValue([RIDER, {latitude: 17.488, longitude: 78.399}, HOME]);
    const root = show();
    const line = root.findAll(node => (node.type as unknown) === 'GeoJSONSource')[0].props.data;
    expect(line.geometry.coordinates[0]).toEqual([RIDER.longitude, RIDER.latitude]);
    expect(line.geometry.coordinates.at(-1)).toEqual([HOME.longitude, HOME.latitude]);
    expect(marker(root, 'order-courier').props.offset[0]).toBe(0);
  });

  it('keeps the plain map behind the blur before pick up', () => {
    const root = show({blurred: true});
    expect(marker(root, 'order-kitchen')).toBeUndefined();
    expect(marker(root, 'order-courier')).toBeUndefined();
  });

  it('uses the Ola map when the own map cannot be read, and no map while it loads', () => {
    mockStyle.data = undefined;
    expect(show().findAll(node => (node.type as unknown) === 'Map')).toHaveLength(0);
    mockStyle.isError = true;
    expect(show().find(node => (node.type as unknown) === 'Map').props.mapStyle).toContain('/style.json');
  });
});
