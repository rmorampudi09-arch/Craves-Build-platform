import React, {useCallback, useEffect, useRef, useState} from 'react';
import {StyleSheet, Text} from 'react-native';
import {Controller, useForm} from 'react-hook-form';
import {zodResolver} from '@hookform/resolvers/zod';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import type {z} from 'zod';
import * as Location from 'expo-location';
import type {RootStackParamList} from '../../../app/navigation/types';
import {useAppDispatch, useAppSelector} from '../../../app/store/hooks';
import {colors, spacing} from '../../../design/tokens';
import {chefRegistrationSchema} from '../../../utils/validation';
import {profileApi} from '../api/profileApi';
import {AuthCard} from '../components/AuthCard';
import {AuthShell} from '../components/AuthShell';
import {InputField} from '../components/InputField';
import {PrimaryButton} from '../components/PrimaryButton';
import {ScreenHeader} from '../components/ScreenHeader';
import {EmailVerificationPanel} from '../../customerProfile/components/EmailVerificationPanel';
import {customerAddressesApi} from '../../customerAddresses/api/customerAddressesApi';
import {toAppApiError} from '../../../core/http/apiError';
import {
  applyDetectedChefAddress,
  chefApplicationToDraft,
  mapChefApplicationSubmissionFailure,
  normalizeChefApplicationInput,
  validChefApplicationCoordinates,
  type ChefApplicationCoordinates,
} from '../domain/chefApplicationOnboarding';
import {accountResolutionService} from '../state/accountResolutionService';
import {authActions} from '../state/authSlice';
import {completeLogout} from '../state/logoutCoordinator';

type Form = z.infer<typeof chefRegistrationSchema>;
type Props = NativeStackScreenProps<RootStackParamList, 'ChefRegistration'>;

const emptyDraft: Form = {
  email: '',
  firstName: '',
  lastName: '',
  addressLine1: '',
  addressLine2: '',
  landmark: '',
  city: '',
  state: '',
  postalCode: '',
};

export function ChefRegistrationScreen({navigation}: Props) {
  const dispatch = useAppDispatch();
  const accountResolution = useAppSelector(state => state.auth.accountResolution);
  const [serverError, setServerError] = useState<string | null>(null);
  const [rejectionReason, setRejectionReason] = useState<string | null>(null);
  const [loadingExisting, setLoadingExisting] = useState(false);
  const [verifiedEmail, setVerifiedEmail] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [locating, setLocating] = useState(false);
  const [locationMessage, setLocationMessage] = useState<string | null>(null);
  const [coordinates, setCoordinates] = useState<ChefApplicationCoordinates | null>(null);
  const mounted = useRef(true);
  const locationInFlight = useRef(false);
  const {
    control,
    handleSubmit,
    reset,
    setError,
    watch,
    getValues,
    setValue,
    formState: {errors, isSubmitting},
  } = useForm<Form>({
    resolver: zodResolver(chefRegistrationSchema),
    defaultValues: emptyDraft,
  });

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const handleUseCurrentLocation = async () => {
    if (locationInFlight.current || isSubmitting || loadingExisting || signingOut) return;
    locationInFlight.current = true;
    setLocating(true);
    setLocationMessage(null);
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!mounted.current) return;
      if (permission.status !== Location.PermissionStatus.GRANTED) {
        setLocationMessage(permission.canAskAgain
          ? 'Location access was not allowed. You can enter the address manually.'
          : 'Allow location for Craves in phone settings, or enter the address manually.');
        return;
      }
      const position = await Location.getCurrentPositionAsync({accuracy: Location.Accuracy.High});
      if (!mounted.current) return;
      const detectedCoordinates = validChefApplicationCoordinates(position.coords);
      if (!detectedCoordinates) {
        setLocationMessage('Current location could not be determined. Try again or enter the address manually.');
        return;
      }
      const resolved = await customerAddressesApi.reverseGeocode(
        detectedCoordinates.latitude,
        detectedCoordinates.longitude,
      );
      if (!mounted.current) return;
      const detected = applyDetectedChefAddress(getValues(), resolved);
      for (const field of ['addressLine1', 'city', 'state', 'postalCode'] as const) {
        setValue(field, detected[field], {shouldDirty: true, shouldValidate: true});
      }
      setCoordinates(detectedCoordinates);
      setLocationMessage('Location found. Confirm your exact house, flat or building before submitting.');
    } catch (cause) {
      if (!mounted.current) return;
      const code = (cause as {code?: string} | null)?.code;
      setLocationMessage(code === 'LOCATION_PROVIDER_DISABLED'
        ? 'Turn on phone location services and try again, or enter the address manually.'
        : code?.startsWith('LOCATION_')
          ? 'Current location could not be determined. Try again or enter the address manually.'
          : toAppApiError(cause).message);
    } finally {
      locationInFlight.current = false;
      if (mounted.current) setLocating(false);
    }
  };

  const chefEmail = watch('email');
  const emailVerifiedForSubmission = Boolean(
    chefEmail.trim() &&
      verifiedEmail &&
      verifiedEmail.trim().toLowerCase() === chefEmail.trim().toLowerCase(),
  );

  const isRejectedApplication =
    accountResolution?.flow === 'CHEF_ONBOARDING' &&
    accountResolution.onboardingStatus === 'REJECTED';

  const loadRejectedApplication = useCallback(async () => {
    setLoadingExisting(true);
    setServerError(null);

    try {
      const application = await profileApi.getChefApplication();

      if (application.status === 'APPROVED') {
        const resolved = await accountResolutionService.resolve('CHEF');
        dispatch(authActions.accountResolved(resolved));
        navigation.replace('ChefAccountStatus', {status: 'APPROVED'});
        return;
      }

      dispatch(authActions.chefApplicationStatusObserved(application.status));

      if (application.status === 'PENDING') {
        navigation.replace('ChefAccountStatus', {status: 'PENDING'});
        return;
      }

      if (application.status === 'NOT_SUBMITTED') {
        setRejectionReason(null);
        setCoordinates(null);
        reset(emptyDraft);
        return;
      }

      setRejectionReason(application.rejectionReason);
      setCoordinates(validChefApplicationCoordinates(application));
      reset(chefApplicationToDraft(application));
    } catch (cause) {
      const failure = mapChefApplicationSubmissionFailure(cause);
      setServerError(failure.error.message);
    } finally {
      setLoadingExisting(false);
    }
  }, [dispatch, navigation, reset]);

  useEffect(() => {
    if (isRejectedApplication) {
      loadRejectedApplication().catch(() => undefined);
    }
  }, [isRejectedApplication, loadRejectedApplication]);

  const submit = handleSubmit(async values => {
    if (locationInFlight.current || signingOut) return;
    setServerError(null);

    if (
      accountResolution?.flow !== 'CHEF_ONBOARDING' ||
      (accountResolution.onboardingStatus !== 'NOT_SUBMITTED' &&
        accountResolution.onboardingStatus !== 'REJECTED')
    ) {
      setServerError('Your Chef application state changed. Refresh your status before continuing.');
      return;
    }

    try {
      const application = await profileApi.submitChefApplication(
        normalizeChefApplicationInput(values, coordinates),
      );

      if (application.status !== 'PENDING') {
        setServerError(
          'We could not confirm your application as pending. Refresh your Chef status before continuing.',
        );
        return;
      }

      dispatch(authActions.chefApplicationStatusObserved('PENDING'));
      navigation.replace('ChefAccountStatus', {status: 'PENDING'});
    } catch (cause) {
      const failure = mapChefApplicationSubmissionFailure(cause);
      const fieldEntries = Object.entries(failure.fieldErrors) as Array<
        [keyof Form, string]
      >;

      for (const [field, message] of fieldEntries) {
        // The first one is focused, which also scrolls it into view.
        setError(field, {type: 'server', message}, {shouldFocus: field === fieldEntries[0][0]});
      }

      setServerError(
        fieldEntries.length > 0
          ? 'Please check the highlighted fields and try again.'
          : failure.error.message,
      );
    }
  });

  const signOut = async () => {
    if (signingOut || isSubmitting || loadingExisting || locationInFlight.current) return;
    setSigningOut(true);
    try {
      await completeLogout(dispatch);
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <AuthShell>
      <ScreenHeader title="Become a Chef" />
      <AuthCard>
        <Text style={styles.title}>
          {isRejectedApplication ? 'Update your chef application' : 'Set up your chef application'}
        </Text>
        <Text style={styles.description}>
          {accountResolution?.flow === 'CHEF_ONBOARDING' && accountResolution.onboardingStatus === 'NOT_SUBMITTED'
            ? 'No Chef account is linked to this number yet. Create your Chef account below. '
            : ''}
          Your details are reviewed before Chef mode is enabled. Chef email is required.
        </Text>
        {loadingExisting ? (
          <Text style={styles.loadingText}>Loading your latest application…</Text>
        ) : null}
        {rejectionReason ? (
          <Text style={styles.rejectionReason}>Review note: {rejectionReason}</Text>
        ) : null}
        <Controller
          control={control}
          name="firstName"
          render={({field}) => (
            <InputField
              ref={field.ref}
              placeholder="First name"
              autoCapitalize="words"
              autoComplete="name-given"
              value={field.value}
              onBlur={field.onBlur}
              onChangeText={field.onChange}
              error={errors.firstName?.message}
            />
          )}
        />
        <Controller
          control={control}
          name="lastName"
          render={({field}) => (
            <InputField
              ref={field.ref}
              placeholder="Last name"
              autoCapitalize="words"
              autoComplete="name-family"
              value={field.value}
              onBlur={field.onBlur}
              onChangeText={field.onChange}
              error={errors.lastName?.message}
            />
          )}
        />
        <Controller
          control={control}
          name="email"
          render={({field}) => (
            <InputField
              ref={field.ref}
              placeholder="Chef email"
              keyboardType="email-address"
              autoCapitalize="none"
              autoComplete="email"
              leftIcon="mail"
              value={field.value}
              onBlur={field.onBlur}
              onChangeText={field.onChange}
              error={errors.email?.message}
            />
          )}
        />
        <EmailVerificationPanel
          email={chefEmail}
          disabled={isSubmitting || loadingExisting || signingOut || locating}
          onVerified={setVerifiedEmail}
        />
        <PrimaryButton
          variant="outline"
          label="Use my current location"
          leftIcon="location"
          loading={locating}
          disabled={isSubmitting || loadingExisting || signingOut}
          onPress={handleUseCurrentLocation}
        />
        {locationMessage ? (
          <Text accessibilityLiveRegion="polite" style={styles.loadingText}>{locationMessage}</Text>
        ) : null}
        <Controller
          control={control}
          name="addressLine1"
          render={({field}) => (
            <InputField
              ref={field.ref}
              placeholder="Address line 1"
              autoCapitalize="words"
              value={field.value}
              onBlur={field.onBlur}
              onChangeText={field.onChange}
              error={errors.addressLine1?.message}
            />
          )}
        />
        <Controller
          control={control}
          name="addressLine2"
          render={({field}) => (
            <InputField
              ref={field.ref}
              placeholder="Address line 2 (optional)"
              autoCapitalize="words"
              value={field.value}
              onBlur={field.onBlur}
              onChangeText={field.onChange}
              error={errors.addressLine2?.message}
            />
          )}
        />
        <Controller
          control={control}
          name="landmark"
          render={({field}) => (
            <InputField
              ref={field.ref}
              placeholder="Landmark (optional)"
              autoCapitalize="words"
              value={field.value}
              onBlur={field.onBlur}
              onChangeText={field.onChange}
              error={errors.landmark?.message}
            />
          )}
        />
        <Controller
          control={control}
          name="city"
          render={({field}) => (
            <InputField
              ref={field.ref}
              placeholder="City"
              autoCapitalize="words"
              value={field.value}
              onBlur={field.onBlur}
              onChangeText={value => { setCoordinates(null); field.onChange(value); }}
              error={errors.city?.message}
            />
          )}
        />
        <Controller
          control={control}
          name="state"
          render={({field}) => (
            <InputField
              ref={field.ref}
              placeholder="State"
              autoCapitalize="words"
              value={field.value}
              onBlur={field.onBlur}
              onChangeText={value => { setCoordinates(null); field.onChange(value); }}
              error={errors.state?.message}
            />
          )}
        />
        <Controller
          control={control}
          name="postalCode"
          render={({field}) => (
            <InputField
              ref={field.ref}
              placeholder="Postal code (optional)"
              autoCapitalize="characters"
              value={field.value}
              onBlur={field.onBlur}
              onChangeText={value => { setCoordinates(null); field.onChange(value); }}
              error={errors.postalCode?.message}
            />
          )}
        />
        {serverError ? <Text style={styles.error}>{serverError}</Text> : null}
        <PrimaryButton
          label={isRejectedApplication ? 'Resubmit for review' : 'Submit for review'}
          loading={isSubmitting}
          disabled={loadingExisting || signingOut || locating || !emailVerifiedForSubmission}
          onPress={submit}
        />
        <PrimaryButton
          variant="outline"
          label="Sign out"
          disabled={isSubmitting || loadingExisting || locating}
          loading={signingOut}
          onPress={signOut}
        />
      </AuthCard>
    </AuthShell>
  );
}

const styles = StyleSheet.create({
  title: {
    fontSize: 22,
    fontWeight: '700',
    color: colors.espressoBrown,
  },
  description: {
    fontSize: 14,
    lineHeight: 21,
    color: colors.mutedText,
    marginTop: 7,
    marginBottom: spacing.md,
  },
  loadingText: {
    fontSize: 13,
    color: colors.mutedText,
    marginBottom: spacing.sm,
  },
  rejectionReason: {
    fontSize: 13,
    lineHeight: 19,
    color: colors.error,
    marginBottom: spacing.sm,
  },
  error: {
    fontSize: 13,
    color: colors.error,
    marginTop: spacing.sm,
  },
});
