// Choosing on the sign-up screens as prototype v15 draws it: big tiles, full-width option rows and a tick box, all with
// a 2 dp outline that turns 3 dp near-black when chosen (never red: red is the next step or a problem). What is chosen
// gets the flame-red tick, which springs in.
import React, {useEffect, useRef, type PropsWithChildren} from 'react';
import {AccessibilityInfo, Animated, Easing, Pressable, Text, View, type StyleProp, type ViewStyle} from 'react-native';
import {Icon, type IconName} from '../../../shared/components';
import {useReducedMotionPreference} from '../../../design/reducedMotion';
import {useStrings} from '../strings/StringsProvider';
import {borderWidth, colors, font, indicLine, spacing, themedStyles, touchTarget, typography} from '../theme';

// A quick overshoot, as the prototype's pop.
const POP = Easing.bezier(0.3, 1.25, 0.5, 1);

/**
 * Springs its content in from 40% as it fades in, once, when it mounts. `still` (reduce motion) just shows it. Pass the
 * screen's own reduce-motion reading: a fresh hook reads "reduce" until the phone answers, which would pop it late.
 */
export function Pop({still, style, children}: PropsWithChildren<{still: boolean; style?: StyleProp<ViewStyle>}>) {
  const shown = useRef(new Animated.Value(still ? 1 : 0)).current;
  useEffect(() => {
    if (!still) {
      Animated.timing(shown, {toValue: 1, duration: 220, easing: POP, useNativeDriver: true}).start();
    }
  }, [still, shown]);
  const scale = shown.interpolate({inputRange: [0, 1], outputRange: [0.4, 1]});
  return <Animated.View style={[style, {opacity: shown, transform: [{scale}]}]}>{children}</Animated.View>;
}

/**
 * A hero's entrance, once: the value starts at 0 and `play` animates it in, or it is simply set to 1 when the phone asks
 * for less motion. It asks the phone itself, once, so a screen opened cold never shows, hides and shows again while the
 * setting loads (useReducedMotionPreference reads "reduce" until then).
 */
export function useEntrance(play: (value: Animated.Value) => Animated.CompositeAnimation) {
  const value = useRef(new Animated.Value(0)).current;
  const latest = useRef(play);
  latest.current = play;
  useEffect(() => {
    let live = true;
    let running: Animated.CompositeAnimation | undefined;
    AccessibilityInfo.isReduceMotionEnabled().then(
      reduce => {
        if (!live) {
          return;
        }
        if (reduce) {
          value.setValue(1);
        } else {
          running = latest.current(value);
          running.start();
        }
      },
      () => live && value.setValue(1),
    );
    return () => {
      live = false;
      running?.stop();
    };
  }, [value]);
  return value;
}

/**
 * The flame-red circle with a white tick (approved, ready, phone set up): it pops in once, or just shows when the phone
 * asks for less motion. Decoration only: the title next to it says what happened.
 */
export function TickMark({testID}: {testID?: string}) {
  const shown = useEntrance(value => Animated.timing(value, {toValue: 1, duration: 320, easing: POP, useNativeDriver: true}));
  const scale = shown.interpolate({inputRange: [0, 1], outputRange: [0.6, 1]});
  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.mark, {opacity: shown, transform: [{scale}]}]}
      testID={testID}>
      <Icon name="check" size={46} color={colors.white} surface={false} />
    </Animated.View>
  );
}

/** The flame-red circle with a white tick on what is chosen. */
export function PopTick({still, size = 26, style}: {still: boolean; size?: number; style?: StyleProp<ViewStyle>}) {
  return (
    <Pop still={still} style={[styles.tick, {width: size, height: size, borderRadius: size / 2}, style]}>
      <Icon name="check" size={Math.round(size * 0.62)} color={colors.white} surface={false} />
    </Pop>
  );
}

/** A big tile of a two-up or four-up choice; what it shows is its children (a letter, a word, a picture). */
export function PickTile({
  label,
  selected,
  onPress,
  testID,
  children,
}: PropsWithChildren<{label: string; selected: boolean; onPress: () => void; testID?: string}>) {
  const reduceMotion = useReducedMotionPreference();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{checked: selected}}
      accessibilityLabel={label}
      onPress={onPress}
      style={({pressed}) => [styles.tile, selected && styles.tileOn, pressed && !reduceMotion && styles.tilePressed]}
      testID={testID}>
      {selected ? <PopTick still={reduceMotion} style={styles.corner} /> : null}
      {children}
    </Pressable>
  );
}

/** One full-width choice: a picture in a soft square, its name and an optional note, and the round mark on the right. */
export function OptionRow({
  icon,
  title,
  note,
  selected,
  onPress,
  testID,
}: {
  icon: IconName;
  title: string;
  note?: string;
  selected: boolean;
  onPress: () => void;
  testID?: string;
}) {
  const reduceMotion = useReducedMotionPreference();
  const indic = useStrings().language !== 'en';
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{checked: selected}}
      accessibilityLabel={note ? `${title}, ${note}` : title}
      onPress={onPress}
      style={({pressed}) => [styles.option, selected && styles.optionOn, pressed && !reduceMotion && styles.rowPressed]}
      testID={testID}>
      <View style={styles.picture}>
        <Icon name={icon} size={26} color={colors.textPrimary} surface={false} />
      </View>
      <View style={styles.words}>
        <Text style={[styles.title, indic && styles.titleIndic]}>{title}</Text>
        {note ? <Text style={styles.note}>{note}</Text> : null}
      </View>
      {selected ? <PopTick still={reduceMotion} size={28} /> : <View style={styles.radio} />}
    </Pressable>
  );
}

/** A tick box with its sentence, the whole 56 dp row one target. */
export function TickRow({label, checked, onChange, testID}: {label: string; checked: boolean; onChange: (checked: boolean) => void; testID?: string}) {
  const reduceMotion = useReducedMotionPreference();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{checked}}
      accessibilityLabel={label}
      onPress={() => onChange(!checked)}
      style={({pressed}) => [styles.check, checked && styles.checkOn, pressed && !reduceMotion && styles.rowPressed]}
      testID={testID}>
      <View style={[styles.box, checked && styles.boxOn]}>
        {checked ? (
          <Pop still={reduceMotion}>
            <Icon name="check" size={18} color={colors.white} surface={false} />
          </Pop>
        ) : null}
      </View>
      <Text style={styles.checkText}>{label}</Text>
    </Pressable>
  );
}

/** What goes inside a PickTile: one big letter or word, and the name under it. */
export const tileText = themedStyles(c => ({
  big: {fontFamily: font.bold, fontSize: 30, lineHeight: 38, color: c.textPrimary},
  label: {fontFamily: font.semibold, fontSize: typography.body, color: c.textPrimary, textAlign: 'center'},
}));

const styles = themedStyles(c => ({
  mark: {width: 96, height: 96, borderRadius: 48, alignItems: 'center', justifyContent: 'center', backgroundColor: c.flameRed},
  tick: {alignItems: 'center', justifyContent: 'center', backgroundColor: c.flameRed},
  tile: {
    flexBasis: '45%',
    flexGrow: 1,
    minHeight: 104,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    padding: spacing.sm,
    borderRadius: 20,
    borderWidth: borderWidth.strong,
    borderColor: c.borderInteractive,
    backgroundColor: c.surface,
  },
  // Chosen is near-black, never red.
  tileOn: {borderWidth: 3, borderColor: c.textPrimary, padding: spacing.sm - 1},
  tilePressed: {transform: [{scale: 0.96}]},
  corner: {position: 'absolute', top: 6, right: 6},
  option: {
    minHeight: 72,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: spacing.sm,
    paddingHorizontal: 14,
    borderRadius: 18,
    borderWidth: borderWidth.strong,
    borderColor: c.borderInteractive,
    backgroundColor: c.surface,
  },
  optionOn: {borderWidth: 3, borderColor: c.textPrimary, paddingVertical: spacing.sm - 1, paddingHorizontal: 13},
  rowPressed: {transform: [{scale: 0.98}]},
  picture: {
    width: 46,
    height: 46,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: c.border,
    backgroundColor: c.muted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  words: {flex: 1},
  title: {fontFamily: font.bold, fontSize: 17, lineHeight: 22, color: c.textPrimary},
  titleIndic: indicLine(17),
  note: {fontFamily: font.semibold, fontSize: typography.small, color: c.textSecondary},
  radio: {width: 28, height: 28, borderRadius: 14, borderWidth: 2.5, borderColor: c.borderInteractive},
  check: {
    minHeight: touchTarget.comfortable,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: 14,
    paddingVertical: spacing.xs,
    borderRadius: 16,
    borderWidth: borderWidth.strong,
    borderColor: c.borderInteractive,
    backgroundColor: c.surface,
  },
  checkOn: {borderWidth: 3, borderColor: c.textPrimary, paddingHorizontal: 13},
  box: {
    width: 28,
    height: 28,
    borderRadius: 8,
    borderWidth: 2.5,
    borderColor: c.textSecondary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  boxOn: {borderColor: c.flameRed, backgroundColor: c.flameRed},
  checkText: {flex: 1, fontFamily: font.semibold, fontSize: typography.body, color: c.textPrimary},
}));
