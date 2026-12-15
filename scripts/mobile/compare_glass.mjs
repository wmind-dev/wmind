/** Compare synthetic Android screenshots in a fixed toolbar/FAB ROI; never modifies either image. */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const { PNG } = createRequire(new URL('../../mobile/package.json', import.meta.url))('pngjs');

export function compareFrames(before, after, bounds, tolerance = 4) {
  const [left, top, right, bottom] = bounds;
  if (before.width !== after.width || before.height !== after.height) throw Error('Screenshots must have the same size');
  if (bounds.length !== 4 || bounds.some(n => !Number.isSafeInteger(n)) ||
      left < 0 || top < 0 || right > before.width || bottom > before.height || left >= right || top >= bottom) {
    throw Error('ROI must be inside the two screenshots');
  }
  const total = (right - left) * (bottom - top);
  let sum = 0;
  let changed = 0;
  let maxDelta = 0;
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const i = 4 * (y * before.width + x);
      const delta = Math.max(...[0, 1, 2].map(channel => Math.abs(before.data[i + channel] - after.data[i + channel])));
      sum += delta;
      maxDelta = Math.max(maxDelta, delta);
      if (delta >= tolerance) changed++;
    }
  }
  return { width: before.width, height: before.height, bounds, changed, total, fraction: changed / total, meanDelta: sum / total, maxDelta };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , before, after, ...args] = process.argv;
  if (!before || !after || args.length !== 4) throw Error('usage: compare_glass.mjs before.png after.png left top right bottom');
  const frame = path => PNG.sync.read(readFileSync(path));
  console.log(JSON.stringify(compareFrames(frame(before), frame(after), args.map(Number))));
}
