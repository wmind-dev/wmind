import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTION_DRAG, ACTION_TAP, HOME_HEADER_SIZE, HOME_HEADER_GAP, dragLens, headerLogoRadius, headerMorph, quickSearchWidth } from '../src/libraryMotion';

test('hero follows scroll in both directions, clamps overscroll and respects Reduce Motion', () => {
  const up = [-30, 0, 15, 30, 45, 60, 72];
  const states = up.map(y => headerMorph(y, false));
  assert.deepEqual(states, [0, 0, .15625, .5, .84375, 1, 1]);
  assert.deepEqual([...up].reverse().map(y => headerMorph(y, false)), [...states].reverse());
  assert.deepEqual([0, 24, 48, 60, 12].map(y => headerMorph(y, true)), [0, 0, 0, 1, 0]);
  assert.equal(headerLogoRadius(1), HOME_HEADER_SIZE / 2);
  assert.equal(HOME_HEADER_SIZE, 46);
  for (const [width, inset] of [[244, 12], [320, 12], [390, 16], [1024, 24]]) {
    assert.equal(inset + HOME_HEADER_SIZE + HOME_HEADER_GAP + quickSearchWidth(width, inset), width - inset);
  }
});

test('floating control stretches toward the finger without escaping safe space', () => {
  assert.ok(ACTION_TAP < ACTION_DRAG);
  const base = { x: 0, y: 0 };
  const r = { width: 220, height: 400 };
  assert.deepEqual(dragLens(base, 7, 7, r, true), { ...base, strain: 0, angle: Math.PI / 4 });
  const stretched = dragLens(base, -30, -20, r, false);
  assert.ok(stretched.strain > 0 && stretched.strain < 1);
  assert.equal(stretched.x, -30); assert.equal(stretched.y, -20);
  assert.deepEqual(dragLens(base, 0, -900, r, false), { x: 0, y: -400, angle: -Math.PI / 2, strain: 1 });
  assert.equal(dragLens(base, -200, 0, { width: -10, height: -20 }, false).x, 0);
});
