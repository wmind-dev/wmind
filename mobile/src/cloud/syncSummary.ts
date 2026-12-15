import type { Status } from './sync';

// Read only the verified timestamp on the current owned map binding. In
// particular, neither local document updates nor remote timestamps qualify.
export function syncSummary(state: Status, binding: { syncedAt: number; version: number } | undefined, locale: string) {
  const owned = state !== 'unbound' && state !== 'pending' && state !== 'other' ? binding : undefined;
  const validTime = !!owned?.syncedAt && Number.isSafeInteger(owned.syncedAt) &&
    owned.syncedAt > 0 && Number.isFinite(new Date(owned.syncedAt).getTime());
  return {
    lastSync: validTime ? new Date(owned.syncedAt).toLocaleString(locale) : undefined,
    canOpenShares: !!owned?.version && state !== 'removedRemote',
  };
}
