import React, {useState} from 'react';
import {Text} from 'react-native';
import {BottomAction} from '../../../features/rider/components/BottomAction';
import {SignInField, SignInFrame, SignInTitle, signInStyles} from '../../../features/rider/components/SignInFrame';
import {Label} from '../../../features/rider/components/ui';
import {signInMessage} from '../../../features/rider/domain/problem';
import type {RiderScreenProps} from '../../../features/rider/navigation';
import {isDemo} from '../../../features/rider/riderConfig';
import {useStrings} from '../../../features/rider/strings/StringsProvider';
import {useRiderSession} from '../useRiderSession';
import {mobileDigits} from './signInInput';

/** "98480 22145": five and five, easy to check against the SIM's number. */
const grouped = (digits: string) => (digits.length > 5 ? `${digits.slice(0, 5)} ${digits.slice(5)}` : digits);

/** One question and one +91 field (prototype v15 "Mobile number"); Send code sits right above the keyboard. */
export function RiderPhoneScreen({navigation}: RiderScreenProps<'Phone'>) {
  const {strings, language} = useStrings();
  const s = strings.signIn;
  const session = useRiderSession();
  const [digits, setDigits] = useState('');
  const [error, setError] = useState<string>();
  // Each failed try shakes the field again, even with the same words.
  const [attempt, setAttempt] = useState(0);
  // The number stays as sent while the code goes out.
  const [sending, setSending] = useState(false);

  function fail(message: string) {
    setError(message);
    setAttempt(n => n + 1);
  }

  async function sendCode() {
    if (!/^[6-9]\d{9}$/.test(digits)) {
      fail(s.invalidPhone);
      return;
    }
    setError(undefined);
    setSending(true);
    try {
      const phone = `+91${digits}`;
      const {autoRead} = await session.beginPhone(phone);
      navigation.navigate('Otp', {phone, autoRead});
    } catch (failure) {
      fail(signInMessage(failure, strings, language));
    } finally {
      setSending(false);
    }
  }

  return (
    <SignInFrame
      testID="rider-sign-in-phone"
      // Back to the language tiles, when the stack started there.
      onBack={navigation.canGoBack?.() ? () => navigation.goBack() : undefined}
      footer={<BottomAction label={s.sendCode} busyLabel={s.sending} onPress={sendCode} testID="rider-send-code" />}>
      <SignInTitle>{s.phoneLabel}</SignInTitle>
      <Text style={signInStyles.sub}>{s.phoneHint}</Text>
      <SignInField
        label={s.phoneLabel}
        prefix="+91"
        placeholder={s.phonePlaceholder}
        value={grouped(digits)}
        // No maxLength: Android would cut a pasted "+91 98480 12345" before the app sees it.
        onChangeText={value => {
          setDigits(mobileDigits(value));
          setError(undefined);
        }}
        editable={!sending}
        keyboardType="phone-pad"
        autoComplete="tel-national"
        autoFocus
        returnKeyType="next"
        onSubmitEditing={sendCode}
        error={error}
        attempt={attempt}
        testID="rider-phone-input"
      />
      <Label>{s.agree}</Label>
      {isDemo ? <Label>{s.demoHint}</Label> : null}
    </SignInFrame>
  );
}
