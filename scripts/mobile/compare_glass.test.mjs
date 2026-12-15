import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareFrames, darkCapsuleContrast } from './compare_glass.mjs';

const frame = (tone = 0) => ({ width: 6, height: 4, data: Buffer.alloc(4 * 6 * 4, tone) });
const mark = (frame, x, y, ink) => { frame.data.set([ink, ink, ink], 4 * (y * frame.width + x)); };
const roi = [1, 1, 5, 3];

test('a still glass ROI must not count changes in the surrounding scroll region', () => {
  const before = frame();
  const after = frame();
  mark(after, 0, 1, 255);
  mark(after, 5, 2, 255);
  assert.deepEqual(compareFrames(before, after, roi), {
    width: 6, height: 4, bounds: roi, changed: 0, total: 8, fraction: 0, meanDelta: 0, maxDelta: 0,
  });
});

test('a frame change inside the ROI counts actual pixels and ignores minor channel noise', () => {
  const before = frame(5);
  const after = frame(5);
  mark(after, 1, 1, 45);
  mark(after, 2, 2, 6);
  assert.deepEqual(compareFrames(before, after, roi), {
    width: 6, height: 4, bounds: roi, changed: 1, total: 8, fraction: 0.125, meanDelta: 41 / 8, maxDelta: 40,
  });
  assert.throws(() => compareFrames(before, after, [0, 0, 9, 1]), /ROI/);
  assert.throws(() => compareFrames(before, { ...after, width: 5 }, roi), /same size/);
});

test('dark capsule distinguishes readable controls from the old pale glass', () => {
  const make = tone => {
    const result = { width: 96, height: 48, data: Buffer.alloc(4 * 96 * 48, tone) };
    for (const cx of [24, 72]) {
      for (let y = 20; y <= 28; y++) {
        for (let x = cx - 6; x <= cx + 6; x++) mark(result, x, y, 250);
      }
    }
    return result;
  };
  const bounds = [4, 4, 92, 44];
  assert.ok(darkCapsuleContrast(make(182), bounds).every(sample => sample.contrast < 3));
  assert.ok(darkCapsuleContrast(make(119), bounds).every(sample => sample.contrast >= 3));
  assert.ok(darkCapsuleContrast({ width: 96, height: 48, data: Buffer.alloc(4 * 96 * 48, 119) }, bounds)
    .every(sample => sample.contrast === 1));
});
