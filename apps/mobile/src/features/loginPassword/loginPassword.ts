import {useCallback, useEffect, useRef, useState} from 'react';
import {httpClient} from '../../core/http/httpClient';

/** Whether this person can log in with email and a password, as the server's login record has it. */
export interface LoginPasswordState {
  passwordSet: boolean;
  email: string | null;
  emailVerified: boolean;
  /** This account has no password of its own, but the email has one on the person's other account. */
  sharedPassword: boolean;
}

export const LOGIN_PASSWORD_PATH = '/api/v1/auth/password';
export const PASSWORD_MIN_LENGTH = 8;

export function parseLoginPasswordState(data: unknown): LoginPasswordState {
  const raw = data && typeof data === 'object' ? (data as Record<string, unknown>) : null;
  if (!raw || typeof raw.passwordSet !== 'boolean' || typeof raw.emailVerified !== 'boolean') {
    throw new Error('Invalid login password state.');
  }
  return {
    passwordSet: raw.passwordSet,
    email: typeof raw.email === 'string' && raw.email.trim() ? raw.email.trim() : null,
    emailVerified: raw.emailVerified,
    sharedPassword: raw.sharedPassword === true,
  };
}

export const loginPasswordApi = {
  async get(): Promise<LoginPasswordState> {
    return parseLoginPasswordState(await httpClient.get<unknown>(LOGIN_PASSWORD_PATH));
  },
  /** A first password only: the server refuses when one is set (that change asks for the current password). */
  async set(password: string): Promise<LoginPasswordState> {
    return parseLoginPasswordState(await httpClient.post<unknown>(LOGIN_PASSWORD_PATH, {password}));
  },
};

export function validateNewPassword(password: string, again: string): {password?: string; again?: string} {
  const errors: {password?: string; again?: string} = {};
  if (password.length < PASSWORD_MIN_LENGTH) {
    errors.password = 'Use at least 8 characters.';
  }
  if (again !== password) {
    errors.again = 'Passwords do not match.';
  }
  return errors;
}

/**
 * `state` is null while loading, and stays null when the server has no such step yet or cannot be reached:
 * the screens then stay as they were ("Change password").
 */
export function useLoginPassword() {
  const [state, setState] = useState<LoginPasswordState | null>(null);
  const [loading, setLoading] = useState(true);
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );
  const reload = useCallback(async () => {
    try {
      const next = await loginPasswordApi.get();
      if (mounted.current) setState(next);
    } catch {
      if (mounted.current) setState(null);
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    reload().catch(() => undefined);
  }, [reload]);
  return {state, loading, reload};
}
