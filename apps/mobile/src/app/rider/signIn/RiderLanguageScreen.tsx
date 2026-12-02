import React, {useEffect, useRef, useState} from 'react';
import {Animated, Easing, Pressable, Text, View} from 'react-native';
import {Icon} from '../../../shared/components';
import {borderWidth, colors, font, iconSize, spacing, themedStyles, typography} from '../../../features/rider/theme';
import {useReducedMotionPreference} from '../../../design/reducedMotion';
import {SignInFrame, SignInTitle} from '../../../features/rider/components/SignInFrame';
import type {RiderScreenProps} from '../../../features/rider/navigation';
import {RIDER_LANGUAGES, useStrings, type AppLanguage} from '../../../features/rider/strings/StringsProvider';

/** One letter of each script, so a rider finds their language without reading English. */
const GLYPH: Record<AppLanguage, string> = {en: 'A', te: 'అ', hi: 'अ', kn: 'ಅ'};
// What TalkBack says for the tiles, in every language on them: no one has picked one yet.
const GROUP_LABEL = 'Language, భాష, भाषा, ಭಾಷೆ';

/**
 * The first screen (prototype v15 "Language"): four big tiles, each in its own script, none ticked until the rider
 * taps one. A tap picks the language, its tick pops in, and the mobile number screen follows.
 */
export function RiderLanguageScreen({navigation}: RiderScreenProps<'Language'>) {
  const {strings, setLanguage} = useStrings();
  const reduceMotion = useReducedMotionPreference();
  const [picked, setPicked] = useState<AppLanguage>();
  const leaving = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(leaving.current), []);

  function choose(code: AppLanguage) {
    setPicked(code);
    setLanguage(code);
    clearTimeout(leaving.current);
    // A beat for the tick to show, as drawn; none with reduce motion.
    leaving.current = setTimeout(() => navigation.navigate('Phone'), reduceMotion ? 0 : 320);
  }

  return (
    <SignInFrame testID="rider-language">
      <SignInTitle style={styles.brand}>{strings.signIn.brand}</SignInTitle>
      <View accessibilityRole="radiogroup" accessibilityLabel={GROUP_LABEL} style={styles.tiles}>
        {RIDER_LANGUAGES.map(code => {
          const on = code === picked;
          return (
            <Pressable
              key={code}
              accessibilityRole="radio"
              accessibilityState={{checked: on}}
              accessibilityLabel={strings.languages[code]}
              onPress={() => choose(code)}
              style={({pressed}) => [styles.tile, on && styles.tileOn, pressed && !reduceMotion && styles.pressed]}
              testID={`rider-language-${code}`}>
              {on ? <Tick still={reduceMotion} /> : null}
              <Text style={styles.glyph}>{GLYPH[code]}</Text>
              <Text style={styles.name}>{strings.languages[code]}</Text>
            </Pressable>
          );
        })}
      </View>
    </SignInFrame>
  );
}

/** The red tick in the chosen tile's corner: it pops in from 40% as it fades in, or just appears with reduce motion. */
function Tick({still}: {still: boolean}) {
  const shown = useRef(new Animated.Value(still ? 1 : 0)).current;
  useEffect(() => {
    if (!still) {
      Animated.timing(shown, {toValue: 1, duration: 220, easing: Easing.bezier(0.3, 1.25, 0.5, 1), useNativeDriver: true}).start();
    }
  }, [still, shown]);
  const scale = shown.interpolate({inputRange: [0, 1], outputRange: [0.4, 1]});
  return (
    <Animated.View style={[styles.tick, {opacity: shown, transform: [{scale}]}]}>
      <Icon name="check" size={iconSize.xs} color={colors.white} surface={false} />
    </Animated.View>
  );
}

const styles = themedStyles(c => ({
  brand: {color: c.redText},
  tiles: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm},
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
  // Selected is near-black, never red (red means a problem or the next step).
  tileOn: {borderWidth: 3, borderColor: c.textPrimary, padding: spacing.sm - 1},
  pressed: {transform: [{scale: 0.96}]},
  glyph: {fontFamily: font.bold, fontSize: 30, lineHeight: 38, color: c.textPrimary},
  name: {fontFamily: font.semibold, fontSize: typography.body, color: c.textPrimary},
  tick: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: c.flameRed,
    alignItems: 'center',
    justifyContent: 'center',
  },
}));
