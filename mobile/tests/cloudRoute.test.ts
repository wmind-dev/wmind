import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shareRouteCurrent, type ShareRoute } from '../src/cloud/route';

test('public links route belongs to the exact live account generation', () => {
  const route: ShareRoute = { kind: 'share', entry: { key: 'known-map', title: 'Map', nodes: 1, sheets: 1, updated: 0, rev: 1 },
    generation: 3 };
  assert.equal(shareRouteCurrent(route, 3), true);
  assert.equal(shareRouteCurrent(route, 4), false);
  assert.equal(shareRouteCurrent(route, undefined), false);
});
