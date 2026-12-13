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
