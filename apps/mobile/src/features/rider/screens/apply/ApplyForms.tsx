import React, {useEffect, useRef, useState, type PropsWithChildren, type ReactNode} from 'react';
import {Animated, Easing, Modal, Text, View} from 'react-native';
import {useQueryClient} from '@tanstack/react-query';
import {Icon} from '../../../../shared/components';
import {colors, font, indicLine, spacing, themedStyles, typography} from '../../theme';
import type {RiderMe, RiderProfile, VehicleKind} from '../../api/contract';
import {riderApi} from '../../api/riderApi';
import {Banner} from '../../components/Banner';
import {BottomAction} from '../../components/BottomAction';
import {ErrorLine, useShake} from '../../components/ErrorLine';
import {OptionRow, PickTile, TickRow, tileText} from '../../components/Picks';
import {SignInField, SignInFrame, SignInTitle, signInStyles} from '../../components/SignInFrame';
import {knownKind} from '../../domain/application';
import {riderMessage} from '../../domain/problem';
import {riderKeys} from '../../state/riderQueries';
import {serverLanguage, useStrings} from '../../strings/StringsProvider';
import {cleanName, IFSC, nameWords, readBank, readName, ReadFromPhoto, readPlate, UPI, usePayoutForm, vehicleFields} from '../SignUpForms';

/** The name and the age box, held until the vehicle step sends the whole sign-up. */
export interface AboutDraft {
  name: string;
  adult: boolean;
}

/** The vehicle as chosen so far: no kind until the rider picks one (a rider who applied has theirs on file). */
export interface VehicleChoice {
  kind?: VehicleKind;
  plate: string;
}

interface StepFrame {
  supportPhone: string;
  /** The step bar between Back and Help. */
  bar?: ReactNode;
  onBack: () => void;
}

/** "Your full name / As on your PAN card", the field, and the 18+ box (a rider who applied ticked it then). */
export function NameStep({
  me,
  draft,
  payoutSent,
  onNext,
  ...frame
}: StepFrame & {me: RiderMe; draft: AboutDraft; payoutSent: boolean; onNext: (draft: AboutDraft) => void}) {
  const {strings} = useStrings();
  const t = strings.account.apply.three;
  const [name, setName] = useState(draft.name);
  const [adult, setAdult] = useState(draft.adult);
  const [nameError, setNameError] = useState<string>();
  const [adultError, setAdultError] = useState<string>();
  // Each Next with a problem shakes what is wrong again.
  const [attempt, setAttempt] = useState(0);
  const shake = useShake(adultError ? attempt : 0);
  // A new name means the payout account, sent in the old one, goes again.
  const renamed = payoutSent && nameWords(name) !== nameWords(me.name);

  function next() {
    const fullName = cleanName(name);
    const nameBad = fullName.length < 2;
    setNameError(nameBad ? t.nameMissing : undefined);
    setAdultError(adult ? undefined : t.adultMissing);
    if (nameBad || !adult) {
      setAttempt(n => n + 1);
      return;
    }
    onNext({name: fullName, adult});
  }

  return (
    <SignInFrame {...frame} footer={<BottomAction label={t.next} onPress={next} testID="rider-apply-next" />} testID="rider-apply-name">
      <SignInTitle>{t.nameTitle}</SignInTitle>
      <Text style={signInStyles.sub}>{strings.account.apply.aboutBody}</Text>
      <SignInField
        label={t.nameTitle}
        value={name}
        onChangeText={value => {
          setName(value);
          setNameError(undefined);
        }}
        autoComplete="name"
        autoCapitalize="words"
        maxLength={120}
        error={nameError}
        attempt={attempt}
        testID="rider-join-name"
      />
      <ReadFromPhoto
        testID="rider-join-read-name"
        onRead={fields => {
          // The name as printed on the licence, Aadhaar or PAN; the rider still checks it.
          const read = readName(fields);
          if (read) {
            setName(read);
            setNameError(undefined);
          }
          return Boolean(read);
        }}
      />
      {renamed ? <Banner tone="warning" text={strings.account.details.resendPayout} testID="rider-join-resend-payout" /> : null}
      {me.status === 'PENDING' ? null : (
        <Animated.View style={shake}>
          <TickRow
            label={strings.account.join.adult}
            checked={adult}
            onChange={checked => {
              setAdult(checked);
              setAdultError(undefined);
            }}
            testID="rider-join-adult"
          />
        </Animated.View>
      )}
      {adultError ? <ErrorLine key={attempt} text={adultError} testID="rider-apply-adult-error" /> : null}
    </SignInFrame>
  );
}

/**
 * "Your vehicle": petrol or electric as two full-width rows, then the number plate. Next sends the sign-up (the name and the
 * vehicle together, as the server takes them); a rider who applied leaves the plate empty to keep the one on file.
 */
export function VehicleStep({
  me,
  profile,
  about,
  choice,
  onChoice,
  onDone,
  ...frame
}: StepFrame & {
  me: RiderMe;
  profile?: RiderProfile;
  about: AboutDraft;
  choice: VehicleChoice;
  onChoice: (choice: VehicleChoice) => void;
  /** Signed up; called before the account reloads, so the next screen is set first. */
  onDone: (kind: VehicleKind) => void;
}) {
  const {strings, language} = useStrings();
  const t = strings.account.apply.three;
  const queryClient = useQueryClient();
  const keepPlate = me.status === 'PENDING' ? profile?.vehicle.regNumberMasked : undefined;
  const kind = choice.kind ?? knownKind(profile?.vehicle.kind);
  const [kindError, setKindError] = useState(false);
  const [plateError, setPlateError] = useState<string>();
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const shake = useShake(kindError ? attempt : 0);

  async function next() {
    // The plate is checked as the server checks it, whichever kind is (or isn't yet) chosen. An empty make and model
    // is left out, which keeps the one on file.
    const fields = vehicleFields({kind: kind ?? 'PETROL', plate: choice.plate, model: ''}, Boolean(keepPlate));
    setKindError(!kind);
    setPlateError(fields ? undefined : choice.plate.trim() ? t.plateWrong : t.plateMissing);
    if (!kind || !fields) {
      setAttempt(n => n + 1);
      return;
    }
    setError(undefined);
    try {
      const signedUp = await riderApi.signUp({name: about.name, language: serverLanguage(language), ...fields, adult: about.adult});
      onDone(kind);
      queryClient.setQueryData(riderKeys.me, signedUp);
      await queryClient.invalidateQueries({queryKey: riderKeys.profile});
    } catch (caught) {
      setError(riderMessage(caught, strings, language));
      setAttempt(n => n + 1);
    }
  }

  const pick = (picked: VehicleKind) => {
    onChoice({...choice, kind: picked});
    setKindError(false);
  };
  return (
    <SignInFrame {...frame} footer={<BottomAction label={t.next} onPress={next} testID="rider-apply-next" />} testID="rider-apply-vehicle">
      <SignInTitle>{t.stages.vehicle}</SignInTitle>
      <Animated.View accessibilityRole="radiogroup" accessibilityLabel={t.stages.vehicle} style={[styles.options, shake]}>
        <OptionRow
          icon="gas-station-outline"
          title={strings.account.join.vehicles.PETROL}
          selected={kind === 'PETROL'}
          onPress={() => pick('PETROL')}
          testID="rider-join-PETROL"
        />
        <OptionRow
          icon="power-plug-outline"
          title={strings.account.join.vehicles.ELECTRIC}
          note={t.noPuc}
          selected={kind === 'ELECTRIC'}
          onPress={() => pick('ELECTRIC')}
          testID="rider-join-ELECTRIC"
        />
      </Animated.View>
      {kindError ? <ErrorLine key={attempt} text={t.chooseOne} testID="rider-apply-kind-error" /> : null}
      <ReadFromPhoto
        testID="rider-join-read-rc"
        onRead={fields => {
          const plate = readPlate(fields);
          if (plate) {
            onChoice({...choice, plate});
            setPlateError(undefined);
          }
          return Boolean(plate);
        }}
      />
      <Field label={strings.account.details.plate}>
        <SignInField
          label={strings.account.details.plate}
          placeholder={t.platePlaceholder}
          value={choice.plate}
          onChangeText={plate => {
            onChoice({...choice, plate});
            setPlateError(undefined);
          }}
          autoCapitalize="characters"
          autoCorrect={false}
          maxLength={14}
          error={plateError}
          attempt={attempt}
          testID="rider-join-plate"
        />
        {keepPlate ? <Text style={styles.hint}>{strings.account.details.keepPlate(keepPlate)}</Text> : null}
      </Field>
      {error ? <ErrorLine key={`sent-${attempt}`} text={error} testID="rider-apply-error" /> : null}
    </SignInFrame>
  );
}

type PayoutField = 'method' | 'upi' | 'account' | 'again' | 'ifsc';

/**
 * "Where we pay you": UPI or a bank account as two tiles, then only that one's fields, checked as the server checks them.
 * Before it goes, the rider sees the account with their name and says it is theirs. `fix`: ops asked for it again.
 */
export function PayoutStep({
  me,
  fix,
  still,
  onSent,
  ...frame
}: StepFrame & {me: RiderMe; fix: boolean; still: boolean; onSent: () => void}) {
  const {strings, language} = useStrings();
  const p = strings.account.payout;
  const t = strings.account.apply.three;
  const form = usePayoutForm(me.name);
  const [chosen, setChosen] = useState(false);
  const [again, setAgain] = useState('');
  const [errors, setErrors] = useState<Partial<Record<PayoutField, string>>>({});
  const [attempt, setAttempt] = useState(0);
  const [asking, setAsking] = useState(false);
  // While the account is on its way the sheet stays put, so it can't be sent twice.
  const [sending, setSending] = useState(false);
  const shake = useShake(errors.method ? attempt : 0);
  const account = form.accountNumber.replace(/\s/g, '');

  function check() {
    const found: Partial<Record<PayoutField, string>> = {};
    if (!chosen) {
      found.method = t.chooseOne;
    } else if (form.method === 'UPI') {
      const upi = form.upiId.trim();
      found.upi = !upi ? t.upiMissing : UPI.test(upi) ? undefined : t.upiWrong;
    } else {
      const typedAgain = again.replace(/\s/g, '');
      found.account = !account ? t.accountMissing : /^[0-9]{9,18}$/.test(account) ? undefined : t.accountWrong;
      found.again = found.account ? undefined : !typedAgain ? t.againMissing : typedAgain === account ? undefined : t.againWrong;
      const ifsc = form.ifsc.trim().toUpperCase();
      found.ifsc = !ifsc ? t.ifscMissing : IFSC.test(ifsc) ? undefined : t.ifscWrong;
    }
    const problems = Object.fromEntries(Object.entries(found).filter(([, words]) => words)) as typeof found;
    setErrors(problems);
    if (Object.keys(problems).length) {
      setAttempt(n => n + 1);
      return;
    }
    form.setError(null);
    setAsking(true);
  }

  async function send() {
    // submit() checks again, sends, and calls onSent before the account reloads; a problem comes back as form.error.
    setSending(true);
    try {
      await form.submit(onSent);
    } finally {
      setSending(false);
      setAsking(false);
    }
  }
  const closeSheet = () => {
    if (!sending) {
      setAsking(false);
    }
  };

  const choose = (method: 'UPI' | 'BANK') => {
    form.setMethod(method);
    setChosen(true);
    setErrors({});
  };
  /** A field's setter that also clears its problem, and the problem to show. */
  const typed = (key: PayoutField, set: (value: string) => void) => ({
    onChangeText: (value: string) => {
      set(value);
      setErrors(current => ({...current, [key]: undefined}));
    },
    error: errors[key],
    attempt,
  });
  return (
    <SignInFrame
      {...frame}
      footer={<BottomAction label={fix ? p.submit : t.next} onPress={check} testID="rider-apply-next" />}
      testID="rider-apply-payout">
      <SignInTitle>{t.payTitle}</SignInTitle>
      <Text style={signInStyles.sub}>{t.paySub}</Text>
      {fix ? <ErrorLine text={t.payoutFixWhy} testID="rider-payout-returned" /> : null}
      <Animated.View accessibilityRole="radiogroup" accessibilityLabel={t.payTitle} style={[styles.tiles, shake]}>
        <PickTile label={`UPI, ${t.upiApps}`} selected={chosen && form.method === 'UPI'} onPress={() => choose('UPI')} testID="rider-payout-method-UPI">
          <Text style={tileText.big}>UPI</Text>
          <Text style={tileText.label}>{t.upiApps}</Text>
        </PickTile>
        <PickTile label={p.methods.BANK} selected={chosen && form.method === 'BANK'} onPress={() => choose('BANK')} testID="rider-payout-method-BANK">
          <Icon name="bank-outline" size={36} color={colors.textPrimary} surface={false} />
          <Text style={tileText.label}>{p.methods.BANK}</Text>
        </PickTile>
      </Animated.View>
      {errors.method ? <ErrorLine key={attempt} text={errors.method} testID="rider-payout-method-error" /> : null}
      {chosen && form.method === 'UPI' ? (
        <Rise still={still} key="UPI">
          <Field label={p.upiId}>
            <SignInField
              label={p.upiId}
              placeholder={t.upiExample}
              value={form.upiId}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              maxLength={100}
              {...typed('upi', form.setUpiId)}
              testID="rider-payout-upi"
            />
          </Field>
        </Rise>
      ) : null}
      {chosen && form.method === 'BANK' ? (
        <Rise still={still} key="BANK">
          <ReadFromPhoto
            testID="rider-payout-read-bank"
            onRead={fields => {
              // The account number is still typed a second time below.
              const bank = readBank(fields);
              if (bank?.account) {
                form.setAccountNumber(bank.account);
              }
              if (bank?.ifsc) {
                form.setIfsc(bank.ifsc);
              }
              return Boolean(bank);
            }}
          />
          <Field label={p.accountNumber}>
            <SignInField
              label={p.accountNumber}
              value={form.accountNumber}
              keyboardType="number-pad"
              maxLength={22}
              {...typed('account', form.setAccountNumber)}
              testID="rider-payout-account-number"
            />
          </Field>
          <Field label={t.accountAgain}>
            <SignInField
              label={t.accountAgain}
              value={again}
              keyboardType="number-pad"
              maxLength={22}
              {...typed('again', setAgain)}
              testID="rider-payout-account-again"
            />
          </Field>
          <Field label={t.ifsc}>
            <SignInField
              label={t.ifsc}
              placeholder={t.ifscExample}
              value={form.ifsc}
              autoCapitalize="characters"
              autoCorrect={false}
              maxLength={11}
              {...typed('ifsc', form.setIfsc)}
              testID="rider-payout-ifsc"
            />
          </Field>
        </Rise>
      ) : null}
      {form.error ? <ErrorLine text={form.error} testID="rider-payout-error" /> : null}
      <Modal transparent visible={asking} animationType={still ? 'none' : 'slide'} onRequestClose={closeSheet} testID="rider-payout-confirm">
        <View style={styles.sheetBack}>
          <View style={styles.sheet}>
            <View style={styles.grip} />
            <Text accessibilityRole="header" style={[styles.sheetTitle, language !== 'en' && styles.sheetTitleIndic]}>
              {t.whoTitle}
            </Text>
            <View style={styles.who}>
              <Text style={styles.whoAccount}>{form.method === 'UPI' ? form.upiId.trim() : t.accountEnding(account.slice(-4))}</Text>
              <Text style={styles.whoName}>{form.holder.trim().toUpperCase()}</Text>
            </View>
            <BottomAction label={t.itsMine} onPress={send} testID="rider-payout-yes" />
            <BottomAction label={t.changeIt} variant="outline" disabled={sending} onPress={closeSheet} testID="rider-payout-no" />
          </View>
        </View>
      </Modal>
    </SignInFrame>
  );
}

/** A field's own label over it, as drawn. */
function Field({label, children}: PropsWithChildren<{label: string}>) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      {children}
    </View>
  );
}

/** The chosen option's fields fade up into place. */
function Rise({still, children}: PropsWithChildren<{still: boolean}>) {
  const shown = useRef(new Animated.Value(still ? 1 : 0)).current;
  useEffect(() => {
    if (!still) {
      Animated.timing(shown, {toValue: 1, duration: 220, easing: Easing.out(Easing.cubic), useNativeDriver: true}).start();
    }
  }, [still, shown]);
  const lift = shown.interpolate({inputRange: [0, 1], outputRange: [8, 0]});
  return <Animated.View style={[styles.rise, {opacity: shown, transform: [{translateY: lift}]}]}>{children}</Animated.View>;
}

const styles = themedStyles(c => ({
  options: {gap: 10},
  tiles: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm},
  rise: {gap: spacing.md},
  field: {gap: spacing.xs},
  label: {fontFamily: font.bold, fontSize: typography.body, color: c.textPrimary},
  hint: {fontFamily: font.semibold, fontSize: typography.small, color: c.textSecondary},
  sheetBack: {flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(38, 26, 21, 0.5)'},
  sheet: {backgroundColor: c.surface, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: spacing.md, paddingBottom: spacing.lg, gap: spacing.sm},
  grip: {width: 44, height: 5, borderRadius: 3, backgroundColor: c.border, alignSelf: 'center'},
  sheetTitle: {fontFamily: font.bold, fontSize: 22, lineHeight: 28, color: c.textPrimary},
  sheetTitleIndic: indicLine(22),
  who: {gap: 2, padding: spacing.md, borderRadius: 16, backgroundColor: c.muted},
  whoAccount: {fontFamily: font.semibold, fontSize: typography.body, color: c.textSecondary},
  whoName: {fontFamily: font.bold, fontSize: typography.heading, letterSpacing: 0.4, color: c.textPrimary},
}));
