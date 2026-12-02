import React, {useEffect, useRef, useState} from 'react';
import {Text, View} from 'react-native';
import {spacing, themedStyles} from '../../../features/rider/theme';
import {useReducedMotionPreference} from '../../../design/reducedMotion';
import {PickTile, tileText} from '../../../features/rider/components/Picks';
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
        {RIDER_LANGUAGES.map(code => (
          <PickTile
            key={code}
            label={strings.languages[code]}
            selected={code === picked}
            onPress={() => choose(code)}
            testID={`rider-language-${code}`}>
            <Text style={tileText.big}>{GLYPH[code]}</Text>
            <Text style={tileText.label}>{strings.languages[code]}</Text>
          </PickTile>
        ))}
      </View>
    </SignInFrame>
  );
}

const styles = themedStyles(c => ({
  brand: {color: c.redText},
  tiles: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm},
}));
