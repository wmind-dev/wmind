import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { androidMaterial } from '../src/libraryGlassPolicy';

test('Android lens uses pure refraction, while legacy and soft edge retain blur', () => {
  const source = readFileSync('src/LibraryGlass.tsx', 'utf8');
  assert.match(source, /<namedSource\.AndroidGlassView[^>]*blurRadius=\{0\}/);
  assert.ok(source.includes("tintColor={colors.card + (colors.dark ? 'a8' : '58')}"));
  assert.ok(source.includes('<LibraryBackdrop mode="blur"'));
  assert.ok(readFileSync('src/LibraryHeader.tsx', 'utf8').includes('<LibraryBackdrop mode="header"'));
});

test('only Android 13+ with a named-source GPU renderer may refract', () => {
  for (const api of [24, 28, 30]) assert.equal(androidMaterial(api, true, false), 'themed');
  for (const api of [31, 32]) assert.equal(androidMaterial(api, true, false), 'blur');
  for (const api of [33, 35, 37]) assert.equal(androidMaterial(api, true, false), 'refraction');
  assert.equal(androidMaterial(37, true, true), 'blur', 'never switch to an unrestricted platform backdrop');
  assert.equal(androidMaterial(35, false, false), 'blur');
});

test('only the projection is recorded; a sibling native cover prevents raw content show-through', () => {
  const source = readFileSync('src/LibraryGlass.tsx', 'utf8');
  const backdrop = source.match(/<namedSource\.GlassBackdropSource[\s\S]*?<\/namedSource\.GlassBackdropSource>/)?.[0];
  assert.ok(backdrop);
  assert.match(backdrop, /<LibraryBackdrop mode="projection" signal=\{signal\} \/>/);
  assert.doesNotMatch(backdrop, /children|GlassSurface|Canvas|Image|Text|FlatList|WebView/);
  assert.match(source, /<\/namedSource\.GlassBackdropSource>[\s\S]*?<View collapsable=\{false\}[^\n]+backgroundColor: colors\.card[^\n]+\n\s*<namedSource\.AndroidGlassView[^\n]+backdropSource=\{name\}/);
  assert.match(source, /!info\.supported && !info\.renderNodeSupported/);
  assert.match(source, /Platform\.OS === 'android' && !!signal && nativeLibraryGlassAvailable\(\)/);
  assert.match(source, /importantForAccessibility="no-hide-descendants"/);
  assert.match(source, /pointerEvents="none"/);
});

test('the system glass resolver is iOS-only and uses Expo accessibility compatibility checks', () => {
  const source = readFileSync('src/systemGlass.ts', 'utf8');
  assert.match(source, /Platform\.OS !== 'ios'/);
  assert.match(source, /require\('expo-glass-effect'\)/);
  assert.match(source, /isLiquidGlassAvailable\(\) && api\.isGlassEffectAPIAvailable\(\)/);
});
