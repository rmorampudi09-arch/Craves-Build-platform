import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DeliveryStatusContractError,
  decodeRoute,
  parseDeliveryStatusResponse,
  presentationFor,
  safeTrackingUrl,
  shouldAutoRefresh,
} from './delivery-status.ts';

const ORDER_ID = '11111111-2222-4333-8444-555555555555';
const JOB_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

test('parses and sanitizes the public delivery response', () => {
  const parsed = parseDeliveryStatusResponse({
    orderId: ORDER_ID,
    deliveryJobId: JOB_ID,
    providerId: 'borzo',
    providerDeliveryId: 'must-not-leak',
    status: 'IN_TRANSIT',
    trackingUrl: 'https://tracking.example/order/1',
    observedAt: '2026-07-29T00:00:00Z',
    rawPayload: { secret: true },
    history: [{
      oldStatus: 'PICKED_UP',
      newStatus: 'IN_TRANSIT',
      trackingUrl: 'https://tracking.example/order/1',
      observedAt: '2026-07-29T00:00:00Z',
      recordedAt: '2026-07-29T00:00:01Z',
      providerDeliveryId: 'must-not-leak',
    }],
  });
  assert.equal(parsed.status, 'IN_TRANSIT');
  assert.equal(parsed.history.length, 1);
  assert.equal('providerDeliveryId' in parsed, false);
  assert.equal('rawPayload' in parsed, false);
});

test('allows an owned order before its first delivery projection', () => {
  const parsed = parseDeliveryStatusResponse({
    orderId: ORDER_ID,
    deliveryJobId: null,
    providerId: null,
    status: null,
    trackingUrl: null,
    observedAt: null,
    history: [],
  });
  assert.equal(parsed.status, null);
  assert.equal(shouldAutoRefresh(parsed.status), true);
});

test('rejects unsupported statuses and invalid identifiers', () => {
  assert.throws(
    () => parseDeliveryStatusResponse({ orderId: 'bad', status: null, history: [] }),
    DeliveryStatusContractError,
  );
  assert.throws(
    () => parseDeliveryStatusResponse({ orderId: ORDER_ID, status: 'UNKNOWN', history: [] }),
    DeliveryStatusContractError,
  );
});

test('keeps only a 4-digit delivery code', () => {
  const base = { orderId: ORDER_ID, status: 'IN_TRANSIT', history: [] };
  assert.equal(parseDeliveryStatusResponse({ ...base, deliveryCode: '0719' }).deliveryCode, '0719');
  for (const deliveryCode of [undefined, null, '471', '47190', '47a9', ' 4719', 4719]) {
    assert.equal(parseDeliveryStatusResponse({ ...base, deliveryCode }).deliveryCode, null);
  }
});

test('accepts only HTTPS tracking links', () => {
  assert.equal(safeTrackingUrl('https://tracking.example/1'), 'https://tracking.example/1');
  assert.equal(safeTrackingUrl('http://tracking.example/1'), null);
  assert.equal(safeTrackingUrl('javascript:alert(1)'), null);
});

test('classifies terminal and attention states', () => {
  assert.equal(presentationFor('DELIVERED').terminal, true);
  assert.equal(presentationFor('FAILED').attention, true);
  assert.equal(shouldAutoRefresh('RETURNED'), false);
  assert.equal(shouldAutoRefresh('IN_TRANSIT'), true);
});

// Encoded polyline (Google's algorithm) at the given number of decimal places.
function encodePolyline(points: Array<[number, number]>, places: number): string {
  let out = '', lastLat = 0, lastLng = 0;
  const put = (delta: number) => {
    let value = delta < 0 ? ~(delta << 1) : delta << 1;
    while (value >= 0x20) { out += String.fromCharCode((0x20 | (value & 0x1f)) + 63); value >>= 5; }
    out += String.fromCharCode(value + 63);
  };
  for (const [lat, lng] of points) {
    const y = Math.round(lat * 10 ** places), x = Math.round(lng * 10 ** places);
    put(y - lastLat); put(x - lastLng); lastLat = y; lastLng = x;
  }
  return out;
}

test('decodes the own route engine\'s road route and drops every other kind', () => {
  const road: Array<[number, number]> = [[17.448312, 78.391544], [17.4401, 78.389], [17.437402, 78.389701]];
  assert.deepEqual(decodeRoute(encodePolyline(road, 6)), road.map(([latitude, longitude]) => ({ latitude, longitude })));
  assert.equal(decodeRoute(encodePolyline(road, 5)), null, 'a five-decimal route (Ola) lands outside the map');
  assert.equal(decodeRoute(encodePolyline([[17.44, 78.39], [28.61, 77.2]], 6)), null, 'a point outside Hyderabad');
  assert.equal(decodeRoute(encodePolyline([road[0]], 6)), null, 'one point is not a route');
  assert.equal(decodeRoute(encodePolyline(road, 6).slice(0, -1) + ' '), null, 'a broken line');
  assert.equal(decodeRoute(undefined), null);
  assert.equal(decodeRoute('x'.repeat(20_001)), null);

  const base = { orderId: ORDER_ID, deliveryJobId: null, providerId: 'craves_fleet', status: 'IN_TRANSIT', trackingUrl: null, observedAt: null, history: [], deliveryCode: null };
  assert.equal(parseDeliveryStatusResponse({ ...base, routePath: encodePolyline(road, 6) }).route?.length, 3);
  assert.equal('route' in parseDeliveryStatusResponse({ ...base, routePath: encodePolyline(road, 5) }), false);
  assert.equal('route' in parseDeliveryStatusResponse(base), false);
});
