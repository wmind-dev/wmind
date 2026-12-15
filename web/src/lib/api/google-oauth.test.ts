import { describe, expect, it } from 'vitest';
import { googleAuthorizationURL, googleCallbackState } from './google-oauth';

describe('Google authorization navigation', () => {
  it('accepts the exact provider path and not redirect lookalikes', () => {
    expect(googleAuthorizationURL('https://accounts.google.com/o/oauth2/v2/auth?state=synthetic')).toContain('state=synthetic');
    for (const input of ['http://accounts.google.com/o/oauth2/v2/auth', 'https://accounts.google.com.evil.invalid/o/oauth2/v2/auth',
      'https://accounts.google.com@evil.invalid/o/oauth2/v2/auth', 'https://accounts.google.com/gsi/client',
      'https://accounts.google.com/o/oauth2/v2/auth#token', '/login', undefined]) expect(() => googleAuthorizationURL(input)).toThrow();
  });
  it('accounts for MFA/failure only, never returns raw URL credentials or ambiguous states', () => {
    expect(googleCallbackState('?google=mfa&accessToken=ignored')).toBe('mfa');
    expect(googleCallbackState('?google=failed')).toBe('failed');
    expect(googleCallbackState('?google=mfa&google=failed')).toBeUndefined();
    expect(googleCallbackState('?google=complete&token=ignored')).toBeUndefined();
  });
});
