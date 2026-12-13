/**
 * 从原始品牌图编译移动端图标：node scripts/mobile/build-icons.mjs
 * 仅重建 PNG 时依赖 ImageMagick 7；Expo 打包直接使用仓库内的四个 PNG。
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const source = fileURLToPath(new URL('../../docs/wmind_logo.png', import.meta.url));
const assets = fileURLToPath(new URL('../../mobile/assets/', import.meta.url));
const size = 1024;
const magick = (args, input) => execFileSync('magick', args, { input, maxBuffer: 8 << 20 });
const write = (name, alpha) => ['-strip', '-depth', '8', (alpha ? 'PNG32:' : 'PNG24:') + assets + name + '.png'];

assert.equal(magick(['identify', '-format', '%wx%h', source]).toString(), '1254x1254');
mkdirSync(assets, { recursive: true });
magick([source, '-resize', '1024x1024', ...write('icon', false)]);

// 原图背景 B < 40、折面 B > 100。保留各像素原色，裁去背景后再用抗锯齿缩放。
// 54dp 宽的 W（108dp 画布的一半）连同右上角尖端都落在直径 66dp 的安全圆内。
const side = 1254;
const pixels = magick([source, '-depth', '8', 'RGBA:-']);
const box = [side, side, 0, 0];
for (let y = 0; y < side; y++) {
  for (let x = 0; x < side; x++) {
    const i = (y * side + x) * 4;
    if (pixels[i + 2] <= 50) {
      pixels[i + 3] = 0;
    } else {
      box[0] = Math.min(box[0], x);
      box[1] = Math.min(box[1], y);
      box[2] = Math.max(box[2], x);
      box[3] = Math.max(box[3], y);
    }
  }
}
assert.deepEqual(box, [188, 321, 1060, 911], '原图轮廓已变，需重新校验前景分离和安全区');
magick(['-size', '1254x1254', '-depth', '8', 'RGBA:-', '-trim', '+repage', '-resize', '512x',
  '-gravity', 'center', '-background', 'none', '-extent', '1024x1024', ...write('foreground', true)], pixels);
magick([assets + 'foreground.png', '-channel', 'RGB', '-evaluate', 'set', '100%', '+channel', ...write('monochrome', true)]);

// 每行从 W 两侧的原始渐变取样，去掉噪点后横向插值，避免系统视差时露出第二个 W。
const edges = magick([source, '(', '-clone', '0', '-crop', '16x1254+0+0', '+repage', '-scale', '1x64!', ')',
  '(', '-clone', '0', '-crop', '16x1254+1238+0', '+repage', '-scale', '1x64!', ')',
  '-delete', '0', '+append', '-depth', '8', 'RGB:-']);
const gradient = Buffer.alloc(64 * 64 * 3);
for (let y = 0; y < 64; y++) {
  for (let x = 0; x < 64; x++) {
    for (let c = 0; c < 3; c++) {
      const i = y * 6 + c;
      gradient[(y * 64 + x) * 3 + c] = Math.round((edges[i] * (63 - x) + edges[i + 3] * x) / 63);
    }
  }
}
magick(['-size', '64x64', '-depth', '8', 'RGB:-', '-resize', '1024x1024!', ...write('background', false)], gradient);

const alpha = magick([assets + 'foreground.png', '-alpha', 'extract', '-depth', '8', 'GRAY:-']);
assert.deepEqual(alpha, magick([assets + 'monochrome.png', '-alpha', 'extract', '-depth', '8', 'GRAY:-']));
let radius = 0;
alpha.forEach((a, i) => {
  if (a) radius = Math.max(radius, Math.hypot(i % size + 0.5 - size / 2, Math.floor(i / size) + 0.5 - size / 2));
});
assert.ok(radius > 0 && radius * 108 / size <= 33, 'W 超出 Android 安全圆');
console.log('W 安全半径：' + (radius * 108 / size).toFixed(2) + 'dp / 33dp');
