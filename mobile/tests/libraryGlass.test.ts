import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { allowGlass, liveMaterial } from '../src/libraryGlassPolicy';

test('the library does not load glass on older Android, the web or a disabled build', () => {
  for (const api of [24, 28, 30]) assert.equal(allowGlass('android', api), false);
  for (const api of [31, 32, 33, 37]) assert.equal(allowGlass('android', api), true);
  assert.equal(allowGlass('ios', '16.4'), true);
  assert.equal(allowGlass('web', 200), false);
  assert.equal(allowGlass('ios', 26, '0'), false);
  assert.equal(allowGlass('android', 37, '0'), false);
});

test('only a capable device with transparency enabled draws live plates', () => {
  const capable = { lowRamDevice: false, supportsLiveBlur: true };
  assert.equal(liveMaterial(capable, false), true);
  assert.equal(liveMaterial(capable, true), false);
  assert.equal(liveMaterial(null, false), false);
  assert.equal(liveMaterial({ ...capable, lowRamDevice: true }, false), false);
  assert.equal(liveMaterial({ ...capable, supportsLiveBlur: false }, false), false);
});

test('only decorative siblings get recorded, not map data or the real controls', () => {
  const source = readFileSync('src/LibraryGlass.tsx', 'utf8');
  const backdrop = source.match(/<glass\.GlassBackdrop[\s\S]*?<\/glass\.GlassBackdrop>/)?.[0];
  assert.ok(backdrop);
  assert.doesNotMatch(backdrop, /children|GlassSurface|Canvas|Image|Text|FlatList|WebView/);
  assert.match(source, /maxLiveSurfaces=\{3\}/);
  assert.match(source, /importantForAccessibility="no-hide-descendants"/);
  assert.match(source, /pointerEvents="none"/);
});
