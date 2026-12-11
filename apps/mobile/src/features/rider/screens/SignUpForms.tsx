import React, {useState} from 'react';
import {Text, View} from 'react-native';
import {useQueryClient} from '@tanstack/react-query';
import {RiderField} from '../components/RiderField';
import {borderWidth, font, spacing, themedStyles, typography} from '../theme';
import type {PayoutAccountInput, RiderMe, RiderProfile, RiderSignUp, VehicleKind} from '../api/contract';
import {riderApi} from '../api/riderApi';
import {Banner} from '../components/Banner';
import {BottomAction} from '../components/BottomAction';
import {chooseDocumentPhoto} from '../components/DocumentPhoto';
import {ChoiceChip, ChoiceRow, Segmented} from '../components/Choices';
import {StatusBadge} from '../components/StatusBadge';
import {Card} from '../components/ui';
import {knownKind, VEHICLE_KINDS, vehicleModel} from '../domain/application';
import {riderMessage} from '../domain/problem';
import {riderKeys} from '../state/riderQueries';
import {RIDER_LANGUAGES, serverLanguage, useStrings} from '../strings/StringsProvider';

/** The same checks the server makes (FleetRules), so most mistakes never leave the phone. */
const PLATE = /^([A-Z]{2}[0-9]{1,2}[A-Z]{0,3}[0-9]{4}|[0-9]{2}BH[0-9]{4}[A-Z]{1,2})$/;
export const UPI = /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z]{2,32}$/;
export const IFSC = /^[A-Z]{4}0[A-Z0-9]{6}$/;

/** The words of a name in any order or case: "Gopi K" is still "K Gopi" (the server's FleetRules.sameName). */
export const nameWords = (name: string) => name.toLowerCase().split(/[\s.,'-]+/).filter(Boolean).sort().join(' ');
/** "  Ravi   Kumar " is "Ravi Kumar". */
export const cleanName = (name: string) => name.trim().replace(/\s+/g, ' ');

/** What a document photo gave, cleaned for a form field; null when it is not usable. */
export const readName = (fields: Record<string, string>): string | null => {
  const name = cleanName(fields.name ?? '');
  return name.length < 2 ? null : name;
};
export const readPlate = (fields: Record<string, string>): string | null => {
  const plate = (fields.vehicleNumber ?? '').replace(/[\s-]/g, '').toUpperCase();
  return PLATE.test(plate) ? plate : null;
};
export const readBank = (fields: Record<string, string>): {account?: string; ifsc?: string} | null => {
  const account = (fields.accountNumber ?? '').replace(/\D/g, '');
  const ifsc = (fields.ifsc ?? '').replace(/\s/g, '').toUpperCase();
  const found = {...(account.length >= 6 ? {account: account.slice(0, 22)} : {}), ...(IFSC.test(ifsc) ? {ifsc} : {})};
  return found.account || found.ifsc ? found : null;
};

/**
 * "Read it from a photo": the rider photographs a document (RC, passbook, cheque) and the fields that could be read are
 * handed to the form for the rider to check. Nothing is saved by reading.
 */
export function ReadFromPhoto({onRead, testID}: {onRead(fields: Record<string, string>): boolean; testID: string}) {
  const {strings, language} = useStrings();
  const a = strings.account;
  const [state, setState] = useState<{busy: boolean; note: string}>({busy: false, note: ''});
  const read = async () => {
    const uri = await chooseDocumentPhoto({
      title: a.apply.readPhoto,
      take: a.apply.takePhoto,
      gallery: a.apply.fromGallery,
      cancel: strings.common.cancel,
      denied: a.cameraDenied,
      openSettings: a.openSettings,
    });
    if (!uri) {
      return;
    }
    setState({busy: true, note: ''});
    try {
      setState({busy: false, note: onRead(await riderApi.readDocument(uri)) ? a.apply.readCheck : a.apply.readNothing});
    } catch (error) {
      setState({busy: false, note: riderMessage(error, strings, language)});
    }
  };
  return (
    <>
      <BottomAction
        label={state.busy ? a.apply.readingPhoto : a.apply.readPhoto}
        variant="ghost"
        size="compact"
        disabled={state.busy}
        onPress={() => {
          read().catch(() => setState({busy: false, note: a.apply.readNothing}));
        }}
        testID={testID}
      />
      {state.note ? <Text style={styles.secondary}>{state.note}</Text> : null}
    </>
  );
}

/** What the rider rides: the kind, the plate and the make and model as typed. */
export interface VehicleDraft {
  kind: VehicleKind;
  plate: string;
  model: string;
}

/**
 * The sign-up's vehicle fields, checked like the server checks them; null when the plate is wrong. With `keepPlate` (a plate
 * is on file) an empty plate keeps it. An empty make and model is left out, which keeps the one on file.
 */
export function vehicleFields(draft: VehicleDraft, keepPlate: boolean): Pick<RiderSignUp, 'vehicleKind' | 'vehicleRegNumber' | 'vehicleModel'> | null {
  const plate = draft.plate.replace(/[\s-]/g, '').toUpperCase();
  if (!PLATE.test(plate) && !(plate === '' && keepPlate)) {
    return null;
  }
  const model = cleanName(draft.model);
  return {vehicleKind: draft.kind, vehicleRegNumber: plate, ...(model ? {vehicleModel: model} : {})};
}

/** The app's language, chosen in its own script; nothing to choose while only English is offered. */
export function LanguageField() {
  const {strings, language, setLanguage} = useStrings();
  const label = strings.account.join.language;
  if (RIDER_LANGUAGES.length < 2) {
    return null;
  }
  return (
    <>
      <Text style={styles.label}>{label}</Text>
      <ChoiceRow label={label}>
        {RIDER_LANGUAGES.map(code => (
          <ChoiceChip
            key={code}
            label={strings.languages[code]}
            selected={language === code}
            onPress={() => setLanguage(code)}
            testID={`rider-join-language-${code}`}
          />
        ))}
      </ChoiceRow>
    </>
  );
}

/** What will you ride, then the plate and the make and model. */
export function VehicleFields({
  draft,
  onChange,
  keepPlate,
  plateError,
}: {
  draft: VehicleDraft;
  onChange(next: VehicleDraft): void;
  /** The masked plate on file, which an empty plate keeps. */
  keepPlate?: string;
  plateError?: string;
}) {
  const {strings} = useStrings();
  const j = strings.account.join;
  const ap = strings.account.apply;
  return (
    <>
      <Text style={styles.label}>{j.vehicle}</Text>
      <ChoiceRow label={j.vehicle}>
        {VEHICLE_KINDS.map(kind => (
          <ChoiceChip
            key={kind}
            label={j.vehicles[kind]}
            selected={draft.kind === kind}
            onPress={() => onChange({...draft, kind})}
            testID={`rider-join-${kind}`}
          />
        ))}
      </ChoiceRow>
      <ReadFromPhoto
        testID="rider-join-read-rc"
        onRead={fields => {
          const plate = readPlate(fields);
          if (plate) {
            onChange({...draft, plate});
          }
          return Boolean(plate);
        }}
      />
      <RiderField
        label={j.plate}
        placeholder="TS09EA1234"
        value={draft.plate}
        onChangeText={plate => onChange({...draft, plate})}
        autoCapitalize="characters"
        autoCorrect={false}
        maxLength={14}
        error={plateError}
        helperText={keepPlate ? strings.account.details.keepPlate(keepPlate) : undefined}
        testID="rider-join-plate"
      />
      <RiderField
        label={ap.model}
        placeholder="Honda Activa 6G"
        value={draft.model}
        onChangeText={model => onChange({...draft, model})}
        maxLength={40}
        helperText={ap.modelHint}
        testID="rider-join-model"
      />
    </>
  );
}

/** A PENDING rider correcting their details: what is on file now, and whether a payout account waits in the current name. */
interface Correction {
  name: string;
  vehicle?: VehicleKind;
  model?: string;
  plateMasked?: string;
  payoutSent: boolean;
  onClose(saved: boolean): void;
}

/** Corrects the name, language and vehicle until ops activates the rider; an empty plate keeps the one on file. */
function DetailsForm({edit}: {edit: Correction}) {
  const {strings, language} = useStrings();
  const d = strings.account.details;
  const ap = strings.account.apply;
  const queryClient = useQueryClient();
  const [name, setName] = useState(edit.name);
  const [vehicle, setVehicle] = useState<VehicleDraft>({kind: edit.vehicle ?? 'PETROL', plate: '', model: edit.model ?? ''});
  const [nameError, setNameError] = useState<string>();
  const [plateError, setPlateError] = useState<string>();
  const [error, setError] = useState<string | null>(null);
  const renamed = edit.payoutSent && nameWords(name) !== nameWords(edit.name);

  async function save() {
    const fullName = cleanName(name);
    const fields = vehicleFields(vehicle, Boolean(edit.plateMasked));
    setNameError(fullName.length < 2 ? ap.nameMissing : undefined);
    setPlateError(fields ? undefined : ap.plateMissing);
    if (fullName.length < 2 || !fields) {
      return;
    }
    setError(null);
    try {
      const me = await riderApi.signUp({name: fullName, language: serverLanguage(language), ...fields, adult: true});
      queryClient.setQueryData(riderKeys.me, me);
      await queryClient.invalidateQueries({queryKey: riderKeys.profile});
      edit.onClose(true);
    } catch (caught) {
      setError(riderMessage(caught, strings, language));
    }
  }

  return (
    <Card style={styles.form}>
      <Text accessibilityRole="header" style={styles.strong}>
        {d.title}
      </Text>
      <RiderField
        label={ap.name}
        value={name}
        onChangeText={setName}
        autoComplete="name"
        maxLength={120}
        error={nameError}
        helperText={d.nameHint}
        testID="rider-join-name"
      />
      <ReadFromPhoto
        testID="rider-join-read-name"
        onRead={fields => {
          // The name as printed on the licence, Aadhaar or PAN; the rider still checks it.
          const read = readName(fields);
          if (read) {
            setName(read);
          }
          return Boolean(read);
        }}
      />
      {renamed ? <Banner tone="warning" inset text={d.resendPayout} testID="rider-join-resend-payout" /> : null}
      <LanguageField />
      <VehicleFields draft={vehicle} onChange={setVehicle} keepPlate={edit.plateMasked} plateError={plateError} />
      {error ? <Banner tone="warning" inset text={error} testID="rider-join-error" /> : null}
      <BottomAction label={d.save} variant="outline" size="compact" onPress={save} testID="rider-join-submit" />
      <BottomAction label={strings.common.cancel} variant="neutral" size="compact" onPress={() => edit.onClose(false)} testID="rider-join-cancel" />
    </Card>
  );
}

/** What a PENDING rider applied with, which they can correct until ops activates them. */
export function DetailsCard({me, profile}: {me: RiderMe; profile: RiderProfile}) {
  const {strings, language} = useStrings();
  const d = strings.account.details;
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const {vehicle} = profile;
  const model = vehicleModel(vehicle.label);
  const kind = knownKind(vehicle.kind);

  if (editing) {
    return (
      <DetailsForm
        edit={{
          name: me.name,
          vehicle: kind,
          model,
          plateMasked: vehicle.regNumberMasked,
          payoutSent: Boolean(profile.payoutAccountSubmitted),
          onClose: done => {
            setEditing(false);
            setSaved(done);
          },
        }}
      />
    );
  }
  const rows: Array<[string, string]> = [
    [d.name, me.name],
    // The language the app shows; the server keeps English for a Kannada reader (serverLanguage).
    [d.language, strings.languages[language]],
    // The make and model when the rider gave one; else the kind they ride.
    [d.vehicle, model ?? (kind ? strings.account.join.vehicles[kind] : vehicle.label)],
  ];
  if (vehicle.regNumberMasked) {
    rows.push([d.plate, vehicle.regNumberMasked]);
  }
  return (
    <Card style={styles.form}>
      <Text accessibilityRole="header" style={styles.strong}>
        {d.title}
      </Text>
      <View>
        {rows.map(([label, value], index) => (
          <View key={label} style={[styles.row, styles.detail, index > 0 && styles.divider]}>
            <Text style={[styles.secondary, styles.detailLabel]}>{label}</Text>
            <Text style={[styles.strong, styles.value]}>{value}</Text>
          </View>
        ))}
      </View>
      {saved ? <Banner tone="success" inset text={d.saved} testID="rider-details-saved" /> : null}
      <BottomAction
        label={d.change}
        variant="outline"
        size="compact"
        onPress={() => {
          setSaved(false);
          setEditing(true);
        }}
        testID="rider-details-change"
      />
    </Card>
  );
}

/**
 * A UPI ID or bank account typed in, checked like the server checks it, and sent; submit() says whether it went, and calls
 * `onSent` before the profile reloads, so a screen the reload replaces can still say it went.
 */
export function usePayoutForm(kycName: string) {
  const {strings, language} = useStrings();
  const queryClient = useQueryClient();
  const [method, setMethod] = useState<PayoutAccountInput['method']>('UPI');
  const [upiId, setUpiId] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [ifsc, setIfsc] = useState('');
  const [holder, setHolder] = useState(kycName);
  const [error, setError] = useState<string | null>(null);

  async function submit(onSent?: () => void): Promise<boolean> {
    const input: PayoutAccountInput =
      method === 'UPI'
        ? {method, holderName: holder.trim(), upiId: upiId.trim()}
        : {method, holderName: holder.trim(), accountNumber: accountNumber.replace(/\s/g, ''), ifsc: ifsc.trim().toUpperCase()};
    const valid = input.method === 'UPI' ? UPI.test(input.upiId) : /^[0-9]{9,18}$/.test(input.accountNumber) && IFSC.test(input.ifsc);
    if (!valid || input.holderName.length < 2) {
      setError(strings.account.payout.incomplete);
      return false;
    }
    setError(null);
    try {
      await riderApi.submitPayoutAccount(input);
    } catch (caught) {
      setError(riderMessage(caught, strings, language));
      return false;
    }
    onSent?.();
    await queryClient.invalidateQueries({queryKey: riderKeys.profile});
    return true;
  }

  return {method, setMethod, upiId, setUpiId, accountNumber, setAccountNumber, ifsc, setIfsc, holder, setHolder, error, setError, submit};
}

export type PayoutForm = ReturnType<typeof usePayoutForm>;

/** True when the account was typed the same twice; spaces and letter case don't count. */
export function sameAccount(first: string, again: string): boolean {
  const clean = (value: string) => value.replace(/\s/g, '').toLowerCase();
  return clean(first).length > 0 && clean(first) === clean(again);
}

/** The payout account fields; the caller puts the button that sends them where its flow needs it. */
export function PayoutFields({
  form,
  kycName,
  again,
  onAgain,
}: {
  form: PayoutForm;
  kycName: string;
  /** The UPI ID or account number typed a second time: nothing else checks it before money is sent there. */
  again: string;
  onAgain: (value: string) => void;
}) {
  const p = useStrings().strings.account.payout;
  return (
    <>
      <Text style={styles.secondary}>{p.body(kycName)}</Text>
      <Segmented
        value={form.method}
        options={(['UPI', 'BANK'] as const).map(value => ({value, label: p.methods[value]}))}
        onChange={form.setMethod}
        label={p.title}
        testID="rider-payout-method"
      />
      {form.method === 'UPI' ? (
        <>
          <RiderField
            label={p.upiId}
            placeholder="name@okaxis"
            value={form.upiId}
            onChangeText={form.setUpiId}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            maxLength={100}
            helperText={p.upiHint}
            testID="rider-payout-upi"
          />
          <RiderField
            label={p.upiAgain}
            value={again}
            onChangeText={onAgain}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            maxLength={100}
            testID="rider-payout-again"
          />
        </>
      ) : (
        <>
          <ReadFromPhoto
            testID="rider-payout-read-bank"
            onRead={fields => {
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
          <RiderField
            label={p.accountNumber}
            value={form.accountNumber}
            onChangeText={form.setAccountNumber}
            keyboardType="number-pad"
            maxLength={22}
            testID="rider-payout-account-number"
          />
          <RiderField
            label={p.accountAgain}
            value={again}
            onChangeText={onAgain}
            keyboardType="number-pad"
            maxLength={22}
            testID="rider-payout-again"
          />
          <RiderField
            label={p.ifsc}
            placeholder="SBIN0001234"
            value={form.ifsc}
            onChangeText={form.setIfsc}
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={11}
            testID="rider-payout-ifsc"
          />
        </>
      )}
      <RiderField
        label={p.holder}
        value={form.holder}
        onChangeText={form.setHolder}
        maxLength={120}
        helperText={p.holderHint}
        testID="rider-payout-holder"
      />
      {form.error ? <Banner tone="warning" inset text={form.error} testID="rider-payout-error" /> : null}
    </>
  );
}

/**
 * The rider's own UPI ID or bank account, in their KYC name. It waits for ops to check it against the bank proof before
 * anything is paid. Remount it (key) when the name changes, so the holder name follows.
 */
export function PayoutAccountCard({profile, kycName, onSent}: {profile: RiderProfile; kycName: string; onSent?: () => void}) {
  const {strings} = useStrings();
  const a = strings.account;
  const p = a.payout;
  const form = usePayoutForm(kycName);
  const hasAccount = Boolean(profile.payoutAccountSubmitted || profile.payoutAccountMasked);
  const [changing, setChanging] = useState(false);
  const [again, setAgain] = useState('');
  // No account yet (or the one sent was set aside): the form is the only thing to show.
  const editing = changing || !hasAccount;

  return (
    <Card style={styles.form}>
      <Text accessibilityRole="header" style={styles.strong}>
        {p.title}
      </Text>
      {profile.payoutAccountReturned && !hasAccount ? (
        <Banner tone="warning" inset text={a.apply.payoutAgain} testID="rider-payout-returned" />
      ) : null}
      {profile.payoutAccountMasked ? (
        <View style={styles.row}>
          <Text style={[styles.body, styles.flex]}>{p.current(profile.payoutAccountMasked)}</Text>
          <StatusBadge status="VERIFIED" label={a.docStatus.VERIFIED} />
        </View>
      ) : null}
      {profile.payoutAccountSubmitted ? (
        <>
          <View style={styles.row}>
            <Text style={[styles.body, styles.flex]}>{p.sent(profile.payoutAccountSubmitted)}</Text>
            <StatusBadge status="PENDING" label={a.docStatus.PENDING} />
          </View>
          <Text style={styles.secondary}>{p.sentBody}</Text>
        </>
      ) : null}
      {editing ? (
        <>
          <PayoutFields form={form} kycName={kycName} again={again} onAgain={setAgain} />
          <BottomAction
            label={p.submit}
            variant="outline"
            size="compact"
            onPress={async () => {
              if (!sameAccount(form.method === 'UPI' ? form.upiId : form.accountNumber, again)) {
                form.setError(p.againWrong);
                return;
              }
              if (await form.submit(onSent)) {
                setChanging(false);
                setAgain('');
              }
            }}
            testID="rider-payout-submit"
          />
          {hasAccount ? (
            <BottomAction
              label={strings.common.cancel}
              variant="neutral"
              size="compact"
              onPress={() => {
                setChanging(false);
                form.setError(null);
              }}
              testID="rider-payout-cancel"
            />
          ) : null}
        </>
      ) : (
        <BottomAction label={p.change} variant="ghost" size="compact" onPress={() => setChanging(true)} testID="rider-payout-change" />
      )}
    </Card>
  );
}

const styles = themedStyles(c => ({
  form: {gap: spacing.sm},
  row: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  detail: {paddingVertical: spacing.xs},
  divider: {borderTopWidth: borderWidth.standard, borderTopColor: c.border},
  flex: {flex: 1},
  // The label keeps its own width (at most half the row) and the value wraps in the rest. With the label on flex: 1 it got
  // only what the value left: a long name or vehicle squeezed it to a sliver, one letter a line.
  detailLabel: {maxWidth: '50%'},
  value: {flex: 1, textAlign: 'right'},
  // Names a group of choices as InputField names a field (shared/components/InputField.tsx), so the form reads as one.
  label: {fontSize: typography.small, fontFamily: font.semibold, color: c.textPrimary},
  body: {fontFamily: font.regular, fontSize: typography.body, color: c.textPrimary},
  secondary: {fontFamily: font.regular, fontSize: typography.body, color: c.textSecondary},
  strong: {fontSize: typography.body, fontFamily: font.bold, color: c.textPrimary},
}));
