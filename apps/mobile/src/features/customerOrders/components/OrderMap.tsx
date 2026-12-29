import React, {useEffect, useRef, useState, type ReactNode} from 'react';
import {AccessibilityInfo, StyleSheet, Text, View, type StyleProp, type ViewStyle} from 'react-native';
import {BlurTargetView, BlurView} from 'expo-blur';
import {
  Camera,
  GeoJSONSource,
  Layer,
  Map as MapLibreMap,
  Marker,
  type CameraStop,
} from '@maplibre/maplibre-react-native';
import {colors} from '../../../design/tokens';
import {iosType} from '../../../design/iosType';
import {insideOwnMap, mapTilesBaseUrl, olaMapStyleUrl, OWN_MAP_BOUNDS} from '../../maps/olaMapTiles';
import {useMapTilesReferer, type MapPoint} from '../../maps/OlaMapPicker';
import {useSoftMapStyle} from '../../maps/softMapStyle';
import {glideDuration, pointBetween, pointsInView, remainingRoute, waitsAtKitchen} from '../presentation/orderRoute';
import {useOwnRoadRoute} from '../query/useOwnRoadRoute';
import {HomePin, KitchenPin, PIN_TIP, RiderBike} from './MapPins';

/** Hyderabad, where Craves delivers today: the blurred backdrop when an order has no map pin. */
const FALLBACK_CENTER: MapPoint = {latitude: 17.385, longitude: 78.4867};
/** A pin stands 57 above its place and its name hangs 30 below; a name is up to 150 wide. */
const EDGE_PADDING = {top: 72, right: 84, bottom: 48, left: 84};
/** On the full tracking map the pins also stay clear of the status bar and the back button. */
const FULL_TOP_PADDING = 132;
const PIN_OFFSET: [number, number] = [0, -PIN_TIP];
/** Its wheels stand on the place; while it waits, it stands beside the kitchen pin. */
const BIKE_OFFSET: [number, number] = [0, 10];
const BIKE_WAITING_OFFSET: [number, number] = [62, 4];

interface Props {
  /** Where the order is going. */
  home: MapPoint | null;
  /** The delivery partner, once the server reports a position. */
  courier: MapPoint | null;
  /** The customer's name, under the house pin. */
  homeName?: string | null;
  /** Where the server says to draw the kitchen: 100 m from the real one. */
  kitchen?: MapPoint | null;
  kitchenName?: string;
  chefPhotoUrl?: string | null;
  /** The road path kitchen to house, decoded; drawn solid when the courier is on it. */
  routePath?: MapPoint[] | null;
  /** The order, so the own map can ask Craves' route engine for the road from the rider to the door. */
  orderId?: string;
  /** Before pickup the map is only a backdrop: blurred, washed out and still. */
  blurred: boolean;
  interactive?: boolean;
  /** Extra camera padding at the bottom, for a sheet that overlaps the map. */
  bottomInset?: number;
  accessibilityLabel: string;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}

const lngLat = (point: MapPoint): [number, number] => [point.longitude, point.latitude];

function cameraFor(
  home: MapPoint | null,
  courier: MapPoint | null,
  kitchen: MapPoint | null,
  blurred: boolean,
  topPadding: number,
  bottomInset: number,
): CameraStop {
  const padding = {...EDGE_PADDING, top: topPadding, bottom: EDGE_PADDING.bottom + bottomInset};
  const points = blurred ? [] : pointsInView(home, courier, kitchen);
  if (points.length > 1) {
    const latitudes = points.map(point => point.latitude);
    const longitudes = points.map(point => point.longitude);
    return {
      bounds: [Math.min(...longitudes), Math.min(...latitudes), Math.max(...longitudes), Math.max(...latitudes)],
      padding,
      duration: 600,
    };
  }
  const center = (blurred ? home : points[0]) ?? FALLBACK_CENTER;
  return {center: lngLat(center), zoom: blurred ? 14 : 15.5, padding, duration: 600};
}

/**
 * The courier pin's shown position. A new position arrives every few seconds; the pin moves to it over the time since
 * the previous one, so it reads as steady movement. With reduced motion on, it jumps.
 */
function useGlide(target: MapPoint | null): MapPoint | null {
  const [shown, setShown] = useState(target);
  const current = useRef(target);
  const arrivedAt = useRef(Date.now());
  const still = useRef(false);
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled()
      .then(reduced => {
        still.current = reduced;
      })
      .catch(() => undefined);
  }, []);
  const latitude = target?.latitude;
  const longitude = target?.longitude;
  useEffect(() => {
    const to = latitude === undefined || longitude === undefined ? null : {latitude, longitude};
    const from = current.current;
    const began = Date.now();
    const duration = glideDuration(began - arrivedAt.current);
    arrivedAt.current = began;
    if (!to || !from || still.current) {
      current.current = to;
      setShown(to);
      return;
    }
    let frame = requestAnimationFrame(function step() {
      const next = pointBetween(from, to, (Date.now() - began) / duration);
      current.current = next;
      setShown(next);
      if (next.latitude !== to.latitude || next.longitude !== to.longitude) {
        frame = requestAnimationFrame(step);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [latitude, longitude]);
  return shown;
}

export function OrderMap({
  home,
  homeName,
  courier,
  kitchen = null,
  kitchenName,
  chefPhotoUrl,
  routePath,
  orderId,
  blurred,
  interactive = false,
  bottomInset = 0,
  accessibilityLabel,
  style,
  children,
}: Props) {
  const base = mapTilesBaseUrl();
  useMapTilesReferer(base);
  const target = useRef<View>(null);
  const [failed, setFailed] = useState(false);
  // Craves' own map first; the Ola map if it does not load, or when a pin is outside what the own map covers.
  const [ownFailed, setOwnFailed] = useState(false);
  const covered = !ownFailed && [home, courier, kitchen].every(point => !point || insideOwnMap(point));
  const softStyle = useSoftMapStyle(covered);
  const own = covered && !softStyle.isError;
  const mapStyle = own ? softStyle.data : olaMapStyleUrl(base);
  const gestures = interactive && !blurred;
  // The pin glides between positions; the camera and the map choice follow the reported position itself.
  const pin = useGlide(courier);
  const showCourier = pin && !blurred;
  const waiting = waitsAtKitchen(kitchen, courier);
  // The server's road path comes from Ola, so it is drawn on the Ola map only; the own map draws the road from
  // Craves' own route engine, and keeps the dotted line when there is none.
  const ownRoad = useOwnRoadRoute(orderId, Boolean(own && home && showCourier && !waiting));
  const path = own ? ownRoad : routePath;
  const onRoad = home && showCourier && path ? remainingRoute(path, pin) : null;
  const last = onRoad?.[onRoad.length - 1];
  const road =
    onRoad && home
      ? last && last.latitude === home.latitude && last.longitude === home.longitude
        ? onRoad
        : [...onRoad, home]
      : null;
  const route: GeoJSON.Feature | null =
    home && showCourier && !waiting
      ? {
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'LineString',
            coordinates: (road ?? [pin, home]).map(lngLat),
          },
        }
      : null;

  return (
    <View accessibilityLabel={accessibilityLabel} style={[styles.frame, style]}>
      <BlurTargetView ref={target} style={StyleSheet.absoluteFill}>
        {failed || !mapStyle ? null : (
          <MapLibreMap
            style={StyleSheet.absoluteFill}
            // A TextureView is part of the view tree, so the blur can sample it.
            androidView="texture"
            mapStyle={mapStyle}
            dragPan={gestures}
            touchZoom={gestures}
            doubleTapZoom={gestures}
            doubleTapHoldZoom={gestures}
            touchRotate={false}
            touchPitch={false}
            compass={false}
            logo={false}
            attribution={false}
            onDidFailLoadingMap={() => (own ? setOwnFailed(true) : setFailed(true))}>
            <Camera
              {...cameraFor(home, courier, kitchen, blurred, interactive ? FULL_TOP_PADDING : EDGE_PADDING.top, bottomInset)}
              maxBounds={own ? OWN_MAP_BOUNDS : undefined}
              maxZoom={17}
            />
            {route ? (
              <GeoJSONSource id="order-route" data={route}>
                <Layer
                  id="order-route-edge"
                  type="line"
                  layout={{'line-cap': 'round', 'line-join': 'round'}}
                  paint={{'line-color': colors.white, 'line-width': 8, 'line-opacity': road ? 1 : 0}}
                />
                <Layer
                  id="order-route-line"
                  type="line"
                  layout={{'line-cap': 'round', 'line-join': 'round'}}
                  paint={{
                    'line-color': colors.espressoBrown,
                    'line-width': 4.5,
                    // Explicit in both states so the style never relies on a paint key disappearing.
                    'line-dasharray': road ? [1, 0] : [0.1, 2],
                  }}
                />
              </GeoJSONSource>
            ) : null}
            {home ? (
              <Marker id="order-home" lngLat={lngLat(home)} anchor="top" offset={PIN_OFFSET}>
                <HomePin name={blurred ? null : homeName} />
              </Marker>
            ) : null}
            {kitchen && !blurred ? (
              <Marker id="order-kitchen" lngLat={lngLat(kitchen)} anchor="top" offset={PIN_OFFSET}>
                <KitchenPin name={kitchenName} photoUrl={chefPhotoUrl} />
              </Marker>
            ) : null}
            {showCourier ? (
              <Marker
                id="order-courier"
                lngLat={lngLat(pin)}
                anchor="bottom"
                offset={waiting ? BIKE_WAITING_OFFSET : BIKE_OFFSET}>
                <RiderBike facingLeft={Boolean(home && courier && home.longitude < courier.longitude)} />
              </Marker>
            ) : null}
          </MapLibreMap>
        )}
      </BlurTargetView>
      {blurred ? (
        <>
          <BlurView
            pointerEvents="none"
            blurTarget={target}
            blurMethod="dimezisBlurViewSdk31Plus"
            intensity={28}
            tint="light"
            style={StyleSheet.absoluteFill}
          />
          <View pointerEvents="none" style={styles.veil} />
        </>
      ) : (
        <Text style={[iosType.caption2, styles.attribution, {bottom: interactive ? bottomInset + 6 : 6}]}>
          {own ? '© OpenStreetMap contributors' : '© Ola Maps · © OpenStreetMap contributors'}
        </Text>
      )}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    overflow: 'hidden',
    backgroundColor: '#ECEAE7',
  },
  veil: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(255,255,255,0.38)',
  },
  attribution: {
    position: 'absolute',
    right: 8,
    paddingHorizontal: 4,
    borderRadius: 4,
    overflow: 'hidden',
    backgroundColor: 'rgba(255,255,255,0.82)',
    color: colors.textSecondary,
    fontSize: 9,
    lineHeight: 13,
  },
});
