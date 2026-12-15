import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
const path = 'modules/wmind-library-glass/android/src/main/java/app/wmind/libraryglass/WmindLibraryGlassModule.kt';

test('regional recorder is explicitly scoped, hardware-only and never captures Skia or inputs', () => {
  const source = readFileSync(path, 'utf8');
  for (const invariant of ['wmind-library-native-scene', 'source.windowToken != host.windowToken',
    '!canvas.isHardwareAccelerated', '65_536', 'nodes > 128', '32L', 'view is SurfaceView',
    'view is TextureView', 'view is WebView', 'view is EditText', 'com.reactnative.skia.', 'discardDisplayList()',
    'wmind-glass-card', 'wmind-glass-card-copy', 'wmind-glass-card-preview', 'if (allowCopy && view is TextView)',
    'if (card || previewBackground) view.background?.draw(canvas)', 'else if (changed && !pending)', 'BlendMode.DST_IN']) {
    assert.ok(source.includes(invariant), invariant);
  }
  assert.doesNotMatch(source, /PixelCopy|Bitmap\.createBitmap|source\.draw\(|takeScreenshot/);
  const header = readFileSync('src/LibraryHeader.tsx', 'utf8');
  assert.match(header, /\{active && <LibraryBackdrop mode="header"/);
  const app = readFileSync('src/App.tsx', 'utf8');
  assert.match(app, /<LibraryScreen active=\{page === 'home'\}/);
  const lib = readFileSync('src/Library.tsx', 'utf8');
  assert.match(lib, /nativeID="wmind-library-native-scene"[\s\S]*?<Animated\.FlatList[\s\S]*?<\/View>\s*\{active && floating/);
});
