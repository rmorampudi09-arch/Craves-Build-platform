import React from 'react';
import {Pressable, Text, View} from 'react-native';
import {useNavigation} from '@react-navigation/native';
import {Icon} from '../../../shared/components';
import {borderWidth, colors, font, iconSize, radius, spacing, themedStyles, touchTarget, typography} from '../theme';
import type {TripStep} from '../api/contract';
import type {RiderNav} from '../navigation';
import {isDemo} from '../riderConfig';
import {useActiveTrip, useRiderHome} from '../state/riderQueries';
import {useStrings} from '../strings/StringsProvider';
import {OfflineBanner} from './OfflineBanner';
import {RiderBadge} from './StatusBadge';

/** The trip's step, 1 to 4, as the status says it ("Trip · step 2 of 4"). */
export const STEP_NUMBER: Partial<Record<TripStep, number>> = {TO_KITCHEN: 1, AT_KITCHEN: 2, PICKED_UP: 3, AT_DROP: 4};

/**
 * The header of every working screen, with SOS at the right (docs/riders/SCREENS.md 0.2), or just before Help:
 * - title + status chip (pass `title`);
 * - no `title`: the chip only, or nothing but SOS and Help with `chip={false}` (Delivery saved);
 * - back + title, no chip (pass `back`), as on Trip pay, Payouts, Notice and Help.
 * `sub` puts one quiet line under a smaller title, as the trip draws it: "Order #0BDE0101" over "₹86 locked".
 * The chip says where the rider is: offline, waiting, or which trip step; `inactive` shows "Not active yet". A screen that
 * says it in its own words drops it (`chip={false}`, Home). `help` adds Help after SOS (prototype v15), which opens Help.
 * Long-press the chip for the demo controls. Under it, while the phone can't reach Craves, the offline strip.
 */
export function RiderHeader({
  title,
  sub,
  tripId,
  back,
  inactive,
  chip: showChip = true,
  help = false,
}: {
  title?: string;
  sub?: string;
  tripId?: string;
  back?: boolean;
  inactive?: boolean;
  chip?: boolean;
  help?: boolean;
}) {
  const {strings} = useStrings();
  const navigation = useNavigation<RiderNav>();
  const online = useRiderHome().data?.online ?? false;
  const step = useActiveTrip().data?.step;
  const stepNumber = step ? STEP_NUMBER[step] : undefined;
  const live = !inactive && (online || stepNumber !== undefined);
  // On a trip the chip takes the phase colour: peach while the kitchen is next, mint once the food is on board.
  const phase = inactive || !stepNumber ? null : stepNumber <= 2 ? styles.chipKitchen : styles.chipDrop;
  const chip = inactive
    ? strings.status.notActive
    : stepNumber
      ? strings.status.trip(stepNumber)
      : online
        ? strings.status.waiting
        : strings.status.offline;

  return (
    <>
      <View style={[styles.header, (back || !title) && styles.short]} testID="rider-header">
        {back ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={strings.common.back}
            onPress={() => navigation.goBack()}
            style={styles.back}
            testID="rider-back">
            <Icon name="chevron-left" size={iconSize.lg} color={colors.textPrimary} surface={false} />
          </Pressable>
        ) : null}
        <View style={styles.left}>
          {title ? (
            <View style={styles.titles}>
              {/* A long word (Kannada's "Trip complete") shrinks to fit beside SOS and Help instead of being cut. */}
              <Text
                accessibilityRole="header"
                style={[styles.title, sub ? styles.titleSmall : null]}
                numberOfLines={2}
                adjustsFontSizeToFit
                minimumFontScale={0.7}>
                {title}
              </Text>
              {sub ? (
                <Text style={styles.sub} numberOfLines={2}>
                  {sub}
                </Text>
              ) : null}
            </View>
          ) : null}
          {back || (!showChip && !isDemo) ? null : (
            <View style={styles.chips}>
              {showChip ? (
                <Pressable
                  accessibilityRole="text"
                  accessibilityLabel={chip}
                  delayLongPress={600}
                  onLongPress={isDemo || __DEV__ ? () => navigation.navigate('DevPanel') : undefined}
                  style={[styles.chip, live && styles.chipLive, phase]}
                  testID="rider-status-chip">
                  <View style={[styles.dot, live && styles.dotLive, phase && styles.dotPhase]} />
                  <Text style={[styles.chipText, phase && styles.chipTextPhase]}>{chip}</Text>
                </Pressable>
              ) : null}
              {isDemo ? (
                // The demo controls stay a long-press away where the chip is left off (Home, the trip).
                <Pressable accessibilityRole="text" delayLongPress={600} onLongPress={() => navigation.navigate('DevPanel')} testID="rider-demo-badge">
                  <RiderBadge label={strings.common.demoData} tone="warning" />
                </Pressable>
              ) : null}
            </View>
          )}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={strings.common.sosLabel}
          onPress={() => navigation.navigate('Sos', {tripId})}
          style={styles.sos}
          testID="rider-sos">
          <Text style={styles.sosText} numberOfLines={1}>
            {strings.common.sos}
          </Text>
        </Pressable>
        {help ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={strings.help.title}
            onPress={() => navigation.navigate('Help')}
            style={({pressed}) => [styles.help, pressed && styles.helpPressed]}
            testID="rider-help">
            <Icon name="phone" size={iconSize.sm} color={colors.flameRed} surface={false} />
            <Text style={styles.helpText}>{strings.help.title}</Text>
          </Pressable>
        ) : null}
      </View>
      <OfflineBanner />
    </>
  );
}

const styles = themedStyles(c => ({
  // The header sits on the screen's own colour (the ground, or white on a plain screen) with no line.
  header: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingLeft: spacing.md,
    paddingRight: spacing.sm,
    paddingVertical: spacing.xs,
  },
  short: {minHeight: 60},
  // The 48 dp target hangs 8 dp into the padding, so the title starts at 56 dp.
  back: {
    width: touchTarget.minimum,
    height: touchTarget.minimum,
    marginLeft: -spacing.xs,
    marginRight: -spacing.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  left: {flex: 1, gap: 6},
  titles: {gap: 2},
  title: {fontSize: typography.headerTitle, fontFamily: font.bold, color: c.textPrimary},
  titleSmall: {fontSize: typography.body},
  sub: {fontSize: typography.small, fontFamily: font.semibold, color: c.textSecondary},
  chips: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.xs},
  // Long statuses (Telugu, Kannada) wrap inside the chip instead of running past the header.
  chip: {
    minHeight: 32,
    maxWidth: '100%',
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.pill,
    borderWidth: borderWidth.standard,
    borderColor: c.border,
    backgroundColor: c.surface,
  },
  chipLive: {borderColor: c.successSoft, backgroundColor: c.successSoft},
  chipKitchen: {borderColor: c.kitchen, backgroundColor: c.kitchen},
  chipDrop: {borderColor: c.drop, backgroundColor: c.drop},
  dot: {width: 8, height: 8, borderRadius: 4, backgroundColor: c.textSecondary},
  dotLive: {backgroundColor: c.success},
  dotPhase: {backgroundColor: c.kitchenInk},
  chipText: {flexShrink: 1, fontSize: typography.small, fontFamily: font.semibold, color: c.textPrimary},
  chipTextPhase: {color: c.kitchenInk},
  // A pill, like Help beside it.
  sos: {
    minWidth: 64,
    height: touchTarget.minimum,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
    borderRadius: touchTarget.minimum / 2,
    backgroundColor: c.error,
  },
  sosText: {color: c.white, fontFamily: font.display, fontSize: typography.button, letterSpacing: 0.5},
  // As on the sign-in top bar: an outlined pill with the phone.
  help: {
    minHeight: touchTarget.minimum,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    borderRadius: touchTarget.minimum / 2,
    borderWidth: borderWidth.strong,
    borderColor: c.borderInteractive,
    backgroundColor: c.surface,
  },
  helpPressed: {backgroundColor: c.muted},
  helpText: {fontFamily: font.bold, fontSize: 15, color: c.textPrimary},
}));
