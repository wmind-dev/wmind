import { test } from 'node:test';
import assert from 'node:assert/strict';
import { syncSummary } from '../src/cloud/syncSummary';
import { cloudStrings } from '../src/cloudStrings';

test('sync summary uses the owned binding confirmation timestamp in either language', () => {
  const instant = Date.UTC(2026, 11, 14, 12);
  const binding = { version: 10, syncedAt: instant, updated: Date.UTC(2026, 11, 15, 13) };
  for (const locale of ['zh-CN', 'en-US']) {
    const expected = new Date(instant).toLocaleString(locale);
    for (const state of ['synced', 'modified', 'conflict'] as const) {
      assert.deepEqual(syncSummary(state, binding, locale), { lastSync: expected, canOpenShares: true });
    }
    assert.deepEqual(syncSummary('removedRemote', binding, locale), { lastSync: expected, canOpenShares: false });
    for (const state of ['other', 'unbound', 'pending'] as const) {
      assert.deepEqual(syncSummary(state, binding, locale), { lastSync: undefined, canOpenShares: false });
    }
    for (const syncedAt of [0, -1, Number.NaN, Number.MAX_SAFE_INTEGER]) {
      assert.equal(syncSummary('synced', { version: 10, syncedAt }, locale).lastSync, undefined);
    }
  }
  for (const pack of Object.values(cloudStrings)) {
    assert.notEqual(pack.neverSynced, pack.syncUnknown);
    assert.ok(pack.reviewConflict);
  }
});
