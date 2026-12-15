import { api } from './client';

export const googlePath = '/auth/oauth/google';
export const adminGooglePath = '/admin/oauth/google';

export const oauthProviders = ['google', 'linuxdo'] as const;
export type OAuthProvider = typeof oauthProviders[number];

export const loginOAuthPath = (provider: OAuthProvider) => '/auth/oauth/' + provider;
export const adminOAuthPath = (provider: OAuthProvider) => '/admin/oauth/' + provider;
export const oauthCopy = (provider: OAuthProvider) => provider === 'google' ? 'googleOAuth' : 'linuxdoOAuth';

export function oauthAuthorizationURL(provider: OAuthProvider, value: unknown): string {
  if (typeof value !== 'string' || value !== value.trim() || value.length > 8192) throw Error('Invalid authorization URL');
  const url = new URL(value);
  const expected = provider === 'google'
    ? ['https://accounts.google.com', '/o/oauth2/v2/auth']
    : ['https://connect.linux.do', '/oauth2/authorize'];
  if (url.origin !== expected[0] || url.username || url.password || url.hash || url.pathname !== expected[1])
    throw Error('Invalid authorization URL');
  return url.href;
}
export const googleAuthorizationURL = (value: unknown) => oauthAuthorizationURL('google', value);
export async function beginOAuthLogin(provider: OAuthProvider) {
  const result = await api.post<{ location: string }>(loginOAuthPath(provider) + '/start', {}, { auth: false, retryAuth: false });
  window.location.assign(oauthAuthorizationURL(provider, result.location));
}
export function googleCallbackState(search: string) {
  const values = new URLSearchParams(search).getAll('google');
  return values.length === 1 && (values[0] === 'mfa' || values[0] === 'failed') ? values[0] : undefined;
}

export const beginGoogleLogin = () => beginOAuthLogin('google');

export function oauthCallbackState(search: string) {
  const query = new URLSearchParams(search);
  const callbacks = oauthProviders.flatMap(provider => query.getAll(provider).map(status => ({ provider, status })));
  const one = callbacks.length === 1 ? callbacks[0] : undefined;
  if (one?.status === 'mfa' || one?.status === 'failed')
    return { provider: one.provider, status: one.status };
}
