import test from 'node:test';
import assert from 'node:assert/strict';
import { unzipSync } from 'fflate';
import { createSheet, createTopic } from '@/editor/model/create';
import { isFlowchart } from '@/editor/model/flowchart';
import { importMap, maxBytes, newMap, templates } from '../src/documents';
import { documentFile, encode, ExportError, fileName } from '../src/export/file';

const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=';
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

test('Wmind and XMind: multiple sheets, flowchart, hidden images and notes; no web atob dependency', async () => {
  const doc = newMap('流程图 / Flow 🙂', templates.find(t => t.uid === 'flowchart'));
  const detail = createSheet({ title: '详细信息' });
  detail.rootTopic.title = '计划';
  detail.rootTopic.collapsed = true;
  const child = createTopic({ title: 'Remark 🙂' });
  child.notes.plain = '中文 and English';
  child.image = { src: pixel, width: 12, height: 12 };
  child.content = { attachments: [{ id: 'a', name: 'file.txt', bytes: 2, kind: 'file', data: 'SGk=' }] };
  detail.rootTopic.children.attached.push(child);
  doc.sheets.push(detail);
  const before = JSON.stringify(doc);
  for (const format of ['wmind', 'xmind'] as const) {
    const standardAtob = globalThis.atob;
    globalThis.atob = () => { throw Error('missing browser decoder'); };
    let out;
    try {
      out = documentFile(doc, detail.id, format, 'zh', 'all');
    } finally {
      globalThis.atob = standardAtob;
    }
    assert.equal(out.missingImages, 0);
    if (format === 'xmind') {
      const entries = unzipSync(out.bytes);
      const content = JSON.parse(text(entries['content.json']));
      assert.ok(content[0].relationships.length > 0);
      const item = content[1].rootTopic.children.attached[0];
      assert.equal(item.image.src, 'xap:resources/image-1.png');
      assert.equal(Buffer.from(entries['resources/image-1.png']).toString('base64'), pixel.split(',')[1]);
      assert.ok(Object.hasOwn(item.style.properties, 'border-line-width'));
      assert.ok(Object.hasOwn(item.style.properties, 'line-width'));
      assert.equal(item.wmindContent.attachments[0].name, 'file.txt');
    }
    const reopened = (await importMap(out.name, out.bytes)).document;
    assert.equal(reopened.sheets.length, 2);
    assert.ok(isFlowchart(reopened.sheets[0]));
    const imported = reopened.sheets[1].rootTopic.children.attached[0];
    assert.equal(imported.title, child.title);
    assert.equal(imported.notes.plain, child.notes.plain);
    assert.equal(imported.image?.src, pixel);
    assert.equal(imported.content?.attachments?.[0]?.data, 'SGk=');
  }
  assert.equal(JSON.stringify(doc), before);
});

test('Markdown, OPML and single-sheet XMind round-trip the chosen sheet and notes', async () => {
  const doc = newMap('原图');
  const sheet = createSheet({ title: '2' });
  sheet.rootTopic.title = '第二张 Plan';
  const child = createTopic({ title: 'A & B < 3' });
  child.notes.plain = '备注';
  sheet.rootTopic.children.attached.push(child);
  doc.sheets.push(sheet);
  for (const format of ['md', 'opml', 'xmind'] as const) {
    const out = documentFile(doc, sheet.id, format, 'en', 'current');
    const reopened = (await importMap(out.name, out.bytes)).document;
    assert.equal(reopened.sheets.length, 1);
    assert.equal(reopened.sheets[0].rootTopic.title, sheet.rootTopic.title);
    assert.equal(reopened.sheets[0].rootTopic.children.attached[0].title, child.title);
    assert.equal(reopened.sheets[0].rootTopic.children.attached[0].notes.plain, '备注');
  }
  sheet.rootTopic.title = '';
  const title = (lang: 'zh' | 'en') => text(documentFile(doc, sheet.id, 'md', lang, 'current').bytes);
  assert.notEqual(title('en'), title('zh'));
  assert.ok(!title('en').includes('editor.export.'));
});

test('do not resolve external images or forward temporary proofs; fail closed on stale sheets and oversize UTF-8', () => {
  const doc = newMap('A');
  const sheet = doc.sheets[0];
  sheet.rootTopic.image = { src: '/uploads/file_1_0123456789abcdef0123456789abcdef.png?access=proof&share=secret', width: 24, height: 12 };
  for (const format of ['wmind', 'md', 'xmind'] as const) {
    const f = documentFile(doc, sheet.id, format, 'en', 'all');
    const bytes = format === 'xmind' ? unzipSync(f.bytes)['content.json'] : f.bytes;
    assert.doesNotMatch(text(bytes), /secret|proof/);
    if (format !== 'wmind') assert.equal(f.missingImages, 1);
  }
  assert.throws(() => documentFile(doc, 'missing', 'md', 'zh', 'current'), ExportError);
  assert.throws(() => encode('中'.repeat(maxBytes / 3 + 1)), ExportError);
  assert.equal(fileName('../../标题', 'jpeg'), '______标题.jpg');
  assert.equal(fileName('CON', 'md'), '_CON.md');
  assert.ok(encode(fileName('𠀀'.repeat(90), 'wmind')).byteLength < 220);
});
