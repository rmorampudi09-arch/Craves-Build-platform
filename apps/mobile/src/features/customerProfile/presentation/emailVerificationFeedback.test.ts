import {AppApiError} from '../../../core/http/apiError';
import {emailVerificationErrorMessage} from './emailVerificationFeedback';

describe('email verification messages', () => {
  it('says the email belongs to another account, not that the request changed', () => {
    expect(emailVerificationErrorMessage(new AppApiError('EMAIL_IN_USE', 'x', 409), 'verify')).toContain('already used by another Craves account');
    expect(emailVerificationErrorMessage(new AppApiError('EMAIL_REQUEST_CONFLICT', 'x', 409), 'issue')).toContain('changed');
  });

  it('asks for a new log-in before a verified email is replaced', () => {
    expect(emailVerificationErrorMessage(new AppApiError('RECENT_SIGN_IN_REQUIRED', 'x', 403), 'issue')).toContain('log in again');
  });
});
