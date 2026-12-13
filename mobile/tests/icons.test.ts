import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const { icon, android } = require('../app.config.js')({ config: require('../app.json').expo });

function checkLayer(path: string, opaque: boolean) {
  assert.match(path, /^\.\/assets\/[\w-]+\.png$/);
  const file = readFileSync(path);
  assert.equal(file.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(file.readUInt32BE(16), 1024);
  assert.equal(file.readUInt32BE(20), 1024);
  assert.equal(file[24], 8);
  // RGB only for the full-bleed layers. A macOS icon with padding is RGBA.
  assert.equal(file[25], opaque ? 2 : 6);
  if (opaque) assert.ok(!file.includes(Buffer.from('tRNS')));
}

test('mobile launcher uses a full-bleed icon, not a padded desktop resource', () => {
  checkLayer(icon, true);
  checkLayer(android.icon ?? icon, true);
});

test('Android supplies adaptive foreground, background and themed layers', () => {
  const layers = android.adaptiveIcon;
  assert.ok(layers, 'Android would fall back to a legacy launcher tile');
  checkLayer(layers.backgroundImage, true);
  checkLayer(layers.foregroundImage, false);
  checkLayer(layers.monochromeImage, false);
  assert.notEqual(layers.backgroundImage, icon);
});
