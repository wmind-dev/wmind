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

const linear = value => {
  const srgb = value / 255;
  return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
};

const luminance = (arr, i) =>
  0.2126 * linear(arr[i]) + 0.7152 * linear(arr[i + 1]) + 0.0722 * linear(arr[i + 2]);

const quantile = (arr, n) => {
  arr.sort((a, b) => a - b);
  return arr[Math.round((arr.length - 1) * n)];
};

/** Probe the two visible controls, not the bright rim/edge of the capsule. */
export function darkCapsuleContrast(frame, bounds) {
  const [left, top, right, bottom] = bounds;
  const h = bottom - top;
  if (bounds.length !== 4 || bounds.some(n => !Number.isSafeInteger(n)) ||
      h < 32 || right - left < h * 1.4 || left < 0 || top < 0 || right > frame.width || bottom > frame.height) {
    throw Error('Contrast requires the native fixed header capsule bounds');
  }
  return [left + h / 2, right - h / 2].map(xCenter => {
    const yCenter = (top + bottom) / 2;
    const inner = [];
    const around = [];
    for (let y = Math.floor(yCenter - h * 0.35); y <= yCenter + h * 0.35; y++) {
      for (let x = Math.floor(xCenter - h * 0.35); x <= xCenter + h * 0.35; x++) {
        const distance = Math.hypot(x - xCenter, y - yCenter) / h;
        const i = 4 * (y * frame.width + x);
        if (distance <= 0.23) inner.push(luminance(frame.data, i));
        if (distance >= 0.265 && distance <= 0.35) around.push(luminance(frame.data, i));
      }
    }
    const foreground = quantile(inner, 0.985);
    const background = quantile(around, 0.9);
    return { foreground, background, contrast: (foreground + 0.05) / (background + 0.05) };
  });
}

/** Position of the red + in the synthetic light-theme library (diagnostic only). */
export function fabAccentCenter(frame, bounds) {
  const [left, top, right, bottom] = bounds;
  if (bounds.length !== 4 || bounds.some(n => !Number.isSafeInteger(n)) ||
      left < 0 || top < 0 || right > frame.width || bottom > frame.height || left >= right || top >= bottom) {
    throw Error('FAB accent bounds must be inside the screenshot');
  }
  let count = 0, sumX = 0, sumY = 0;
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const i = 4 * (y * frame.width + x);
      const [r, g, b] = frame.data.subarray(i, i + 3);
      if (r > 120 && r <= 250 && g < 100 && b < 80 && r > g + 80) {
        count++;
        sumX += x;
        sumY += y;
      }
    }
  }
  return count ? { count, x: Math.round(sumX / count), y: Math.round(sumY / count) } : null;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , before, after, ...args] = process.argv;
  if (!before || !after || args.length !== 4) {
    throw Error('usage: compare_glass.mjs before.png after.png left top right bottom (or --icon-contrast/--fab-accent frame.png left top right bottom)');
  }
  const frame = path => PNG.sync.read(readFileSync(path));
  const bounds = args.map(Number);
  console.log(JSON.stringify(before === '--icon-contrast'
    ? darkCapsuleContrast(frame(after), bounds)
    : before === '--fab-accent' ? fabAccentCenter(frame(after), bounds)
    : compareFrames(frame(before), frame(after), bounds)));
}
