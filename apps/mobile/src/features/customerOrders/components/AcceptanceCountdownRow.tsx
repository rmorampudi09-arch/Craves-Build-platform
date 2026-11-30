import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {colors, radius, spacing} from '../../../design/tokens';
import {iosType, iosWeight} from '../../../design/iosType';
import {
  durationWords,
  formatCountdown,
  type AcceptanceCountdown,
} from '../../../shared/chefAcceptance/chefAcceptance';

const CHECKING_TEXT = 'Checking with the kitchen…';

/** The accept countdown under the three kitchen steps. */
export function AcceptanceCountdownRow({countdown}: {countdown: AcceptanceCountdown}) {
  const {phase, remainingMs, phaseTotalMs} = countdown;
  if (phase === 'CHECKING') {
    return (
      <View accessible accessibilityRole="timer" accessibilityLabel={CHECKING_TEXT} style={styles.root}>
        <Text style={[iosType.subheadline, styles.label]}>{CHECKING_TEXT}</Text>
      </View>
    );
  }
  const last = phase === 'LAST_CHANCE';
  const label = last ? 'last chance for the chef' : 'left for the chef to accept';
  const fill = phaseTotalMs ? Math.min(1, Math.max(0, remainingMs / phaseTotalMs)) : null;
  return (
    <View
      accessible
      accessibilityRole="timer"
      accessibilityLabel={`${durationWords(Math.ceil(remainingMs / 1000) * 1000)} ${label}`}
      style={styles.root}>
      <View style={styles.line}>
        <Text style={[iosType.title3, iosWeight.bold, {color: last ? colors.error : colors.textPrimary}]}>
          {formatCountdown(remainingMs)}
        </Text>
        <Text style={[iosType.subheadline, styles.label]}>{label}</Text>
      </View>
      {fill === null ? null : (
        <View style={[styles.track, last && styles.trackLast]}>
          <View
            style={[
              styles.fill,
              {width: `${fill * 100}%`, backgroundColor: last ? colors.error : colors.textPrimary},
            ]}
          />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {alignSelf: 'stretch', gap: spacing.xs, paddingHorizontal: spacing.sm, paddingBottom: spacing.xs},
  line: {flexDirection: 'row', alignItems: 'baseline', justifyContent: 'center', gap: spacing.xs},
  label: {color: colors.textSecondary, textAlign: 'center'},
  track: {height: 4, borderRadius: radius.pill, overflow: 'hidden', backgroundColor: colors.border},
  trackLast: {backgroundColor: colors.errorSoft},
  fill: {height: 4, borderRadius: radius.pill},
});
