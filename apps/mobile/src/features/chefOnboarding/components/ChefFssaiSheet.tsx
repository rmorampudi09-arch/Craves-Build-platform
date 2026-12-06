import React, {useCallback, useRef, useState} from 'react';
import {Text} from 'react-native';
import {uuid} from 'expo-modules-core';
import {toAppApiError} from '../../../core/http/apiError';
import {Button} from '../../../shared/components/Button';
import {ChefSheet} from '../../chefShell/components/ui';
import {
  EMPTY_ONBOARDING,
  chefOnboardingApi,
  type CallbackRequest,
  type OnboardingState,
} from '../api/chefOnboardingApi';
import {
  FSSAI_GUIDE_DESCRIPTION,
  FSSAI_GUIDE_TITLE,
  fssaiNeededToGoLive,
  fssaiVerified,
} from '../domain/chefOnboardingFlow';
import {ChefFssaiDetails, type FssaiFlow} from './ChefOnboardingSections';
import {Note, onboardingStyles as ui} from './OnboardingUi';

const DESCRIPTION =
  'Your dishes can go live to customers once Craves has verified your FSSAI number. The government requires it for every food business.';
const CHECKING =
  'We are verifying your FSSAI number. You can make your dishes live once it is verified. If the number is wrong, correct it here.';
const VERIFIED = 'Craves has verified your FSSAI number. You can make your dishes live now.';

function errorText(failure: unknown, fallback: string): string {
  const error = toAppApiError(failure);
  // 409 carries the server's own reason (number already approved, application changed).
  return (error.status === 409 && (error.backendMessage || error.message)) || fallback;
}

/**
 * The website's FSSAI popup (chef-fssai-popup.tsx) for the app: asked when an approved chef first puts a dish
 * live. The chef saves the number here; the dish can go live only after Craves has verified it, so nothing is
 * published from here.
 */
export function ChefFssaiSheet({initial, onClose}: {initial: OnboardingState; onClose: () => void}) {
  const [state, setState] = useState(initial);
  const [number, setNumber] = useState(initial.details?.fssaiNumber ?? '');
  const [language, setLanguage] = useState(initial.details?.language || 'en');
  const [guide, setGuide] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [fieldError, setFieldError] = useState('');
  const [callback, setCallback] = useState<CallbackRequest | null>(initial.callbackRequest);
  /** One key per sheet, so a retried callback request is the same request. */
  const helpKey = useRef<string>(uuid.v4());

  async function work(action: () => Promise<void>, fallback: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (failure) {
      setError(errorText(failure, fallback));
    } finally {
      setBusy(false);
    }
  }
  function save() {
    if (!/^[0-9]{14}$/.test(number)) {
      setGuide(false);
      setFieldError('Enter your 14-digit FSSAI registration number.');
      return;
    }
    // The application is already submitted, so the service changes only the FSSAI number.
    work(
      async () =>
        setState(
          await chefOnboardingApi.save(state.version, {...(state.details ?? EMPTY_ONBOARDING), fssaiNumber: number}, true),
        ),
      'We couldn’t save your FSSAI number. Try again.',
    ).catch(() => undefined);
  }
  const requestCallback = () =>
    work(async () => {
      const caseNumber = await chefOnboardingApi.requestHelp(
        helpKey.current,
        [
          'Category: FSSAI application callback',
          'Request: Please call me on my verified mobile number to help me apply for FSSAI registration.',
          `Application: ${state.application.id ?? 'Not created yet'} (${state.application.status})`,
          'Stage: Approved chef, adding FSSAI before going live',
          `Verified mobile: ${state.phoneNumber || 'On file'}`,
          `Preferred language: ${language}`,
          'Sent from: Craves app',
        ].join('\n'),
      );
      setCallback({caseNumber, status: 'OPEN', requestedAt: new Date().toISOString()});
    }, 'We couldn’t send your request. Try again.');

  const flow: FssaiFlow = {
    fssaiGuide: guide,
    setFssaiGuide: next => {
      setGuide(next);
      setError('');
      setFieldError('');
    },
    details: {...(state.details ?? EMPTY_ONBOARDING), fssaiNumber: number, language},
    field: (name, value) => {
      if (name === 'language') setLanguage(value);
      else {
        setNumber(value);
        setFieldError('');
      }
    },
    fieldErrors: fieldError ? [{field: 'fssaiNumber', message: fieldError}] : [],
    state,
    busy,
    callback,
    // An open or contacted request blocks a duplicate; a resolved one lets the chef ask again.
    callbackCase: callback && callback.status !== 'RESOLVED' ? callback.caseNumber : '',
    requestCallback,
  };
  const saved = state.details?.fssaiNumber ?? '';
  // Saved and unchanged: nothing to save, the chef waits for Craves (or is already verified).
  const waiting = /^[0-9]{14}$/.test(saved) && saved === number;
  const close = () => {
    if (!busy) onClose();
  };

  return (
    <ChefSheet
      footer={
        guide ? null : (
          <Button
            disabled={busy}
            label={waiting ? 'Done' : busy ? 'Saving…' : 'Save number'}
            loading={busy}
            onPress={waiting ? close : save}
          />
        )
      }
      onClose={close}
      title={guide ? FSSAI_GUIDE_TITLE : 'Add your FSSAI number'}
      visible>
      <Text style={ui.muted}>{guide ? FSSAI_GUIDE_DESCRIPTION : DESCRIPTION}</Text>
      {waiting && !guide ? <Note>{fssaiVerified(state) ? VERIFIED : CHECKING}</Note> : null}
      <ChefFssaiDetails flow={flow} />
      {error ? <Note tone="error">{error}</Note> : null}
    </ChefSheet>
  );
}

/**
 * For a screen where a chef makes a dish live. When the server refuses because the chef cannot sell yet,
 * `ask()` opens the FSSAI sheet if that is the reason and answers true; otherwise the screen shows its own message.
 */
export function useFssaiAsk() {
  const [state, setState] = useState<OnboardingState | null>(null);
  const ask = useCallback(async (): Promise<boolean> => {
    try {
      const next = await chefOnboardingApi.load();
      if (!fssaiNeededToGoLive(next)) return false;
      setState(next);
      return true;
    } catch {
      // No application on this server, or it cannot be read: the screen's own message stands.
      return false;
    }
  }, []);
  const sheet = state ? <ChefFssaiSheet initial={state} onClose={() => setState(null)} /> : null;
  return {ask, sheet};
}
