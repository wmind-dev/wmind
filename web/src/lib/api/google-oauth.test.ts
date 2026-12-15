import { describe, expect, it } from 'vitest';
import { googleAuthorizationURL, googleCallbackState, oauthAuthorizationURL, oauthCallbackState } from './google-oauth';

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

describe('Linux DO Connect navigation', () => {
  it('uses the exact Connect endpoint and cannot reuse a Google authorization result', () => {
    expect(oauthAuthorizationURL('linuxdo', 'https://connect.linux.do/oauth2/authorize?state=synthetic'))
      .toBe('https://connect.linux.do/oauth2/authorize?state=synthetic');
    for (const input of ['https://accounts.google.com/o/oauth2/v2/auth',
      'https://connect.linux.do.invalid/oauth2/authorize', 'https://connect.linux.do/oauth2/token',
      'https://connect.linux.do:8443/oauth2/authorize', 'https://name@connect.linux.do/oauth2/authorize',
      'http://connect.linux.do/oauth2/authorize', 'https://connect.linux.do/oauth2/authorize#fake'])
      expect(() => oauthAuthorizationURL('linuxdo', input)).toThrow();
  });
  it('does not dispatch MFA for mixed or duplicate callbacks', () => {
    expect(oauthCallbackState('?linuxdo=mfa&accessToken=ignored')).toEqual({ provider: 'linuxdo', status: 'mfa' });
    expect(oauthCallbackState('?google=failed')).toEqual({ provider: 'google', status: 'failed' });
    expect(oauthCallbackState('?linuxdo=mfa&google=mfa')).toBeUndefined();
    expect(oauthCallbackState('?linuxdo=mfa&linuxdo=failed')).toBeUndefined();
  });
});

describe('OAuth admin settings', () => {
  it('shows the complete address on this site, but only enables the exact trusted HTTPS callback', async () => {
    const { providerCallback } = await import('./google-oauth');
    for (const provider of ['google', 'linuxdo'] as const) {
      const path = '/api/v1/auth/oauth/' + provider + '/callback';
      const origin = 'https://maps.example:8443';
      expect(providerCallback(provider, path, origin)).toEqual({ address: origin + path, trusted: false });
      expect(providerCallback(provider, origin + path, origin).trusted).toBe(true);
      for (const callback of ['https://other.example' + path, '//' + origin + path, origin + path + '?foo=a',
        origin + path + '/', origin + '/api/v1/auth/oauth/other/callback']) {
        expect(providerCallback(provider, callback, origin)).toEqual({ address: origin + path, trusted: false });
      }
      expect(providerCallback(provider, 'http://fake' + path, 'http://fake').trusted).toBe(false);
    }
  });
  it('does not clear or rotate the saved secret from a hidden draft', async () => {
    const { providerPatch } = await import('./google-oauth');
    expect(providerPatch({ enabled: false, clientId: 'changed', secret: 'discard' }, 'original')).toEqual({ enabled: false, clientId: 'original' });
    expect(providerPatch({ enabled: true, clientId: ' original ', secret: '' }, 'original')).toEqual({ enabled: true, clientId: 'original' });
  });
});
