import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resumeAccountSync, returnFromShares, shareRouteCurrent, type ShareRoute } from '../src/cloud/route';

test('public links route belongs to the exact live account generation', () => {
  const route: ShareRoute = { kind: 'share', entry: { key: 'known-map', title: 'Map', nodes: 1, sheets: 1, updated: 0, rev: 1 },
    generation: 3, from: 'sync' };
  assert.equal(shareRouteCurrent(route, 3), true);
  assert.equal(shareRouteCurrent(route, 4), false);
  assert.equal(shareRouteCurrent(route, undefined), false);
});

test('share navigation returns to the source only for the same live identity', () => {
  const entry = { key: 'known-map', title: 'Map', nodes: 1, sheets: 1, updated: 0, rev: 1 };
  const sync: ShareRoute = { kind: 'share', entry, generation: 7, from: 'sync' };
  const account: ShareRoute = { ...sync, from: 'account' };
  assert.deepEqual(returnFromShares(sync, 7), { page: 'home', sync: entry });
  assert.deepEqual(returnFromShares(sync, undefined), { page: 'home', sync: undefined });
  const next = returnFromShares(account, 7).page;
  assert.notEqual(next, 'home');
  if (next === 'home') throw Error('expected account');
  assert.equal(resumeAccountSync(next, 7), entry);
  assert.equal(resumeAccountSync(next, 8), undefined);
  assert.deepEqual(returnFromShares(account, 8), { page: { kind: 'account', resume: undefined } });
});

test('the management page is tied to the signed-in generation without carrying private share data', () => {
  const route = { kind: 'myShares', generation: 0 } as const;
  assert.equal(shareRouteCurrent(route, 0), true);
  assert.equal(shareRouteCurrent(route, undefined), false);
  assert.equal(shareRouteCurrent(route, 1), false);
});
