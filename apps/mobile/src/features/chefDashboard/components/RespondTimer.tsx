import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {colors, fontWeight, iconSize, radius, spacing, textDefaults, typography} from '../../../design/tokens';
import {
  acceptanceCountdown,
  durationWords,
  formatCountdown,
  wholeSeconds,
  type AcceptanceCountdown,
  type ChefAcceptance,
} from '../../../shared/chefAcceptance/chefAcceptance';
import {Badge} from '../../../shared/components/Badge';
import {Icon} from '../../../shared/components/Icon';

function useNow(intervalMs: number | null): number {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    if (intervalMs === null) {
      return undefined;
    }
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

/**
 * The phase of a chef accept countdown, re-read every second while it runs. No timer without `acceptance` or after the
 * countdown ends, so a screen showing the phase never disagrees with the number beside it.
 */
export function useAcceptanceCountdown(acceptance: ChefAcceptance | undefined): AcceptanceCountdown | null {
  const [now, setNow] = React.useState(() => Date.now());
  const countdown = acceptanceCountdown(acceptance, now);
  const running = countdown !== null && countdown.phase !== 'CHECKING';
  React.useEffect(() => {
    if (!running) {
      return undefined;
    }
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]); // not `acceptance`: a refetch brings a new object and must not restart the interval
  return countdown;
}

/** The line under the buttons: what happens when nobody answers. Null when there is nothing to say. */
export function acceptanceHint(acceptance: ChefAcceptance | undefined, nowMs: number): string | null {
  return hintForCountdown(acceptanceCountdown(acceptance, nowMs));
}

export function hintForCountdown(c: AcceptanceCountdown | null): string | null {
  if (!c || c.phase === 'CHECKING') {
    return null;
  }
  if (c.phase === 'LAST_CHANCE') {
    return 'The phone rings and vibrates until you answer.';
  }
  if (c.windowMs === null) {
    return null;
  }
  return c.lastChanceMs > 0
    ? `No answer in ${durationWords(c.windowMs)}: you get a last ${wholeSeconds(c.lastChanceMs)} seconds, then the order is cancelled and the customer refunded.`
    : `No answer in ${durationWords(c.windowMs)}: the order is cancelled and the customer refunded.`;
}

/** "Respond in 4:32" with a bar that empties towards the deadline. Shown only for an order that carries a deadline. */
export function RespondTimer({
  expiresAt,
  createdAt,
  acceptance,
}: {
  expiresAt: string;
  createdAt?: string | null;
  acceptance?: ChefAcceptance;
}) {
  const countdown = useAcceptanceCountdown(acceptance);
  const now = useNow(countdown ? null : 1000); // one timer per card
  if (countdown && countdown.phase !== 'CHECKING') {
    const last = countdown.phase === 'LAST_CHANCE';
    const tone = last
      ? colors.flameRedAccessible
      : countdown.remainingMs > 2 * 60_000
        ? colors.successText
        : colors.warningText;
    const fill = countdown.phaseTotalMs ? Math.min(1, countdown.remainingMs / countdown.phaseTotalMs) : null;
    const spokenMs = Math.ceil(countdown.remainingMs / 1000) * 1000; // same rounding as the shown number
    return (
      <View
        accessible
        accessibilityLabel={
          last
            ? `Last chance: ${durationWords(spokenMs)}, then the order is cancelled`
            : `${durationWords(spokenMs)} left to accept`
        }
        style={styles.block}>
        {last ? <Badge label={`Last ${wholeSeconds(countdown.lastChanceMs)} seconds`} style={styles.badge} tone="error" /> : null}
        <View style={styles.numberRow}>
          <Text allowFontScaling={textDefaults.allowFontScaling} style={[styles.number, {color: tone}]}>
            {formatCountdown(countdown.remainingMs)}
          </Text>
          <Text allowFontScaling={textDefaults.allowFontScaling} style={[styles.text, {color: tone}]}>
            {last ? 'then the order is cancelled' : 'left to accept'}
          </Text>
        </View>
        {fill !== null ? (
          <View style={styles.bar}>
            <View style={[styles.fill, {width: `${Math.max(0, Math.round(fill * 100))}%`, backgroundColor: tone}]} />
          </View>
        ) : null}
      </View>
    );
  }
  const remaining = Math.max(0, Date.parse(expiresAt) - now);
  const total = createdAt ? Date.parse(expiresAt) - Date.parse(createdAt) : NaN;
  const minutes = Math.floor(remaining / 60_000);
  const seconds = Math.floor((remaining % 60_000) / 1000);
  const tone = remaining < 5 * 60_000 ? colors.flameRedAccessible : remaining < 10 * 60_000 ? colors.warningText : colors.successText;
  const fill = total > 0 ? Math.min(1, remaining / total) : null;

  if (remaining === 0 || countdown?.phase === 'CHECKING') {
    return (
      <View style={styles.row}>
        <Icon color={colors.flameRedAccessible} name="clock" size={iconSize.xs} surface={false} />
        <Text allowFontScaling={textDefaults.allowFontScaling} style={[styles.text, {color: colors.flameRedAccessible}]}>
          Time to respond has passed
        </Text>
      </View>
    );
  }
  return (
    <View style={styles.row}>
      <Icon color={tone} name="clock" size={iconSize.xs} surface={false} />
      <Text allowFontScaling={textDefaults.allowFontScaling} style={[styles.text, {color: tone}]}>
        {`Respond in ${minutes}:${String(seconds).padStart(2, '0')}`}
      </Text>
      {fill !== null ? (
        <View style={styles.bar}>
          <View style={[styles.fill, {width: `${Math.round(fill * 100)}%`, backgroundColor: tone}]} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  block: {gap: spacing.xs},
  badge: {alignSelf: 'flex-start'},
  numberRow: {flexDirection: 'row', alignItems: 'baseline', gap: spacing.xs},
  number: {fontSize: typography.title, fontWeight: fontWeight.extrabold},
  row: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  text: {fontSize: typography.small, fontWeight: fontWeight.bold},
  bar: {flex: 1, height: 6, borderRadius: radius.pill, backgroundColor: colors.errorSoft, overflow: 'hidden'},
  fill: {height: '100%', borderRadius: radius.pill},
});
