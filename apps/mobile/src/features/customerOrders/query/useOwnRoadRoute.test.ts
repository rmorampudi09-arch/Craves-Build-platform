import {decodePolyline} from '../presentation/orderRoute';
import {parseOwnRoadRoute} from './useOwnRoadRoute';

jest.mock('@tanstack/react-query', () => ({useQuery: jest.fn()}));

// (17.43, 78.47) to (17.41, 78.44), encoded with six decimal places: what the route engine sends.
const SHAPE = '_~yf`@_vlttC~`f@~qy@';

describe("the own map's road route", () => {
  it('decodes the route engine\'s six-decimal path', () => {
    expect(decodePolyline(SHAPE, 1e6)).toEqual([
      {latitude: 17.43, longitude: 78.47},
      {latitude: 17.41, longitude: 78.44},
    ]);
    expect(parseOwnRoadRoute({routePath: SHAPE})).toHaveLength(2);
  });

  it('gives no road for no path, a broken path, one point, or a path that leaves the own map', () => {
    expect(parseOwnRoadRoute({routePath: null})).toBeNull();
    expect(parseOwnRoadRoute(null)).toBeNull();
    expect(parseOwnRoadRoute({routePath: 'not a polyline!'})).toBeNull();
    expect(parseOwnRoadRoute({routePath: '_~yf`@_vlttC'})).toBeNull();
    // The same string read at five decimals lands far outside Hyderabad.
    expect(decodePolyline(SHAPE).every(point => point.latitude > 100)).toBe(true);
    expect(parseOwnRoadRoute({routePath: '_p~iF~ps|U_ulLnnqC'})).toBeNull();
  });
});
