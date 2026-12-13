import test from 'node:test';
import assert from 'node:assert/strict';
import Module from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { createSheet, createTopic } from '@/editor/model/create';
import { createEditorStore } from '@/editor/store/editor-store';
import { addBoundaryCommand, addSummaryCommand } from '@/editor/commands/annotation';
import { jpegSize } from '@/editor/export/pdf';
import { setMeasureBackend } from '@/editor/layout/measure';
import { newMap, templates } from '../src/documents';
import { graphicPlan, pixelSize, type GraphicOptions } from '../src/export/graphics';
import { svgFile } from '../src/export/svg';

const options: GraphicOptions = { format: 'svg', scope: 'all', scale: 1, padding: 40, transparent: false };
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
test('static SVG: keeps vectors, labels, markers, notes entry and arrows without active content', () => {
  const doc = newMap('计划', templates.find(t => t.uid === 'flowchart'));
  const second = createSheet({ title: '表二' });
  const root = second.rootTopic;
  root.title = 'A & B <script>alert(1)</script> 🙂';
  root.notes.plain = 'do not publish this note';
  root.image = { src: 'https://invalid.example/secret', width: 18, height: 20 };
  root.labels = ['分类'];
  root.content = { todo: true };
  root.style = { fill: 'url(https://invalid.example/paint)', textColor: 'red" onload="evil' };
  const child = createTopic({ title: 'Topic' });
  child.image = { src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=',
    width: 18, height: 20 };
  root.children.attached.push(child, createTopic({ title: '第二点' }));
  doc.sheets.push(second);
  const store = createEditorStore({ doc });
  const { setSheet, dispatch } = store.getState();
  setSheet(second.id);
  const range = root.children.attached.map(c => c.id);
  dispatch(addBoundaryCommand({ range, title: 'Boundary' }));
  dispatch(addSummaryCommand({ range, title: 'Summary', topicId: root.id }));
  const updated = store.getState().doc;
  const plan = graphicPlan(updated, second.id, options);
  const out = svgFile(updated, plan);
  const svg = text(out.bytes);
  assert.equal(out.missingImages, 1);
  assert.equal(plan.layers.length, 2);
  assert.doesNotMatch(svg, /<script>|onload=|invalid\.example|do not publish/);
  for (const fragment of ['&lt;script&gt;', 'A &amp; B', '🙂', '<path ', '<polygon ', 'rotate(', '分类', 'Summary', 'Boundary',
    'xlink:href="data:image/png', '☑']) assert.ok(svg.includes(fragment), fragment);
  const current = graphicPlan(updated, second.id, { ...options, scope: 'current', transparent: true });
  assert.equal(current.ctx.background, null);
  assert.equal(current.layers.length, 1);
  assert.ok(current.height < plan.height);
});

test('vector export accepts all templates, rejects oversized or nonfinite canvases without allocating a surface', () => {
  for (const item of templates) {
    const doc = newMap('Demo', item);
    const plan = graphicPlan(doc, doc.sheets[0].id, options);
    assert.match(text(svgFile(doc, plan).bytes), /<text /, item.uid);
  }
  assert.throws(() => pixelSize(2500, 2500, 1, false));
  assert.throws(() => pixelSize(8193, 10, 1, false));
  assert.throws(() => pixelSize(Infinity, 200, 1, true));
  assert.throws(() => pixelSize(-1, 100, 1, false));
  assert.deepEqual(pixelSize(1500, 1000, 2, false), { width: 3000, height: 2000 });
});

test('native methods in the pinned JSI headers match the export entry points', () => {
  for (const [klass, names] of Object.entries({
    SurfaceFactory: ['Make'], Surface: ['getCanvas', 'flush', 'makeImageSnapshot', 'dispose'],
    Canvas: ['clear', 'save', 'scale', 'translate', 'drawPicture', 'restore'],
    Picture: ['dispose'], Image: ['encodeToBytes', 'dispose'],
  })) {
    const header = readFileSync('node_modules/@shopify/react-native-skia/cpp/api/JsiSk' + klass + '.h', 'utf8');
    const methods = [...header.matchAll(/install(?:Chainable|Host)?Method\(runtime,\s*prototype,\s*"(\w+)"/g)].map(m => m[1]);
    if (header.includes('installCommon(runtime, prototype)')) methods.push('dispose');
    for (const name of names) assert.ok(methods.includes(name), klass + '.' + name);
  }
});

test('real Skia CPU rasterization produces decodable PNG, JPEG, and a PDF containing the same JPEG', async t => {
  // Exercise the same recorder and encoder using the locked Skia WASM binding on
  // the build host. Font registration replaces native system fallback only.
  const font = ['/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/System/Library/Fonts/Supplemental/Arial.ttf',
    'C:/Windows/Fonts/arial.ttf'].find(path => existsSync(path));
  if (!font) return t.skip('No supported system font on this test host');
  const canvasKit = await require('canvaskit-wasm/full')();
  const { JsiSkApi } = require('../node_modules/@shopify/react-native-skia/lib/commonjs/skia/web/JsiSkia');
  const types = require('../node_modules/@shopify/react-native-skia/lib/commonjs/skia/types');
  const skia = JsiSkApi(canvasKit);
  const provider = skia.TypefaceFontProvider.Make();
  provider.ref.registerFont(readFileSync(font), 'wmind-tests');
  const make = skia.ParagraphBuilder.Make.bind(skia.ParagraphBuilder);
  skia.ParagraphBuilder.Make = () => {
    const builder = make({}, provider);
    const push = builder.pushStyle.bind(builder);
    builder.pushStyle = (style: object) => push({ ...style, fontFamilies: ['wmind-tests'] });
    return builder;
  };
  const module = new Module('skia');
  module.exports = { ...types, Skia: skia };
  module.loaded = true;
  const entry = require.resolve('@shopify/react-native-skia');
  require.cache[entry] = module;
  try {
    const { rasterFile } = require('../src/export/raster') as typeof import('../src/export/raster');
    const doc = newMap('测试 Test', templates.find(item => item.uid === 'flowchart'));
    const sheetId = doc.sheets[0].id;
    const plan = graphicPlan(doc, sheetId, { ...options, format: 'png' });
    const png = rasterFile(doc, 'png', plan);
    const jpg = rasterFile(doc, 'jpeg', plan);
    const pdf = rasterFile(doc, 'pdf', plan);
    assert.deepEqual(Array.from(png.bytes.slice(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.deepEqual(jpegSize(jpg.bytes), { width: plan.width, height: plan.height });
    for (const f of [png, jpg]) {
      const image = canvasKit.MakeImageFromEncoded(f.bytes);
      assert.equal(image.width(), plan.width);
      assert.equal(image.height(), plan.height);
      const pixels = image.readPixels(0, 0, { ...image.getImageInfo(), colorType: canvasKit.ColorType.RGBA_8888,
        alphaType: canvasKit.AlphaType.Unpremul, colorSpace: canvasKit.ColorSpace.SRGB });
      assert.ok(new Set(pixels).size > 32, 'not a blank canvas');
      image.delete();
    }
    assert.equal(text(pdf.bytes.slice(0, 5)), '%PDF-');
    assert.ok(Buffer.from(pdf.bytes).includes(Buffer.from(jpg.bytes)));
    assert.ok(text(pdf.bytes.slice(-64)).includes('%%EOF'));
    doc.sheets[0].rootTopic.image = { src: 'data:image/png;base64,YWJj', width: 40, height: 40 };
    const transparent = graphicPlan(doc, sheetId, { ...options, format: 'png', transparent: true });
    const withInvalidImage = rasterFile(doc, 'png', transparent);
    assert.equal(withInvalidImage.missingImages, 1);
    const layer = canvasKit.MakeImageFromEncoded(withInvalidImage.bytes);
    const corner = layer.readPixels(0, 0, { ...layer.getImageInfo(), width: 1, height: 1, colorType: canvasKit.ColorType.RGBA_8888,
      alphaType: canvasKit.AlphaType.Unpremul, colorSpace: canvasKit.ColorSpace.SRGB });
    assert.equal(corner[3], 0);
    layer.delete();
  } finally {
    delete require.cache[entry];
    setMeasureBackend(null);
    provider.dispose();
  }
});

test('SVG renders the same markers, built-in art and attachment names but not attachment bytes or untrusted equation SVG', () => {
  const doc = newMap('样本');
  const sheet = doc.sheets[0];
  sheet.rootTopic.markers = [{ groupId: 'flag', markerId: 'flag-red' }];
  sheet.rootTopic.content = {
    sticker: 'rocket', illustration: 'growth',
    attachments: [{ id: 'a', name: 'handout.pdf', data: 'YWJjMTIz', bytes: 6, kind: 'file' }],
    equation: { src: 'data:image/svg+xml;base64,PHN2Zy8+', width: 24, height: 42, latex: 'x' },
  };
  const file = svgFile(doc, graphicPlan(doc, sheet.id, options));
  const markup = text(file.bytes);
  assert.equal(file.missingImages, 1);
  assert.equal(markup.match(/xlink:href="data:image\/svg\+xml,/g)?.length, 2);
  assert.match(markup, /⚑/);
  assert.match(markup, /#C63B40/);
  assert.match(markup, /handout\.pdf/);
  assert.match(markup, /∑/);
  assert.doesNotMatch(markup, /YWJjMTIz|PHN2Zy8\+/);
});
