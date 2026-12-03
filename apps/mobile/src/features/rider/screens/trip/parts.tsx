// Pieces shared by the trip steps (docs/riders/SCREENS.md 9–14), drawn as prototype v15.
import React, {type ReactNode} from 'react';
import {Linking, Text, View} from 'react-native';
import {Icon, type IconName} from '../../../../shared/components';
import {colors, font, spacing, themedStyles, typography} from '../../theme';
import type {DeliverBody, FailBody, Place, Trip, TripAction} from '../../api/contract';
import {RiderHeader} from '../../components/RiderHeader';
import {SlideToConfirm} from '../../components/SlideToConfirm';
import {RiderBadge} from '../../components/StatusBadge';
import {Card, RateRow} from '../../components/ui';
import {distanceMeters, formatKm, minutesFor} from '../../domain/format';
import {riderOnlineService} from '../../native/riderOnlineService';
import {useStrings} from '../../strings/StringsProvider';

/** Sends a step through the offline queue; resolves false when the server refused it. The screen shows its step at once. */
export type RunStep = (action: TripAction, body?: DeliverBody | FailBody) => Promise<boolean>;

/** What every trip step gets from TripScreen. */
export interface StepProps {
  trip: Trip;
  run: RunStep;
  /** Steps are saved on the phone and still waiting to reach the server. */
  syncing: boolean;
}

export function call(phone: string) {
  Linking.openURL(`tel:${phone}`).catch(() => undefined);
}

/** Two-wheeler navigation in the Google Maps app; falls back to the web link if the app is missing. */
export function navigateTo(place: Place) {
  const at = `${place.lat},${place.lng}`;
  Linking.openURL(`google.navigation:q=${at}&mode=l`).catch(() =>
    Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${at}&travelmode=two-wheeler`),
  );
}

/**
 * The trip's header, as drawn: "Order #0BDE0101" over one quiet line ("₹86 locked"), then SOS and Help. No status chip:
 * the route strip at the top of the body says the step.
 */
export function TripHeader({trip, sub, title}: {trip: Trip; sub?: string; title?: string}) {
  const t = useStrings().strings.trip;
  return <RiderHeader title={title ?? t.orderTitle(trip.orderCode)} sub={sub} tripId={trip.tripId} chip={false} help />;
}

/** "Saved · will sync" while steps wait in the offline queue. */
export function SyncNote({show}: {show: boolean}) {
  const {strings} = useStrings();
  return show ? <RiderBadge label={strings.common.savedWillSync} tone="info" testID="rider-sync-note" /> : null;
}

/**
 * Where to go, as drawn: a soft square with the place's picture, the street line big, the area under it, and under a
 * thin line the landmark (or `noLandmark`, when the server sent none and saying so helps).
 */
export function AddressCard({icon, place, noLandmark}: {icon: IconName; place: Place; noLandmark?: string}) {
  const t = useStrings().strings.trip;
  const landmark = place.landmark ? t.landmark(place.landmark) : noLandmark;
  return (
    <Card style={styles.address}>
      <View style={styles.addressIcon}>
        <Icon name={icon} size={22} color={colors.textPrimary} surface={false} />
      </View>
      <View style={styles.addressWords}>
        <Text style={styles.street}>{place.address}</Text>
        <Text style={styles.area}>{place.area}</Text>
        {landmark ? (
          <View style={styles.landmarkLine}>
            <Text style={[styles.landmark, !place.landmark && styles.noLandmark]}>{landmark}</Text>
          </View>
        ) : null}
      </View>
    </Card>
  );
}

/** One fact with its picture, bold, as the trip lists the distance, the food and the pay. */
export function InfoLine({icon, children, testID}: {icon: IconName; children: ReactNode; testID?: string}) {
  return (
    <View style={styles.info} testID={testID}>
      <Icon name={icon} size={20} color={colors.textSecondary} surface={false} />
      <Text style={styles.infoText}>{children}</Text>
    </View>
  );
}

/** The pinned step and, under it, how it works ("Slide, or tap twice, to confirm"); TalkBack hears that as the hint. */
export function SlideFooter({label, onConfirm, testID}: {label: string; onConfirm: () => void; testID: string}) {
  const {strings} = useStrings();
  return (
    <View style={styles.slide}>
      <SlideToConfirm label={label} onConfirm={onConfirm} testID={testID} />
      <Text accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[text.small, text.center]}>
        {strings.common.slideHint}
      </Text>
    </View>
  );
}

/** Key–value rows in a card ("Food ready · about 20:10" on the Reached sheet). */
export function TripRows({rows}: {rows: [string, string][]}) {
  return (
    <Card style={styles.rows}>
      {rows.map(([label, value]) => (
        <RateRow key={label} label={label} value={value} />
      ))}
    </Card>
  );
}

/** "0.6 km, about 3 min": the offer's distance when the server sent it, else from the phone's last fix; null without either. */
export function distanceLine(offerM: number | undefined, to: Place, t: {kmAbout: (km: string, minutes: number) => string}): string | null {
  const fix = riderOnlineService.lastFix();
  const metres = offerM ?? (fix ? distanceMeters(fix, to) : null);
  return metres === null ? null : t.kmAbout(formatKm(metres), minutesFor(metres));
}

export const text = themedStyles(c => ({
  small: {fontFamily: font.regular, fontSize: typography.small, color: c.textSecondary},
  body: {fontFamily: font.regular, fontSize: typography.body, color: c.textPrimary},
  bold: {fontFamily: font.bold},
  secondary: {color: c.textSecondary},
  center: {textAlign: 'center'},
  // The step's question, as drawn: 26 bold.
  title: {fontSize: typography.hero, fontFamily: font.bold, color: c.textPrimary},
  // The one plain line under it.
  sub: {fontFamily: font.semibold, fontSize: 15, color: c.textSecondary},
  heading: {fontSize: typography.heading, fontFamily: font.bold, color: c.textPrimary},
}));

const styles = themedStyles(c => ({
  address: {flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, padding: 14},
  addressIcon: {width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: c.muted},
  addressWords: {flex: 1, gap: 2},
  street: {fontFamily: font.bold, fontSize: 18, color: c.textPrimary},
  area: {fontFamily: font.semibold, fontSize: typography.body, color: c.textSecondary},
  landmarkLine: {marginTop: 6, paddingTop: 6, borderTopWidth: 1.5, borderTopColor: c.border},
  landmark: {fontFamily: font.semibold, fontSize: typography.small, color: c.textPrimary},
  noLandmark: {color: c.textSecondary},
  info: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  infoText: {flex: 1, fontFamily: font.bold, fontSize: typography.body, color: c.textPrimary},
  slide: {gap: spacing.xs},
  rows: {gap: 10},
}));
