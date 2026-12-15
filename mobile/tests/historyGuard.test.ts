import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canRestoreHistory, currentHistoryScope } from '../src/cloud/historyGuard';

test('read and restore are tied to the original map, account and connection generation', () => {
  const client = { isCurrent: (id: number) => id === 2 };
  const a = { client, mapUid: 'map-1', generation: 2 };
  assert.equal(currentHistoryScope(a, a), a);
  assert.equal(currentHistoryScope(a, { ...a, generation: 3 }), undefined);
  assert.equal(currentHistoryScope(a, { ...a, mapUid: 'map-2' }), undefined);
  assert.equal(currentHistoryScope(a, { ...a, client: { ...client } }), undefined);
  assert.equal(currentHistoryScope(a, undefined), undefined);
});

test('restore is rejected after any draft or CAS change', () => {
  type State = Parameters<typeof canRestoreHistory>[0];
  const a = { doc: {}, revision: 7, sheetId: '1', save: { status: 'saved' } } as State;
  assert.equal(canRestoreHistory(a, a, 4, 4), true);
  assert.equal(canRestoreHistory(a, a, 4, 5), false);
  assert.equal(canRestoreHistory(a, { ...a, revision: 8 }, 4, 4), false);
  assert.equal(canRestoreHistory(a, { ...a, sheetId: '2' }, 4, 4), false);
  assert.equal(canRestoreHistory(a, { ...a, save: { status: 'dirty' } } as State, 4, 4), false);
});
