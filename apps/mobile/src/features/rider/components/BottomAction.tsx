import React, {useState} from 'react';
import {Pressable, StyleProp, Text, View, ViewStyle} from 'react-native';
import {Icon, LoadingIndicator, type IconName} from '../../../shared/components';
import {borderWidth, colors, font, iconSize, spacing, themedStyles, touchTarget, typography} from '../theme';
import {useReducedMotionPreference} from '../../../design/reducedMotion';

/**
 * The rider button (DESIGN.md "Buttons"; prototype v15): radius 16, no shadow.
 * - variant: primary (56 dp, flame red, white bold label), outline (56 dp, white with a 2 dp flame red line and red
 *   label: every second action), ghost (red text link), neutral (grey text link) or go (56 dp, deep green, white
 *   label: Navigate and the finish).
 * - size: "tall" is the 72 dp Accept, "compact" the 48 dp in-card button.
 * - disabled shows the locked look (muted fill, grey label); pass leftIcon="lock-outline" when it unlocks later.
 * - locked has that look but still answers a tap: Go online, while something must be fixed first, opens what to fix.
 * It ignores repeat taps until its async action settles, so a double tap never sends a trip step twice; meanwhile it
 * shows a spinner, with `busyLabel` beside it when given ("Sending code…").
 */
export function BottomAction({
  label,
  busyLabel,
  onPress,
  disabled,
  locked = false,
  variant = 'primary',
  size,
  leftIcon,
  accessibilityHint,
  style,
  testID,
}: {
  label: string;
  busyLabel?: string;
  onPress: () => Promise<unknown> | void;
  disabled?: boolean;
  locked?: boolean;
  variant?: 'primary' | 'outline' | 'ghost' | 'neutral' | 'go';
  size?: 'tall' | 'compact';
  leftIcon?: IconName;
  accessibilityHint?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  const [busy, setBusy] = useState(false);
  const reduceMotion = useReducedMotionPreference();
  const blocked = Boolean(disabled) || busy;
  const color = disabled || locked || variant === 'neutral'
    ? colors.textSecondary
    : variant === 'primary' || variant === 'go'
      ? colors.white
      : variant === 'ghost' || variant === 'outline'
        ? colors.redText
        : colors.textPrimary;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={busy && busyLabel ? busyLabel : label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{disabled: blocked, busy}}
      disabled={blocked}
      testID={testID}
      onPress={() => {
        if (busy) {
          return;
        }
        const result = onPress();
        if (result instanceof Promise) {
          setBusy(true);
          result.finally(() => setBusy(false));
        }
      }}
      style={({pressed}) => [
        styles.base,
        styles[variant],
        size && styles[size],
        (disabled || locked) && variant !== 'ghost' && variant !== 'neutral' && styles.locked,
        pressed && (variant === 'primary' && !disabled && !locked ? styles.primaryPressed : styles.pressed),
        pressed && !reduceMotion && styles.pressedMotion,
        style,
      ]}>
      {busy && busyLabel ? (
        <View style={styles.row}>
          <LoadingIndicator accessible={false} color={color} size="small" />
          <Text style={[styles.label, size && labelSize[size], {color}]}>{busyLabel}</Text>
        </View>
      ) : busy ? (
        <LoadingIndicator accessible={false} color={color} size="small" />
      ) : (
        <View style={styles.row}>
          {leftIcon ? (
            <Icon name={leftIcon} size={variant === 'outline' || variant === 'go' ? iconSize.lg : iconSize.sm} color={color} surface={false} />
          ) : null}
          <Text style={[styles.label, size && labelSize[size], {color}]}>{label}</Text>
        </View>
      )}
    </Pressable>
  );
}

const styles = themedStyles(c => ({
  // The vertical padding only shows when a label wraps (Telugu, Hindi, Kannada or large text): the lines keep off the edge.
  base: {
    minHeight: touchTarget.comfortable,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.xs,
    borderRadius: 16,
  },
  primary: {backgroundColor: c.flameRed},
  primaryPressed: {backgroundColor: c.flameRedAccessible},
  outline: {backgroundColor: c.surface, borderWidth: borderWidth.strong, borderColor: c.flameRed},
  // Go (Navigate, and Ready for the next order after a delivery): the deep green the finish uses, white words, Day or Night.
  go: {backgroundColor: c.doneHead},
  ghost: {minHeight: touchTarget.minimum, paddingHorizontal: spacing.xs},
  neutral: {minHeight: touchTarget.minimum, paddingHorizontal: spacing.xs},
  tall: {minHeight: 72},
  compact: {minHeight: touchTarget.minimum},
  locked: {backgroundColor: c.muted, borderWidth: 0},
  pressed: {opacity: 0.8},
  pressedMotion: {transform: [{scale: 0.985}]},
  row: {flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs},
  label: {flexShrink: 1, fontSize: typography.button, fontFamily: font.bold, textAlign: 'center'},
}));

const labelSize = themedStyles(() => ({
  tall: {fontSize: typography.headerTitle},
  compact: {fontSize: typography.body},
}));
