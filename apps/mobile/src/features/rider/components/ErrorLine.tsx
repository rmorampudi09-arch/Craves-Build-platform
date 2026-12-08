import React, {useEffect, useRef} from 'react';
import {AccessibilityInfo, Animated, Text, View, Vibration} from 'react-native';
import {Icon} from '../../../shared/components';
import {colors, font, iconSize, spacing, themedStyles, typography} from '../theme';
import {useReducedMotionPreference} from '../../../design/reducedMotion';

/**
 * A problem under the thing it is about (prototype v15): a warning sign and one line in red, never colour alone.
 * TalkBack reads it out when it appears: Android skips a live region that is new on screen. Give it `key={attempt}`
 * so the same words are read again on the next try.
 */
export function ErrorLine({text, testID}: {text: string; testID?: string}) {
  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(text);
  }, [text]);
  return (
    <View style={styles.row} testID={testID}>
      <Icon name="alert-outline" size={iconSize.sm} color={colors.redText} surface={false} />
      <Text style={styles.text}>{text}</Text>
    </View>
  );
}

// The prototype's error buzz: short, gap, short.
const ERROR_BUZZ = [0, 24, 40, 24];

/**
 * Shakes what it is put on and buzzes twice each time `attempt` grows past 0 (one more wrong try). With reduce
 * motion on, only the buzz.
 */
export function useShake(attempt: number) {
  const x = useRef(new Animated.Value(0)).current;
  const reduceMotion = useReducedMotionPreference();
  useEffect(() => {
    if (attempt <= 0) {
      return;
    }
    Vibration.vibrate(ERROR_BUZZ);
    if (reduceMotion) {
      return;
    }
    x.setValue(0);
    Animated.sequence([-7, 6, -4, 3, 0].map(toValue => Animated.timing(x, {toValue, duration: 64, useNativeDriver: true}))).start();
    // reduceMotion is read, not watched: the setting arriving late must not shake an old error again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt, x]);
  return {transform: [{translateX: x}]};
}

const styles = themedStyles(c => ({
  row: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  text: {flexShrink: 1, fontFamily: font.bold, fontSize: typography.body, color: c.redText},
}));
