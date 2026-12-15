import { api } from './client';

export const googlePath = '/auth/oauth/google';
export const adminGooglePath = '/admin/oauth/google';

export function googleAuthorizationURL(value: unknown): string {
  if (typeof value !== 'string' || value !== value.trim() || value.length > 8192) throw Error('Invalid authorization URL');
  const url = new URL(value);
  if (url.origin !== 'https://accounts.google.com' || url.username || url.password || url.hash || url.pathname !== '/o/oauth2/v2/auth')
    throw Error('Invalid authorization URL');
  return url.href;
}
export async function beginGoogleLogin() {
  const result = await api.post<{ location: string }>(googlePath + '/start', {}, { auth: false, retryAuth: false });
  window.location.assign(googleAuthorizationURL(result.location));
}
export function googleCallbackState(search: string) {
  const values = new URLSearchParams(search).getAll('google');
  return values.length === 1 && (values[0] === 'mfa' || values[0] === 'failed') ? values[0] : undefined;
}
