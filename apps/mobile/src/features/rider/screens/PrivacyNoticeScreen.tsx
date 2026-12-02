import React, {useState} from 'react';
import {Linking, Text, View} from 'react-native';
import {useQueryClient} from '@tanstack/react-query';
import {Icon} from '../../../shared/components';
import {AppApiError} from '../../../core/http/apiError';
import {borderWidth, colors, font, themedStyles, typography} from '../theme';
import {riderApi} from '../api/riderApi';
import {BottomAction} from '../components/BottomAction';
import {ErrorLine} from '../components/ErrorLine';
import {SignInFrame, SignInTitle} from '../components/SignInFrame';
import {Label} from '../components/ui';
import {riderMessage} from '../domain/problem';
import {useRiderShell} from '../navigation';
import {riderKeys, useRiderMe} from '../state/riderQueries';
import {serverLanguage, useStrings} from '../strings/StringsProvider';

/**
 * The privacy notice in force (WORKPLAN P2-09), as the prototype draws it (v15 "Privacy"): one shield, one line, and the
 * lawyer's full text one tap away on the web, in the language on screen. The rider accepts that version. The gate
 * shows this before anything else and never mid-shift (domain/gate.ts). Back signs out, to the number screen: the
 * rider who used the wrong number, or won't agree yet, is never stuck here.
 */
export function PrivacyNoticeScreen() {
  const {strings, language} = useStrings();
  const p = strings.privacy;
  const queryClient = useQueryClient();
  const shell = useRiderShell();
  const me = useRiderMe().data;
  const [error, setError] = useState<string>();
  // Each failed try reads the line out again, even with the same words.
  const [attempt, setAttempt] = useState(0);
  const notice = me?.privacyNotice;
  if (!notice) {
    return null;
  }
  const {version} = notice;
  // The lawyer's text exists in the server's languages; a Kannada reader opens and accepts the English one, and is told.
  const shownIn = serverLanguage(language);
  const url = notice.url.replace('{language}', shownIn);

  async function accept() {
    setError(undefined);
    try {
      await riderApi.acceptPrivacyNotice(version, shownIn);
    } catch (failure) {
      setError(failure instanceof AppApiError && failure.code === 'NOTICE_CHANGED' ? p.changed : riderMessage(failure, strings, language));
      setAttempt(n => n + 1);
    }
    await queryClient.invalidateQueries({queryKey: riderKeys.me});
  }

  return (
    <SignInFrame
      testID="rider-privacy"
      onBack={() => shell.signOut()}
      supportPhone={me?.supportPhone}
      footer={
        <>
          {error ? <ErrorLine key={attempt} text={error} testID="rider-privacy-error" /> : null}
          <BottomAction label={p.read} variant="outline" onPress={() => Linking.openURL(url).catch(() => undefined)} testID="rider-privacy-read" />
          <BottomAction label={p.accept} onPress={accept} testID="rider-privacy-accept" />
        </>
      }>
      <View style={styles.shield}>
        <Icon name="shield-check-outline" size={30} color={colors.textPrimary} surface={false} />
      </View>
      <SignInTitle>{p.title}</SignInTitle>
      {/* What the rider agrees to, in plain words, before the lawyer's full text: kept whole on purpose. */}
      <Text style={[styles.body, language !== 'en' && styles.bodyIndic]}>{p.intro}</Text>
      <Text style={[styles.body, language !== 'en' && styles.bodyIndic]}>{p.selfies}</Text>
      {shownIn !== language ? <Text style={[styles.line, styles.lineIndic]}>{p.englishOnly}</Text> : null}
      <Label>{p.version(version)}</Label>
    </SignInFrame>
  );
}

const styles = themedStyles(c => ({
  shield: {
    width: 64,
    height: 64,
    borderRadius: 32,
    borderWidth: borderWidth.strong,
    borderColor: c.borderInteractive,
    backgroundColor: c.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: {fontFamily: font.regular, fontSize: typography.body, lineHeight: 23, color: c.textPrimary},
  line: {fontFamily: font.semibold, fontSize: typography.body, lineHeight: 22, color: c.textSecondary},
  // Telugu, Hindi and Kannada stack vowel signs above and below the letters.
  bodyIndic: {lineHeight: 27},
  lineIndic: {lineHeight: 26},
}));
