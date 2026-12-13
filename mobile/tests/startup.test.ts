import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Module from 'node:module';
import test from 'node:test';
import { newMap, templates } from '../src/documents';
import { sceneFor } from '../src/geometry';

// Exercise the actual application measurement and drawing path. Restrict this test
// double to the methods registered in the Android JSI binary's C++ sources, NOT
// the broader TS definitions. No pixels are asserted by this host-side test.
function nativeApi(name: string, impl: Record<string, (...args: any[]) => unknown> = {}) {
  const source = readFileSync('node_modules/@shopify/react-native-skia/cpp/api/JsiSk' + name + '.h', 'utf8');
  const methods = Object.fromEntries([...source.matchAll(/install(?:Chainable|Host)?Method\(runtime,\s*prototype,\s*"(\w+)"/g)]
    .map(([, key]) => [key, impl[key] ?? (() => {})]));
  if (source.includes('installCommon(runtime, prototype)')) methods.dispose = () => {};
  return methods;
}

test('cold start: native Skia contract can measure and paint every library preview and a new map', () => {
  let drawn = 0, art = 0;
  const native = new Module('skia');
  native.exports = {
    PaintStyle: { Stroke: 1 }, FontSlant: { Italic: 1, Upright: 0 },
    Skia: {
      ...nativeApi('Api', {
        Paint: () => nativeApi('Paint'),
        Color: () => new Float32Array([0, 0, 0, 1]),
        XYWHRect: (x, y, width, height) => ({ x, y, width, height }),
        RRectXY: box => box,
        PictureRecorder: () => nativeApi('PictureRecorder', {
          beginRecording: () => nativeApi('Canvas', { drawSvg: () => { art++; } }),
          finishRecordingAsPicture: () => ({ drawn }),
        }),
      }),
      ParagraphBuilder: nativeApi('ParagraphBuilderFactory', {
        Make: () => {
          let text = '';
          const builder: Record<string, Function> = nativeApi('ParagraphBuilder', {
            pushStyle: () => builder,
            addText: value => { text = value; return builder; },
            build: () => nativeApi('Paragraph', {
              getMaxIntrinsicWidth: () => text.length * 12,
              getHeight: () => 16,
              getLongestLine: () => text.length * 12,
              paint: () => { drawn++; },
            }),
          });
          return builder;
        },
      }),
      Path: nativeApi('PathFactory', { MakeFromSVGString: () => ({}) }),
      PathEffect: nativeApi('PathEffectFactory'),
      SVG: nativeApi('SVGFactory',{MakeFromString: () => ({})}),
    },
  };
  const path = require.resolve('@shopify/react-native-skia');
  native.loaded = true;
  require.cache[path] = native;
  try {
    const { record } = require('../src/render') as typeof import('../src/render');
    for (const item of [...templates, undefined]) {
      const doc = newMap('新建导图', item);
      const previous = drawn;
      const picture = record(sceneFor(doc.sheets[0], doc.theme));
      assert.ok(picture && drawn > previous, item?.uid);
    }
    const decorated = newMap('native');
    const root = decorated.sheets[0].rootTopic;
    root.style = {textDecoration:'underline', borderStyle:'dot', borderWidth:1};
    root.markers = [{groupId:'task',markerId:'task-done'}];
    root.content = {sticker:'heart',illustration:'idea',todo:true};
    record(sceneFor(decorated.sheets[0], decorated.theme));
    assert.equal(art,2);
  } finally {
    delete require.cache[path];
  }
});
