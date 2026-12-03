import React, {PropsWithChildren, ReactNode, useState} from 'react';
import {Animated, ScrollView, StyleProp, Text, TextInput, TextInputProps, TextStyle, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {Icon, type IconName} from '../../../shared/components';
import {borderWidth, colors, font, indicLine, spacing, themedStyles, typography} from '../theme';
import {useStrings} from '../strings/StringsProvider';
import {ErrorLine, useShake} from './ErrorLine';
import {TopBar} from './TopBar';
import {useKeyboardShown} from './ui';

/**
 * The sign-in screens as the prototype draws them (v15 "Start"): a round Back on top, one question, and the action
 * pinned above the keyboard. Help shows only with the support number, which comes with /me after sign-in: the privacy
 * notice passes it.
 */
export function SignInFrame({
  onBack,
  supportPhone,
  bar,
  footer,
  keyboardHidesFooter = false,
  testID,
  children,
}: PropsWithChildren<{
  onBack?: () => void;
  supportPhone?: string;
  /** Between Back and Help, like the step bar while applying. */
  bar?: ReactNode;
  footer?: ReactNode;
  /** For a screen with forms under its first view: the footer makes room while typing. */
  keyboardHidesFooter?: boolean;
  testID: string;
}>) {
  const keyboardShown = useKeyboardShown(keyboardHidesFooter);
  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.screen} testID={testID}>
      <TopBar onBack={onBack} supportPhone={supportPhone}>
        {bar}
      </TopBar>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {children}
      </ScrollView>
      {footer && !keyboardShown ? <View style={styles.footer}>{footer}</View> : null}
    </SafeAreaView>
  );
}

/** The screen's one question at 26 sp bold. Telugu, Hindi and Kannada get taller lines for their vowel signs. */
export function SignInTitle({children, style}: PropsWithChildren<{style?: StyleProp<TextStyle>}>) {
  const {language} = useStrings();
  return (
    <Text accessibilityRole="header" style={[signInStyles.title, language !== 'en' && signInStyles.titleIndic, style]}>
      {children}
    </Text>
  );
}

/**
 * The 56 dp field: "+91 |" then the digits at 19 sp. A dark line and a soft ring while focused; on a problem a red
 * line, a red ring and a warning line under it. Each new `attempt` with an error shakes it and buzzes twice.
 */
export function SignInField({
  label,
  prefix,
  error,
  attempt = 0,
  ...input
}: TextInputProps & {label: string; prefix?: string; error?: string; attempt?: number}) {
  const [focused, setFocused] = useState(false);
  const shake = useShake(error ? attempt : 0);
  return (
    <View style={styles.field}>
      <Animated.View style={[styles.halo, focused && styles.haloFocused, error ? styles.haloBad : null, shake]}>
        <View style={[styles.box, focused && styles.boxFocused, error ? styles.boxBad : null]}>
          {prefix ? <Text style={styles.prefix}>{prefix}</Text> : null}
          <TextInput
            accessibilityLabel={label}
            {...input}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            placeholderTextColor={colors.placeholder}
            // The hint in 16 sp regular until the first digit, so it fits beside +91 at 130% text size.
            style={[styles.input, !input.value && styles.inputEmpty]}
          />
        </View>
      </Animated.View>
      {error ? <ErrorLine key={attempt} text={error} testID="rider-field-error" /> : null}
    </View>
  );
}

/**
 * A few things to know, one row each with its picture: a bold name with why under it, or one short line. Read at a
 * glance instead of a paragraph; TalkBack reads each row as one.
 */
export function Points({items, testID}: {items: {icon: IconName; title?: string; text: string}[]; testID?: string}) {
  return (
    <View style={styles.points} testID={testID}>
      {items.map(item => (
        <View key={item.icon} accessible style={styles.point}>
          <View style={styles.pointIcon}>
            <Icon name={item.icon} size={22} color={colors.textPrimary} surface={false} />
          </View>
          <View style={styles.pointWords}>
            {item.title ? <Text style={styles.pointTitle}>{item.title}</Text> : null}
            <Text style={item.title ? styles.pointText : styles.pointLine}>{item.text}</Text>
          </View>
        </View>
      ))}
    </View>
  );
}

export const signInStyles = themedStyles(c => ({
  title: {fontFamily: font.bold, fontSize: typography.hero, lineHeight: 30, color: c.textPrimary},
  titleIndic: indicLine(typography.hero),
  sub: {fontFamily: font.semibold, fontSize: typography.body, color: c.textSecondary, marginTop: -spacing.xs},
}));

const styles = themedStyles(c => ({
  screen: {flex: 1, backgroundColor: c.surface},
  content: {flexGrow: 1, gap: spacing.md, paddingHorizontal: spacing.lg, paddingTop: spacing.xs, paddingBottom: spacing.md},
  field: {gap: spacing.xs},
  // A 3 dp ring outside the field, as the prototype's focus and error glow; it takes no room.
  halo: {margin: -3, borderWidth: 3, borderRadius: 19, borderColor: 'transparent'},
  haloFocused: {borderColor: c.border},
  haloBad: {borderColor: c.errorSoft},
  box: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: 16,
    borderWidth: borderWidth.strong,
    borderColor: c.textSecondary,
    backgroundColor: c.surface,
  },
  boxFocused: {borderColor: c.textPrimary},
  // The same red as the warning line under it.
  boxBad: {borderColor: c.redText},
  prefix: {
    fontFamily: font.bold,
    fontSize: typography.button,
    color: c.textPrimary,
    paddingRight: spacing.sm,
    borderRightWidth: 1.5,
    borderRightColor: c.borderInteractive,
  },
  input: {
    flex: 1,
    paddingVertical: spacing.xs,
    fontFamily: font.semibold,
    fontSize: typography.button,
    letterSpacing: 0.4,
    color: c.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  inputEmpty: {fontFamily: font.regular, fontSize: typography.body, letterSpacing: 0},
  points: {gap: 14},
  point: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  // Not a button: a soft square with no edge, unlike the option rows.
  pointIcon: {width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: c.muted},
  pointWords: {flex: 1, gap: 2},
  pointTitle: {fontFamily: font.bold, fontSize: 15, color: c.textPrimary},
  pointText: {fontFamily: font.semibold, fontSize: typography.small, color: c.textSecondary},
  pointLine: {fontFamily: font.semibold, fontSize: 15, color: c.textPrimary},
  footer: {paddingHorizontal: spacing.md, paddingTop: 10, paddingBottom: spacing.md, gap: 10, backgroundColor: c.surface},
}));
