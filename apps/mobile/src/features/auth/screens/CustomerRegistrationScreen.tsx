import React, {useState} from 'react';
import {StyleSheet, Text} from 'react-native';
import {Controller, useForm} from 'react-hook-form';
import {zodResolver} from '@hookform/resolvers/zod';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import type {z} from 'zod';
import type {RootStackParamList} from '../../../app/navigation/types';
import {useAppDispatch, useAppSelector} from '../../../app/store/hooks';
import {colors, spacing} from '../../../design/tokens';
import {customerRegistrationSchema} from '../../../utils/validation';
import {EmailVerificationPanel} from '../../customerProfile/components/EmailVerificationPanel';
import {profileApi} from '../api/profileApi';
import {AuthCard} from '../components/AuthCard';
import {AuthShell} from '../components/AuthShell';
import {InputField} from '../components/InputField';
import {PrimaryButton} from '../components/PrimaryButton';
import {ScreenHeader} from '../components/ScreenHeader';
import {
  mapCustomerProfileSubmissionFailure,
  normalizeCustomerProfileInput,
} from '../domain/customerProfileCompletion';
import {authActions} from '../state/authSlice';
import {completeLogout} from '../state/logoutCoordinator';

type Form = z.infer<typeof customerRegistrationSchema>;
type Props = NativeStackScreenProps<RootStackParamList, 'CustomerRegistration'>;

export function CustomerRegistrationScreen({navigation}: Props) {
  const dispatch = useAppDispatch();
  const accountResolution = useAppSelector(state => state.auth.accountResolution);
  const [serverError, setServerError] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  // The server keeps an email only once the person has proved it is theirs (a code sent to it).
  const [verifiedEmail, setVerifiedEmail] = useState<string | null>(null);
  const {
    control,
    handleSubmit,
    setError,
    watch,
    formState: {errors, isSubmitting},
  } = useForm<Form>({
    resolver: zodResolver(customerRegistrationSchema),
    defaultValues: {firstName: '', lastName: '', email: ''},
  });

  const email = watch('email').trim();
  const emailVerified = Boolean(verifiedEmail && verifiedEmail.trim().toLowerCase() === email.toLowerCase());

  const submit = handleSubmit(async values => {
    setServerError(null);

    // Email is optional, but one that is typed must be verified first: the server refuses it otherwise.
    if (email && !emailVerified) {
      setError('email', {type: 'manual', message: 'Verify this email below, or clear it and add it later in Profile.'}, {shouldFocus: true});
      return;
    }

    if (
      accountResolution?.flow !== 'CUSTOMER' ||
      accountResolution.onboardingStatus !== 'PROFILE_REQUIRED'
    ) {
      setServerError('Your account state changed. Please sign in again or retry account setup.');
      return;
    }

    try {
      await profileApi.saveCustomerProfile(normalizeCustomerProfileInput(values));
      dispatch(authActions.customerProfileCompleted());
      navigation.replace('CustomerAccountStatus');
    } catch (cause) {
      const failure = mapCustomerProfileSubmissionFailure(cause);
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
    if (signingOut || isSubmitting) return;
    setSigningOut(true);
    try {
      await completeLogout(dispatch);
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <AuthShell>
      <ScreenHeader title="Create your profile" />
      <AuthCard>
        <Text style={styles.title}>Welcome to Craves</Text>
        <Text style={styles.description}>
          Tell us a little about you before you start ordering homemade food.
        </Text>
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
              placeholder="Email address (optional)"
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
        {email.includes('@') ? (
          <EmailVerificationPanel disabled={isSubmitting || signingOut} email={email} onVerified={setVerifiedEmail} />
        ) : null}
        {serverError ? <Text style={styles.error}>{serverError}</Text> : null}
        <PrimaryButton label="Create profile" loading={isSubmitting} disabled={signingOut} onPress={submit} />
        <PrimaryButton
          variant="outline"
          label="Sign out"
          disabled={isSubmitting}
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
  error: {
    fontSize: 13,
    color: colors.error,
    marginTop: spacing.sm,
  },
});
