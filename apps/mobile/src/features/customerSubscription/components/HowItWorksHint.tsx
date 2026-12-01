import React from 'react';
import {Animated, Pressable, StyleSheet, Text, View} from 'react-native';
import {colors, fontWeight, radius, textDefaults} from '../../../design/tokens';

export const HOW_HINT_VISIBLE_MS = 3000;
const FADE_MS = 300;

/** A small capsule beside the info icon: shows when the page opens, fades after 3 seconds, then leaves the tree. */
export function HowItWorksHint({onPress}: {onPress: () => void}) {
  const [shown, setShown] = React.useState(true);
  const opacity = React.useRef(new Animated.Value(1)).current;

  React.useEffect(() => {
    const timer = setTimeout(() => {
      Animated.timing(opacity, {toValue: 0, duration: FADE_MS, useNativeDriver: true}).start(({finished}) => {
        if (finished) {
          setShown(false);
        }
      });
    }, HOW_HINT_VISIBLE_MS);
    return () => {
      clearTimeout(timer);
      opacity.stopAnimation();
    };
  }, [opacity]);

  if (!shown) {
    return null;
  }
  return (
    <Animated.View style={[styles.row, {opacity}]} testID="how-it-works-hint">
      <Pressable
        accessibilityLabel="How it works"
        accessibilityRole="button"
        hitSlop={8}
        onPress={onPress}
        style={styles.capsule}>
        <Text allowFontScaling={textDefaults.allowFontScaling} numberOfLines={1} style={styles.text}>
          How it works
        </Text>
      </Pressable>
      <View style={styles.pointer} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  row: {flexDirection: 'row', alignItems: 'center'},
  capsule: {
    minHeight: 30,
    justifyContent: 'center',
    paddingHorizontal: 11,
    borderRadius: radius.pill,
    backgroundColor: colors.textPrimary,
  },
  // 13, as on the approved design: at 15 the capsule touched the end of the page title.
  text: {color: colors.white, fontSize: 13, fontWeight: fontWeight.semibold},
  // A triangle pointing at the info icon.
  pointer: {
    width: 0,
    height: 0,
    marginLeft: -1,
    borderTopWidth: 6,
    borderBottomWidth: 6,
    borderLeftWidth: 7,
    borderTopColor: 'transparent',
    borderBottomColor: 'transparent',
    borderLeftColor: colors.textPrimary,
  },
});
