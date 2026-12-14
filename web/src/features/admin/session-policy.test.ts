import { describe, expect, it } from 'vitest';
import { diffSettings } from './settings-schema';
import { largestUnit, sessionPolicyErrors, showSessionPlatform } from './session-policy';

const access = 'auth.web_access_seconds';
const refresh = 'auth.web_refresh_seconds';
const initial = { [access]: 901, [refresh]: 604800 };

describe('session settings', () => {
  it('uses exact display units, with no rounding', () => {
    expect([901, 900, 3600, 604800].map(largestUnit)).toEqual(['seconds', 'minutes', 'hours', 'days']);
  });
  it('hides incomplete server data and never sends unsupported keys', () => {
    expect(showSessionPlatform({ [access]: 900 }, 'web')).toBe(false);
    expect(diffSettings({ [access]: 900 }, initial)).toEqual({});
  });
  it('leaves untouched environment overrides intact', () => {
    const baseline = { [access]: 45, [refresh]: 9000000, 'site.name': 'old' };
    const draft = { ...baseline, [refresh]: 604801, 'site.name': 'new' };
    expect(sessionPolicyErrors(baseline, draft)).toEqual({});
    expect(diffSettings(baseline, draft)).toEqual({ [refresh]: 604801, 'site.name': 'new' });
  });
  it('rejects ranges, fractional seconds, and invalid resulting pairs', () => {
    expect(sessionPolicyErrors(initial, { [access]: 60.5, [refresh]: 3600 })).toEqual({ [access]: 'accessRange' });
    expect(sessionPolicyErrors(initial, { [access]: 900, [refresh]: 3599 })).toEqual({ [refresh]: 'refreshRange' });
    expect(sessionPolicyErrors(initial, { [access]: 3600, [refresh]: 3600 })).toEqual({ [refresh]: 'order' });
    expect(sessionPolicyErrors({ [access]: 900, [refresh]: 3600 }, { [access]: 4000, [refresh]: 3600 })).toEqual({ [access]: 'order' });
  });
});
