import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDocument, createTopic } from '@/editor/model/create';
import { parseDocument } from '@/editor/model/validate';
import { changeTopicShapeCommand, resetStyleCommand, updateStyleCommand } from '@/editor/commands/style';
import { createEditorStore } from '@/editor/store/editor-store';
import { addSheetCommand } from '@/editor/commands/sheet';
import { sceneFor } from '../src/geometry';
import { shared, editorStrings } from '../src/editorStrings';

function setup() {
  const doc = createDocument({ title:'Test' });
  const root = doc.sheets[0].rootTopic;
  const a = createTopic({ title: 'A' }), b = createTopic({ title: 'B' });
  root.children.attached.push(a,b);
  const store = createEditorStore({ doc });
  const current = () => store.getState().doc.sheets[0];
  const scene = () => sceneFor(current(), store.getState().doc.theme);
  const desktop = () => parseDocument(JSON.parse(JSON.stringify(store.getState().doc))).document.sheets[0];
  return { store, current, scene, desktop, root, a, b, ...store.getState() };
}

test('formatting persists through desktop parsing and retains sheet-specific shape inheritance', () => {
  const { a, b, root, scene, desktop, dispatch, undo, redo, store } = setup();
  dispatch(addSheetCommand({ id:'other', title:'Other' }));
  dispatch(updateStyleCommand([a.id,b.id], { shape:'hexagon', textDecoration:'underline', fontWeight:700, textColor:'#123456',
    borderStyle:'dot', lineColor:'#789ABC', lineWidth:3, lineStyle:'elbow', lineEnd:'arrow' }));
  assert.equal(scene().layout.styles.get(b.id)?.textDecoration,'underline');
  assert.equal(scene().layout.edges.find(edge => edge.childId === a.id)?.lineWidth,3);
  dispatch(changeTopicShapeCommand('ellipse'));
  for (const id of [root.id,a.id,b.id]) assert.equal(scene().layout.styles.get(id)?.shape,'ellipse');
  assert.equal(store.getState().doc.sheets[1].topicShape,undefined);
  undo(); assert.equal(scene().layout.styles.get(a.id)?.shape,'hexagon');
  redo(); assert.equal(desktop().topicShape,'ellipse');
  assert.equal(desktop().rootTopic.children.attached[0].style?.textColor,'#123456');
  dispatch(resetStyleCommand([a.id,b.id]));
  assert.deepEqual(desktop().rootTopic.children.attached[1].style, {});
});

test('native actions and desktop panel labels are available in both languages', () => {
  for (const lang of ['zh','en'] as const) {
    for (const text of Object.values(editorStrings[lang])) assert.ok(text.trim());
    for (const key of ['panel.style.textSection','panel.style.branchSection','panel.shapes.none','content.note','content.error.invalid-link','flow.rect']) {
      assert.notEqual(shared(lang,key),key);
    }
  }
});
import { updateContentCommand } from '@/editor/commands/content';
import { toggleMarkerCommand } from '@/editor/commands/marker';
import { attachment, attachmentBytes, embeddedImage, externalHref, fileLimit, localRaster, markerVisual,
  noteText, parseLabels, safeName, validTask } from '../src/editorContent';

test('native insert: notes, links, tasks, labels, markers, original attachment bytes and raster round-trip', () => {
  const { a, b, dispatch, scene, desktop, undo, redo } = setup();
  const bytes = new Uint8Array([0,127,255,1]);
  const file = attachment('文档.data', bytes);
  const image = embeddedImage(new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=','base64')),1,1);
  const notes = {plain:noteText({plain:'', html:'<p>内容<br/>A &amp; B</p><script>test</script>'}), html:''};
  assert.equal(notes.plain,'内容\nA & B');
  const task = validTask('25',2,'Will','2024-02-29','2024-03-05');
  dispatch(updateContentCommand([a.id], { notes, image, labels:parseLabels(' A, B， A \n C'), href:'xmind:#' + b.id,
    content:{todo:false,task,attachments:[file],sticker:'heart',illustration:'idea'} }));
  dispatch(toggleMarkerCommand([a.id,b.id], 'task-half'));
  dispatch(updateContentCommand([a.id], {content:{todo:true}})); undo();
  assert.equal(desktop().rootTopic.children.attached[0].content?.todo,false);
  redo();
  const copy = desktop().rootTopic.children.attached[0];
  assert.deepEqual(copy.notes,notes);
  assert.deepEqual(copy.labels,['A','B','C']);
  assert.deepEqual(attachmentBytes(copy.content!.attachments![0]),bytes);
  assert.deepEqual(copy.content?.task, task);
  assert.equal(copy.content?.todo,true);
  assert.equal(copy.href,'xmind:#' + b.id);
  assert.equal(localRaster(copy.image!.src)?.format, 'png');
  assert.equal(markerVisual(copy.markers[0].markerId).symbol,'◑');
  const detail = scene().layout.sizes.get(a.id)?.details;
  assert.equal(detail?.badges.length,3);
  assert.equal(detail?.entry?.kind,'more');
  assert.equal(detail?.media.length,2);
  assert.equal(detail?.todo,true);
});

test('content guards reject malformed inputs before touching history', () => {
  const { a, dispatch, store } = setup();
  for (const url of ['javascript:alert(1)','file:///x','content://docs','data:image/png;base64,AAA','xmind:#missing']) {
    assert.throws(() => externalHref(url));
    assert.equal(localRaster(url),undefined);
  }
  assert.equal(externalHref('https://example.com/中文'),'https://example.com/中文');
  assert.throws(() => validTask('23',1,'','2023-02-29',''));
  assert.throws(() => validTask('110',1,'','',''));
  assert.throws(() => validTask('99',1,'','2024-12-02','2024-12-01'));
  assert.throws(() => parseLabels(Array.from({length:31},(_,i) => i).join(',')));
  assert.throws(() => attachment('../dir',new Uint8Array(0)));
  assert.throws(() => attachment('file',new Uint8Array(fileLimit+1)));
  assert.equal(safeName('../.secret/../../foo').includes('/'),false);
  assert.throws(() => embeddedImage(new Uint8Array(20),1,1));
  assert.throws(() => embeddedImage(new Uint8Array(20),6000,2000));
  assert.throws(() => dispatch(updateContentCommand([a.id],{ href:'file:///x' })));
  assert.throws(() => dispatch(updateContentCommand([a.id],{notes:{plain:'x'.repeat(8*1024*1024),html:''}})));
  assert.equal(store.getState().past.length,0);
});
