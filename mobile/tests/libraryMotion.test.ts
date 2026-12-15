import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTION_DRAG, ACTION_TAP, dragLens, headerMorph } from '../src/libraryMotion';

test('hero follows scroll in both directions, clamps overscroll and respects Reduce Motion', () => {
  assert.deepEqual([-30, 0, 12, 24, 48, 72, 12, 0].map(y => headerMorph(y, false)),
    [0, 0, .25, .5, 1, 1, .25, 0]);
  assert.deepEqual([0, 24, 48, 12].map(y => headerMorph(y, true)), [0, 0, 1, 0]);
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
