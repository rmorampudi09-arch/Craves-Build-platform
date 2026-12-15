import {decodePolyline, glideDuration, pointBetween, remainingRoute} from './orderRoute';

// ~200 m apart going north (0.0018 deg latitude is about 200 m).
const path = [0, 1, 2, 3].map(i => ({latitude: 17.4 + i * 0.0018, longitude: 78.4}));

describe('decodePolyline', () => {
  it('decodes the Google reference polyline', () => {
    const points = decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
    const expected = [
      {latitude: 38.5, longitude: -120.2},
      {latitude: 40.7, longitude: -120.95},
      {latitude: 43.252, longitude: -126.453},
    ];
    expect(points).toHaveLength(3);
    points.forEach((p, i) => {
      expect(p.latitude).toBeCloseTo(expected[i].latitude, 5);
      expect(p.longitude).toBeCloseTo(expected[i].longitude, 5);
    });
  });

  it('returns [] for an empty or cut-off string', () => {
    expect(decodePolyline('')).toEqual([]);
    expect(decodePolyline('_p~iF~ps|U_')).toEqual([]);
  });
});

describe('remainingRoute', () => {
  it('joins the courier to the path after its nearest vertex', () => {
    const courier = {latitude: path[1].latitude + 0.00018, longitude: 78.4};
    expect(remainingRoute(path, courier)).toEqual([courier, path[2], path[3]]);
  });

  it('ends at the last point when the courier is there', () => {
    const courier = {...path[3]};
    expect(remainingRoute(path, courier)).toEqual([courier, path[3]]);
  });

  it('is null when the courier is off the route', () => {
    expect(remainingRoute(path, {latitude: path[1].latitude, longitude: 78.4 + 0.0038})).toBeNull();
  });

  it('is null for a path under 2 points', () => {
    expect(remainingRoute([path[0]], path[0])).toBeNull();
  });
});

describe('the gliding rider pin', () => {
  const from = {latitude: 17.4, longitude: 78.4};
  const to = {latitude: 17.5, longitude: 78.6};

  it('moves in a straight line and ends exactly on the new position', () => {
    expect(pointBetween(from, to, 0)).toEqual(from);
    const half = pointBetween(from, to, 0.5);
    expect(half.latitude).toBeCloseTo(17.45, 6);
    expect(half.longitude).toBeCloseTo(78.5, 6);
    expect(pointBetween(from, to, 1)).toBe(to);
    expect(pointBetween(from, to, 7)).toBe(to);
    expect(pointBetween(from, to, Number.NaN)).toBe(to);
    expect(pointBetween(from, to, -1)).toEqual(from);
  });

  it('takes the time since the last position, between 0.3 and 5 seconds', () => {
    expect(glideDuration(5000)).toBe(5000);
    expect(glideDuration(40)).toBe(300);
    expect(glideDuration(60_000)).toBe(5000);
  });
});
