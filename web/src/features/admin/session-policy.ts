import type { SettingsMap } from '@/lib/api/types';

export const SESSION_PLATFORMS = ['web', 'desktop', 'mobile'] as const;
export const SESSION_TOKENS = ['access', 'refresh'] as const;
type Platform = typeof SESSION_PLATFORMS[number];
type Token = typeof SESSION_TOKENS[number];

export const sessionKey = (platform: Platform, token: Token) => `auth.${platform}_${token}_seconds`;
export const durationUnits = { days: 86400, hours: 3600, minutes: 60, seconds: 1 } as const;
export type DurationUnit = keyof typeof durationUnits;
export const largestUnit = (seconds: number): DurationUnit =>
  (Object.keys(durationUnits) as DurationUnit[]).find((unit) => seconds > 0 && seconds % durationUnits[unit] === 0) ?? 'seconds';

export const showSessionPlatform = (settings: SettingsMap, platform: Platform) =>
  SESSION_TOKENS.every((token) => typeof settings[sessionKey(platform, token)] === 'number');

export function sessionPolicyErrors(initial: SettingsMap, draft: SettingsMap) {
  const errors: Record<string, 'accessRange' | 'refreshRange' | 'order'> = {};
  for (const platform of SESSION_PLATFORMS) {
    if (!showSessionPlatform(initial, platform)) continue;
    const accessKey = sessionKey(platform, 'access');
    const refreshKey = sessionKey(platform, 'refresh');
    const access = Number(draft[accessKey]);
    const refresh = Number(draft[refreshKey]);
    const changedAccess = access !== initial[accessKey];
    const changedRefresh = refresh !== initial[refreshKey];
    if (changedAccess && (!Number.isSafeInteger(access) || access < 60 || access > 7200)) errors[accessKey] = 'accessRange';
    if (changedRefresh && (!Number.isSafeInteger(refresh) || refresh < 3600 || refresh > 7776000)) errors[refreshKey] = 'refreshRange';
    if (access >= refresh && (changedAccess || changedRefresh)) {
      const key = changedRefresh ? refreshKey : accessKey;
      errors[key] ??= 'order';
    }
  }
  return errors;
}
