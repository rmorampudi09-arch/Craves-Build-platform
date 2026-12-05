import React, {type ReactNode} from 'react';
import {Keyboard, Text, TextInput, View} from 'react-native';
import {borderWidth, font, spacing, themedStyles, typography} from '../theme';
import {useStrings} from '../strings/StringsProvider';
import {Banner} from './Banner';

const LENGTH = 4;

/**
 * The customer's 4-digit delivery OTP (DESIGN.md otp-box): four boxes over ONE hidden TextInput, so a tap on them opens the
 * phone's own number keyboard, paste works and TalkBack hears one field that reads the digits one by one. The keyboard
 * goes down once all four digits are in. The customer reads the code out at the door; it never comes by SMS, so the
 * phone offers no autofill for it.
 * - attemptsLeft, after a wrong code (422 OTP_INVALID): "Wrong code. N tries left."
 * - lockedMessage, after the last wrong code (423 OTP_LOCKED): the server's message, and the boxes stop taking input.
 * - below: what sits under the boxes (the trip's "Customer not answering?").
 */
export function CodeBoxes({
  value,
  onChangeText,
  attemptsLeft,
  lockedMessage,
  below,
  testID,
}: {
  value: string;
  onChangeText: (digits: string) => void;
  attemptsLeft?: number;
  lockedMessage?: string;
  below?: ReactNode;
  testID?: string;
}) {
  const t = useStrings().strings.trip;
  const locked = lockedMessage !== undefined;
  const message = locked ? lockedMessage : attemptsLeft !== undefined ? t.wrongCode(attemptsLeft) : undefined;
  const next = Math.min(value.length, LENGTH - 1);

  return (
    <View style={styles.wrap}>
      <View>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.boxes}>
          {Array.from({length: LENGTH}, (_, i) => (
            <View
              key={i}
              style={[styles.box, !locked && i === next && styles.current, locked && styles.locked]}
              testID={`${testID}-box-${i}`}>
              <Text style={[styles.digit, locked && styles.lockedDigit]}>{value[i] ?? ''}</Text>
            </View>
          ))}
        </View>
        <TextInput
          value={value}
          onChangeText={text => {
            const digits = text.replace(/\D/g, '').slice(0, LENGTH);
            onChangeText(digits);
            // All four in: the keyboard goes down, so what sits under it (Delivered) shows on every phone, also on Android 15
            // and later, where the app is drawn edge to edge and the keyboard no longer shrinks the screen.
            if (digits.length === LENGTH) {
              Keyboard.dismiss();
            }
          }}
          keyboardType="number-pad"
          autoComplete="off"
          importantForAutofill="no"
          maxLength={LENGTH}
          // The caret stays after the last digit: a tap on an earlier box put it there, and Backspace then erased the
          // wrong digit, or none.
          selection={{start: value.length, end: value.length}}
          editable={!locked}
          caretHidden
          accessibilityLabel={t.otpA11y(value.split('').join(' '))}
          accessibilityState={{disabled: locked}}
          style={styles.input}
          testID={testID}
        />
      </View>
      <View accessibilityLiveRegion="polite">
        {message ? <Banner tone="warning" text={message} inset testID={`${testID}-error`} /> : null}
      </View>
      {below}
    </View>
  );
}

const styles = themedStyles(c => ({
  wrap: {gap: spacing.sm},
  // Four boxes 10 apart, as wide as the card allows, 76 dp tall.
  boxes: {flexDirection: 'row', justifyContent: 'center', gap: 10},
  box: {
    flex: 1,
    minHeight: 76,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 18,
    borderWidth: borderWidth.strong,
    borderColor: c.borderStrong,
    backgroundColor: c.surface,
  },
  current: {borderColor: c.textPrimary},
  locked: {borderColor: c.border, backgroundColor: c.muted},
  digit: {fontSize: typography.title + 8, fontFamily: font.display, color: c.textPrimary, fontVariant: ['tabular-nums']},
  lockedDigit: {color: c.textSecondary},
  // The real input sits over the boxes, invisible, so a tap opens the keyboard and a long-press (paste) lands on it.
  input: {position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, opacity: 0},
}));
