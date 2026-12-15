import React, {useEffect, useRef, useState, type ReactNode} from 'react';
import {AccessibilityInfo, StyleSheet, Text, View, type StyleProp, type ViewStyle} from 'react-native';
import {BlurTargetView, BlurView} from 'expo-blur';
import MaterialDesignIcons from '@react-native-vector-icons/material-design-icons';
import {
  Camera,
  GeoJSONSource,
  Layer,
  Map as MapLibreMap,
  Marker,
  type CameraStop,
} from '@maplibre/maplibre-react-native';
import {colors, iconSize} from '../../../design/tokens';
import {iosType} from '../../../design/iosType';
import {insideOwnMap, mapTilesBaseUrl, olaMapStyleUrl, OWN_MAP_BOUNDS, OWN_MAP_STYLE_URL} from '../../maps/olaMapTiles';
import {useMapTilesReferer, type MapPoint} from '../../maps/OlaMapPicker';
import {glideDuration, pointBetween, remainingRoute} from '../presentation/orderRoute';
import {useOwnRoadRoute} from '../query/useOwnRoadRoute';

/** Hyderabad, where Craves delivers today: the blurred backdrop when an order has no map pin. */
const FALLBACK_CENTER: MapPoint = {latitude: 17.385, longitude: 78.4867};
const EDGE_PADDING = {top: 72, right: 56, bottom: 56, left: 56};

interface Props {
  /** Where the order is going. */
  home: MapPoint | null;
  /** The delivery partner, once the server reports a position. */
  courier: MapPoint | null;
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
  blurred: boolean,
  bottomInset: number,
): CameraStop {
  const padding = {...EDGE_PADDING, bottom: EDGE_PADDING.bottom + bottomInset};
  if (home && courier && !blurred) {
    return {
      bounds: [
        Math.min(home.longitude, courier.longitude),
        Math.min(home.latitude, courier.latitude),
        Math.max(home.longitude, courier.longitude),
        Math.max(home.latitude, courier.latitude),
      ],
      padding,
      duration: 600,
    };
  }
  const center = (blurred ? home : courier ?? home) ?? FALLBACK_CENTER;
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
  courier,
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
  const own = !ownFailed && [home, courier].every(point => !point || insideOwnMap(point));
  const gestures = interactive && !blurred;
  // The pin glides between positions; the camera and the map choice follow the reported position itself.
  const pin = useGlide(courier);
  const showCourier = pin && !blurred;
  // The server's road path comes from Ola, so it is drawn on the Ola map only; the own map draws the road from
  // Craves' own route engine, and keeps the dotted line when there is none.
  const ownRoad = useOwnRoadRoute(orderId, Boolean(own && home && showCourier));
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
    home && showCourier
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
        {failed ? null : (
          <MapLibreMap
            style={StyleSheet.absoluteFill}
            // A TextureView is part of the view tree, so the blur can sample it.
            androidView="texture"
            mapStyle={own ? OWN_MAP_STYLE_URL : olaMapStyleUrl(base)}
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
            <Camera {...cameraFor(home, courier, blurred, bottomInset)} maxBounds={own ? OWN_MAP_BOUNDS : undefined} />
            {route ? (
              <GeoJSONSource id="order-route" data={route}>
                <Layer
                  id="order-route-line"
                  type="line"
                  layout={{'line-cap': 'round', 'line-join': 'round'}}
                  paint={{
                    'line-color': colors.espressoBrown,
                    'line-width': 3.5,
                    // Explicit in both states so the style never relies on a paint key disappearing.
                    'line-dasharray': road ? [1, 0] : [0.1, 2],
                  }}
                />
              </GeoJSONSource>
            ) : null}
            {home ? (
              <Marker id="order-home" lngLat={lngLat(home)} anchor="center">
                <View style={styles.homePin}>
                  <MaterialDesignIcons name="home-variant" size={iconSize.sm} color={colors.white} />
                </View>
              </Marker>
            ) : null}
            {showCourier ? (
              <Marker id="order-courier" lngLat={lngLat(pin)} anchor="center">
                <View style={styles.courierPin}>
                  <MaterialDesignIcons name="moped" size={iconSize.sm} color={colors.white} />
                </View>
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
        <Text style={[iosType.caption2, styles.attribution]}>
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
  homePin: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 18,
    borderWidth: 3,
    borderColor: colors.white,
    backgroundColor: colors.espressoBrown,
  },
  courierPin: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 20,
    borderWidth: 3,
    borderColor: colors.white,
    backgroundColor: colors.flameRedAccessible,
  },
  attribution: {
    position: 'absolute',
    right: 8,
    bottom: 6,
    color: colors.textSecondary,
    fontSize: 9,
    lineHeight: 11,
  },
});
