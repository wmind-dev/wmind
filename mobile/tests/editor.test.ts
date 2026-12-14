import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zipSync, strToU8 } from 'fflate';
import { parseDocument } from '@/editor/model/validate';
import { isFlowchart } from '@/editor/model/flowchart';
import { isBubbleSheet } from '@/editor/model/bubble';
import { createTopic } from '@/editor/model/create';
import { countNodes } from '@/editor/model/traverse';
import { addSheetCommand } from '@/editor/commands/sheet';
import { addChildCommand, addSiblingCommand, removeTopicsCommand, toggleCollapseCommand, renameTopicCommand } from '@/editor/commands/topic';
import { addFlowNodeCommand } from '@/editor/commands/flowchart';
import { createEditorStore } from '@/editor/store/editor-store';
import { fileName } from '../src/export/file';
import { decodeMap, importMap, maxBytes, newMap, templates, templateName } from '../src/documents';
import { openLibrary, type Storage } from '../src/library';
import { fit, hit, pinch, sceneFor, world } from '../src/geometry';

function database(path: string) {
  const db = new DatabaseSync(path);
  const storage: Storage = {
    runSync: (sql, ...args) => ({ changes: Number(db.prepare(sql).run(...args).changes) }),
    getAllSync: <T>(sql: string, ...args: (number | string)[]) => db.prepare(sql).all(...args) as T[],
    getFirstSync: <T>(sql: string, ...args: (number | string)[]) => (db.prepare(sql).get(...args) ?? null) as T | null,
    execSync: sql => db.exec(sql),
  };
  return { library: openLibrary(storage), close: () => db.close() };
}

test('desktop templates ⇆ mobile ⇆ desktop, 11 diagram families with real geometry', () => {
  const kinds = new Set();
  for (const item of templates) {
    assert.ok(!/^(editor|templates)\./.test(templateName(item)), item.uid);
    const doc = newMap(templateName(item), item);
    const mobile = decodeMap(JSON.stringify(doc)).document;
    const web = parseDocument(JSON.parse(JSON.stringify(mobile))).document;
    assert.equal(countNodes(web), countNodes(doc));
    assert.equal(web.id, doc.id);
    const sheet = web.sheets[0];
    kinds.add(isFlowchart(sheet) ? 'flow' : isBubbleSheet(sheet) ? 'bubble' : sheet.structure);
    const scene = sceneFor(sheet, web.theme);
    assert.ok(scene.bounds.width > 0);
    assert.equal(scene.layout.boxes.size, countNodes(web), item.uid);
    if (isFlowchart(sheet)) assert.equal(scene.annotations.relationships.length, 5);
    for (const box of scene.layout.boxes.values()) {
      assert.equal(hit(scene.layout, { x: box.x + box.width / 2, y: box.y + box.height / 2 }, 1), box.id, item.uid);
    }
  }
  assert.equal(kinds.size, 11);
});

test('complete edit history and multi-sheet selection survive SQLite close and open', () => {
  const temp = mkdtempSync(join(tmpdir(), 'wmind-test-'));
  const path = join(temp, 'library.db');
  const db = database(path);
  const source = newMap('文档');
  source.extensions.push({ type: 'example', data: '保留' });
  const key = db.library.insert(source);
  const a = db.library.edit(key);
  const { dispatch, undo, redo, setSheet } = a.store.getState();
  const root = source.sheets[0].rootTopic.id;
  dispatch(addChildCommand(root, '子主题'));
  const child = a.store.getState().selection[0];
  dispatch(addSiblingCommand(child, '同级主题'));
  dispatch(renameTopicCommand(child, '中文🙂\n标题'));
  dispatch(toggleCollapseCommand(root));
  const { doc } = a.store.getState();
  assert.equal(sceneFor(doc.sheets[0], doc.theme).layout.boxes.size, 1);
  undo();
  dispatch(removeTopicsCommand([child]));
  assert.equal(countNodes(a.store.getState().doc), 2);
  undo(); redo(); undo();
  dispatch(addSheetCommand({ id: 'other', title: '画布二', structure: 'fishbone' }));
  setSheet('other');
  assert.equal(a.store.getState().save.status, 'saved');
  a.close();
  db.close();
  const reopened = database(path);
  const b = reopened.library.edit(key);
  const after = b.store.getState();
  assert.equal(after.sheetId, 'other');
  assert.equal(after.doc.sheets[0].rootTopic.children.attached[0].title, '中文🙂\n标题');
  assert.equal(after.doc.sheets[1].structure, 'fishbone');
  assert.deepEqual(after.doc.extensions, source.extensions);
  assert.equal(reopened.library.list()[0].nodes, 4);
  b.close();
  reopened.close();
  rmSync(temp, { recursive: true, force: true });
});

test('independent imports and stale sessions cannot overwrite or delete a newer revision', () => {
  const db = database(':memory:');
  const map = newMap('same');
  const k = db.library.insert(map);
  const original = db.library.list()[0];
  const copy = db.library.insert(map);
  assert.notEqual(k, copy);
  const a = db.library.edit(k), b = db.library.edit(k);
  const root = map.sheets[0].rootTopic.id;
  a.store.getState().dispatch(renameTopicCommand(root, '新版本'));
  b.store.getState().dispatch(renameTopicCommand(root, '迟到的版本'));
  assert.equal(b.store.getState().save.status, 'error');
  assert.equal(b.save(), false);
  assert.throws(() => db.library.remove(original));
  assert.equal(db.library.edit(k).store.getState().doc.sheets[0].rootTopic.title, '新版本');
  assert.equal(db.library.edit(copy).store.getState().doc.sheets[0].rootTopic.title, map.sheets[0].rootTopic.title);
  db.close();
});

test('flowchart steps have directed edges; deleting one cleans its edges', () => {
  const doc = newMap('流程', templates.find(t => t.uid === 'flowchart'));
  const store = createEditorStore({ doc });
  const { dispatch } = store.getState();
  dispatch(addFlowNodeCommand('diamond', '下一步', doc.sheets[0].rootTopic.id));
  assert.equal(store.getState().doc.sheets[0].relationships.length, 6);
  dispatch(removeTopicsCommand(store.getState().selection));
  assert.equal(store.getState().doc.sheets[0].relationships.length, 5);
});

test('native picker bytes exercise all seven shared adapter families', async () => {
  const samples: Record<string, Uint8Array> = {
    'test.xmind': zipSync({ 'content.json': strToU8('[{"id":"a","rootTopic":{"title":"计划"}},{"id":"b","rootTopic":{"title":"第二张"}}]') }),
    'test.mm': strToU8('<map><node TEXT="计划"/></map>'),
    'test.mmap': zipSync({ 'Document.xml': strToU8('<Map><OneTopic><Topic><Text PlainText="计划"/></Topic></OneTopic></Map>') }),
    'test.mup': strToU8('{"formatVersion":2,"id":1,"title":"计划","ideas":{"1":{"id":2,"title":"条目"}}}'),
    'test.km': strToU8('{"root":{"data":{"text":"计划"},"children":[]}}'),
    'test.md': strToU8('# 计划\n- 条目'),
    'test.opml': strToU8('<opml version="2.0"><body><outline text="计划" /></body></opml>'),
  };
  for (const [name, bytes] of Object.entries(samples)) {
    const parsed = (await importMap(name, bytes)).document;
    assert.ok(JSON.stringify(parsed).includes('计划'), name);
    if (name.endsWith('.xmind')) assert.equal(parsed.sheets.length, 2);
    const roundtrip = await importMap('copy.wmind', strToU8(JSON.stringify(parsed)));
    assert.equal(countNodes(roundtrip.document), countNodes(parsed));
  }
});

test('invalid or oversized native files fail before library writes', async () => {
  await assert.rejects(importMap('bad.wmind', new Uint8Array(maxBytes + 1)));
  await assert.rejects(importMap('corrupt.wmind', strToU8('{"format":"wmind","sheets":[]}')));
  assert.throws(() => decodeMap(JSON.stringify({ ...newMap('a'), formatVersion: '77.0' })));
  assert.throws(() => decodeMap('['.repeat(500) + ']'.repeat(500)));
  assert.equal(fileName('../../中文/标题', 'wmind'), '______中文_标题.wmind');
});

test('zoom keeps the point beneath the moving fingers fixed', () => {
  const view = fit({ x: -200, y: -180, width: 800, height: 700 }, { width: 390, height: 710 });
  const anchor = world(view, { x: 92, y: 138 });
  const focal = { x: 105, y: 180 };
  const next = pinch(anchor, focal, 12, 0.1);
  assert.equal(next.zoom, 6);
  assert.ok(Math.abs(world(next, focal).x - anchor.x) < 1e-6);
  assert.ok(Math.abs(world(next, focal).y - anchor.y) < 1e-6);
});

test('1000-node mixed text and image workload: parse, layout, hit-test, edit, reflow', t => {
  const doc = newMap('压力原型');
  const queue = [doc.sheets[0].rootTopic];
  for (let i = 1; i < 1000; i++) {
    const item = createTopic({ title: '主题 ' + i + (i % 9 ? '' : ' 中文与 English 混合文字'.repeat(6)) });
    if (i % 20 === 0) item.image = { src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=', width: 68, height: 46 };
    queue[Math.floor((i - 1) / 6)].children.attached.push(item);
    queue.push(item);
  }
  const start = performance.now();
  const store = createEditorStore({ doc: decodeMap(JSON.stringify(doc)).document });
  const view = () => sceneFor(store.getState().doc.sheets[0], store.getState().doc.theme);
  const first = view();
  const laidOut = performance.now();
  assert.equal(first.layout.boxes.size, 1000);
  for (const b of first.layout.boxes.values()) assert.equal(hit(first.layout, { x: b.x + b.width / 2, y: b.y + b.height / 2 }, 1), b.id);
  const beforeEdit = performance.now();
  store.getState().dispatch(renameTopicCommand(queue[995].id, '修改后的节点'));
  assert.equal(view().layout.boxes.size, 1000);
  t.diagnostic('Node only, not device frame times: parse/layout ' + Math.round(laidOut - start) + 'ms; edit/reflow ' +
    Math.round(performance.now() - beforeEdit) + 'ms');
});

test('library actions use the selected local revision, never a duplicate title or a changed row', () => {
  const { library, close } = database(':memory:');
  try {
    const doc = newMap('Same');
    doc.sheets[0].rootTopic.content = { attachments: [{ id: 'f', name: 'notes.txt', data: 'YQ==', kind: 'file', bytes: 1 }] };
    const first = library.insert(doc);
    const second = library.insert(doc);
    const entry = library.list().find(row => row.key === first)!;
    library.rename(entry, '   ');
    library.rename(entry, ' Same ');
    assert.equal(library.snapshot(entry).title, 'Same');
    library.rename(entry, ' Revised ');
    const updated = library.list().find(row => row.key === first)!;
    assert.equal(updated.rev, entry.rev + 1);
    const snapshot = library.snapshot(updated);
    assert.equal(snapshot.title, 'Revised');
    assert.equal(snapshot.sheets[0].rootTopic.title, 'Revised');
    assert.deepEqual(snapshot.sheets[0].rootTopic.content, doc.sheets[0].rootTopic.content);
    assert.equal(library.list().find(row => row.key === second)!.title, 'Same');
    assert.throws(() => library.rename(entry, 'stale'), /conflict/);
    assert.throws(() => library.snapshot(entry), /conflict/);
    assert.throws(() => library.remove(entry), /conflict/);
    const flow = newMap('Plan', templates.find(v => v.uid === 'flowchart'));
    const key = library.insert(flow);
    library.rename(library.list().find(row => row.key === key)!, 'Flow');
    const next = library.snapshot(library.list().find(row => row.key === key)!);
    assert.equal(next.title, 'Flow');
    assert.equal(next.sheets[0].rootTopic.title, flow.sheets[0].rootTopic.title);
  } finally { close(); }
});

test('recent map previews read the requested revision and skip oversized or broken bodies', () => {
  const { library, close } = database(':memory:');
  try {
    const doc = newMap('Actual canvas', templates.find(item => item.uid === 'flowchart'));
    const key = library.insert(doc);
    const initial = library.list()[0];
    const sample = library.preview(initial);
    assert.equal(sample?.title, 'Actual canvas');
    assert.equal(sceneFor(sample!.sheets[0], sample!.theme).annotations.relationships.length, 5);

    library.rename(initial, 'Edited title');
    const revised = library.list()[0];
    assert.equal(library.preview(initial), null);
    assert.equal(library.preview(revised)?.title, 'Edited title');
    library.db.runSync('UPDATE maps SET body=? WHERE key=?', 'broken', key);
    assert.equal(library.preview(revised), null);

    // A valid file with heavy attached content remains openable but not a home thumbnail.
    doc.extensions.push({ type: 'notes', data: '中'.repeat(400 * 1024) });
    const heavyKey = library.insert(doc);
    const heavy = library.list().find(item => item.key === heavyKey)!;
    assert.equal(library.preview(heavy), null);
    assert.equal(library.snapshot(heavy).title, 'Actual canvas');

    const wide = newMap('Many nodes');
    wide.sheets[0].rootTopic.children.attached.push(
      ...Array.from({ length: 300 }, (_, i) => createTopic({ title: String(i) })),
    );
    const wideKey = library.insert(wide);
    assert.equal(library.preview(library.list().find(item => item.key === wideKey)!), null);
    assert.equal(library.edit(wideKey).store.getState().doc.title, 'Many nodes');
  } finally { close(); }
});
