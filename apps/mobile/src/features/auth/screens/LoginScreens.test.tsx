import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { Dimensions, StyleSheet, TextInput } from 'react-native';
import { RoleSelectionScreen } from './RoleSelectionScreen';
import { PhoneSignInScreen } from './PhoneSignInScreen';
import { EmailSignInScreen } from './EmailSignInScreen';
import { OtpVerificationScreen } from './OtpVerificationScreen';
import { AuthRoleCards } from '../components/AuthRoleCards';
import { AuthActionButton } from '../components/AuthActionButton';
import { AuthTextField } from '../components/AuthTextField';
import { AuthOtpInput } from '../components/AuthOtpInput';
import { AppApiError } from '../../../core/http/apiError';
import { authService } from '../state/authService';
import { authTransitionMemory } from '../state/authTransitionMemory';
import type { AuthRole } from '../domain/types';

const mockDispatch = jest.fn();
jest.mock('../../../design/reducedMotion', () => ({useReducedMotionPreference: () => false}));
jest.mock('../../../app/store/hooks', () => ({
  useAppDispatch: () => mockDispatch,
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({ auth: { selectedRole: 'CUSTOMER' } }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 24, left: 0, right: 0 }),
}));
let mockSmsCode: ((code: string) => void) | null = null;
jest.mock('../sms/otpSmsConsent', () => ({
  listenForOtpSms: (onCode: (code: string) => void) => {
    mockSmsCode = onCode;
    return () => {
      mockSmsCode = null;
    };
  },
}));
jest.mock('../state/authService', () => ({
  authService: {
    beginPhone: jest.fn(async () => undefined),
    resendOtp: jest.fn(async () => undefined),
    otpResendAvailableAt: jest.fn(() => Date.now() + 30000),
    cancelPhoneVerification: jest.fn(),
    confirmOtp: jest.fn(async () => ({ identity: { uid: 'verified-user' } })),
    emailLogin: jest.fn(async () => ({ identity: { uid: 'verified-user' } })),
  },
}));

describe('reference login styling preserves auth contracts', () => {
  let tree: renderer.ReactTestRenderer;
  const navigation = {
    navigate: jest.fn(),
    replace: jest.fn(),
    goBack: jest.fn(),
  };
  const props = (role: AuthRole = 'CUSTOMER') => ({
    navigation: navigation as never,
    route: { params: { role } } as never,
  });
  const render = (element: React.ReactElement) => {
    act(() => {
      tree = renderer.create(element);
    });
  };
  const button = (label: string) =>
    tree.root
      .findAllByType(AuthActionButton)
      .find(node => node.props.label === label)!;
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    authTransitionMemory.clear();
  });
  afterEach(() => {
    act(() => tree?.unmount());
    jest.useRealTimers();
  });
  it('matches the reference split and chosen role without adding a login footer', () => {
    render(<RoleSelectionScreen {...props()} />);
    act(() => jest.advanceTimersByTime(700));
    const sheet = StyleSheet.flatten(
      tree.root.findAll(
        node =>
          node.props.testID === 'auth-white-panel' &&
          typeof node.type === 'string',
      )[0].props.style,
    );
    // The welcome sheet shows a third of the screen; the rest of it waits below the edge.
    expect(
      (sheet.height - sheet.transform[0].translateY) /
        Dimensions.get('window').height,
    ).toBeCloseTo(1 / 3);
    expect(JSON.stringify(tree.toJSON())).not.toContain(
      'Already have an account',
    );
    act(() => tree.root.findByType(AuthRoleCards).props.onChange('CHEF'));
    act(() => button('Continue as Chef').props.onPress());
    expect(navigation.navigate).toHaveBeenCalledWith('PhoneSignIn', {
      role: 'CHEF',
    });
  });
  it.each(['CUSTOMER', 'CHEF'] as const)(
    'requests the same India-only phone OTP for %s',
    async role => {
      render(<PhoneSignInScreen {...props(role)} />);
      expect(button('Send OTP').props.disabled).toBe(true);
      // A native maxLength would truncate the pasted +91 number before it is sanitized.
      expect(
        tree.root.findByType(AuthTextField).props.maxLength,
      ).toBeUndefined();
      act(() =>
        tree.root.findByType(AuthTextField).props.onChangeText('+919876541234'),
      );
      await act(async () => {
        await button('Send OTP').props.onPress();
      });
      expect(authService.beginPhone).toHaveBeenCalledWith(
        role,
        '+919876541234',
      );
      expect(authTransitionMemory.getPendingPhone()).toBe('+919876541234');
      expect(navigation.navigate).toHaveBeenCalledWith('OtpVerification', {
        role,
      });
    },
  );
  it('keeps the Chef sign-up link on the verified phone OTP path', () => {
    render(<PhoneSignInScreen {...props('CHEF')} />);
    const link = tree.root.findAllByProps({
      accessibilityLabel: 'New chef sign up',
    })[0];
    act(() => link.props.onPress());
    expect(JSON.stringify(tree.toJSON())).toContain('Create your Chef account');
    expect(authService.beginPhone).not.toHaveBeenCalled();
    expect(navigation.navigate).not.toHaveBeenCalled();
    expect(tree.root.findByType(AuthRoleCards).props.value).toBe('CHEF');
  });
  it('does not navigate or retain a phone when an SMS response arrives after leaving the form', async () => {
    let finish!: () => void;
    (authService.beginPhone as jest.Mock).mockImplementationOnce(
      () =>
        new Promise<void>(resolve => {
          finish = resolve;
        }),
    );
    render(<PhoneSignInScreen {...props()} />);
    act(() =>
      tree.root.findByType(AuthTextField).props.onChangeText('9876541234'),
    );
    let submission!: Promise<void>;
    act(() => {
      submission = button('Send OTP').props.onPress();
    });
    act(() => tree.unmount());
    await act(async () => {
      finish();
      await submission;
    });
    expect(navigation.navigate).not.toHaveBeenCalled();
    expect(authTransitionMemory.getPendingPhone()).toBeNull();
    expect(authService.cancelPhoneVerification).toHaveBeenCalled();
  });
  it('opens the existing email-only route and does not promise phone/password login', () => {
    render(<PhoneSignInScreen {...props('CHEF')} />);
    act(() => button('Use email & password').props.onPress());
    expect(navigation.navigate).toHaveBeenCalledWith('EmailSignIn', {
      role: 'CHEF',
    });
    expect(JSON.stringify(tree.toJSON())).not.toContain('phone & password');
  });
  it('keeps normalized email login, password visibility, and recovery prefill', async () => {
    render(<EmailSignInScreen {...props()} />);
    const fields = () => tree.root.findAllByType(AuthTextField);
    act(() => fields()[0].props.onChangeText(' USER@example.com '));
    act(() => fields()[1].props.onChangeText('password123'));
    expect(fields()[1].props.secureTextEntry).toBe(true);
    act(() => fields()[1].props.onRightIconPress());
    expect(fields()[1].props.secureTextEntry).toBe(false);
    const recovery = tree.root.findAllByProps({ accessibilityRole: 'link' })[0];
    act(() => recovery.props.onPress());
    expect(navigation.navigate).toHaveBeenCalledWith('ForgotPassword', {
      role: 'CUSTOMER',
    });
    await act(async () => {
      await button('Log in as Customer').props.onPress();
    });
    expect(authService.emailLogin).toHaveBeenCalledWith(
      'user@example.com',
      'password123',
      expect.any(Function),
    );
    expect(mockDispatch).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'auth/signedInFresh' }),
    );
  });
  it('shows the account is not available when email sign-in is refused as not active', async () => {
    (authService.emailLogin as jest.Mock).mockRejectedValueOnce(
      new AppApiError('IDENTITY_NOT_ACTIVE', 'Not active', 403),
    );
    render(<EmailSignInScreen {...props()} />);
    const fields = () => tree.root.findAllByType(AuthTextField);
    act(() => fields()[0].props.onChangeText('user@example.com'));
    act(() => fields()[1].props.onChangeText('password123'));
    await act(async () => {
      await button('Log in as Customer').props.onPress();
    });
    expect(navigation.navigate).toHaveBeenCalledWith('AccountUnavailable', {
      signedIn: false,
    });
    expect(mockDispatch).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'auth/signedInFresh' }),
    );
  });
  it('renders six digits through one native autofill input without changing the pending role', async () => {
    authTransitionMemory.setPendingPhone('+919876541234');
    render(<OtpVerificationScreen {...props('CHEF')} />);
    // The role was picked on earlier screens, so the OTP screen only names it.
    expect(tree.root.findAllByType(AuthRoleCards)).toHaveLength(0);
    expect(JSON.stringify(tree.toJSON())).toContain('Chef');
    expect(tree.root.findAllByType(TextInput)).toHaveLength(1);
    const native = tree.root.findByType(TextInput);
    // Select-all on focus made the next digit replace the first one on Android.
    expect(native.props.selectTextOnFocus).toBeUndefined();
    expect(native.props.textContentType).toBe('oneTimeCode');
    expect(native.props.autoComplete).toBe('sms-otp');
    expect(JSON.stringify(tree.toJSON())).toContain('******1234');
    expect(JSON.stringify(tree.toJSON())).toContain('00:30');
    act(() => tree.root.findByType(AuthOtpInput).props.onChangeText('12a3456'));
    expect(tree.root.findByType(AuthOtpInput).props.value).toBe('123456');
    await act(async () => {
      await button('Verify & continue').props.onPress();
    });
    expect(authService.confirmOtp).toHaveBeenCalledWith('123456');
    expect(authTransitionMemory.getPendingPhone()).toBeNull();
    expect(mockDispatch).toHaveBeenCalledWith({
      type: 'auth/signedInFresh',
      payload: { uid: 'verified-user' },
    });
  });
  it.each(['IDENTITY_INACTIVE', 'IDENTITY_NOT_ACTIVE'])(
    'shows the account is not available when OTP sign-in is refused with %s',
    async code => {
      (authService.confirmOtp as jest.Mock).mockRejectedValueOnce(
        new AppApiError(code, 'Not active', 403),
      );
      authTransitionMemory.setPendingPhone('+919876541234');
      render(<OtpVerificationScreen {...props()} />);
      act(() => tree.root.findByType(AuthOtpInput).props.onChangeText('123456'));
      await act(async () => {
        await button('Verify & continue').props.onPress();
      });
      expect(navigation.navigate).toHaveBeenCalledWith('AccountUnavailable', {
        signedIn: false,
      });
      expect(mockDispatch).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: 'auth/signedInFresh' }),
      );
    },
  );
  it('keeps showing other OTP failures on the screen', async () => {
    (authService.confirmOtp as jest.Mock).mockRejectedValueOnce(
      new AppApiError('INVALID_OTP', 'That verification code is not correct.'),
    );
    authTransitionMemory.setPendingPhone('+919876541234');
    render(<OtpVerificationScreen {...props()} />);
    act(() => tree.root.findByType(AuthOtpInput).props.onChangeText('123456'));
    await act(async () => {
      await button('Verify & continue').props.onPress();
    });
    expect(navigation.navigate).not.toHaveBeenCalled();
    expect(tree.root.findByType(AuthOtpInput).props.error).toBe(
      'That verification code is not correct.',
    );
  });
  it('fills and verifies the code from the OTP SMS once the user allows it', async () => {
    authTransitionMemory.setPendingPhone('+919876541234');
    render(<OtpVerificationScreen {...props('CUSTOMER')} />);
    await act(async () => {
      mockSmsCode?.('857678');
    });
    expect(tree.root.findByType(AuthOtpInput).props.value).toBe('857678');
    expect(authService.confirmOtp).toHaveBeenCalledWith('857678');
  });
  it('retains resend cooldown and the pending Chef phone contract', async () => {
    authTransitionMemory.setPendingPhone('+919876541234');
    render(<OtpVerificationScreen {...props('CHEF')} />);
    const resend = () =>
      tree.root.findAllByProps({
        accessibilityHint:
          'Requests a new verification code for this phone number',
      })[0];
    expect(resend().props.disabled).toBe(true);
    act(() => jest.advanceTimersByTime(30_000));
    expect(resend().props.disabled).toBe(false);
    await act(async () => {
      await resend().props.onPress();
    });
    expect(authService.resendOtp).toHaveBeenCalledWith('+919876541234');
    expect(resend().props.disabled).toBe(true);
  });
  it('keeps expired OTP sessions disabled and provides a route back to phone entry', () => {
    render(<OtpVerificationScreen {...props()} />);
    expect(tree.root.findByType(AuthOtpInput).props.disabled).toBe(true);
    expect(button('Verify & continue').props.disabled).toBe(true);
    const back = tree.root.findAllByProps({ accessibilityLabel: 'Go back' })[0];
    act(() => back.props.onPress());
    expect(navigation.goBack).toHaveBeenCalledTimes(1);
  });
});
