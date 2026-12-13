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

import { addBoundaryCommand, addRelationshipCommand, addSummaryCommand, removeAnnotationCommand, renameAnnotationCommand,
  summaryTarget, updateRelationshipStyleCommand } from '@/editor/commands/annotation';
import { addChildCommand, addFloatingTopicCommand, removeTopicsCommand } from '@/editor/commands/topic';
import { center, dropCommand, selectionBox, touchAt, viewportOnResize } from '../src/editorInteraction';
import { world } from '../src/geometry';
import { topicContentGeometry } from '@/editor/layout/topic-content';
import { layoutFor } from '../src/appearance';

test('tap targets use the painted geometry of image, to-do, entry, boundary, summary and line', () => {
  const { a,b,dispatch,scene,current,desktop,store,undo,redo } = setup();
  dispatch(updateContentCommand([a.id],{content:{todo:false}, notes:{plain:'test',html:''}, image:{src:'file:///no',width:50,height:50}}));
  const view = scene(), box = view.layout.boxes.get(a.id)!, size = view.layout.sizes.get(a.id)!;
  const g = topicContentGeometry(box,view.layout.styles.get(a.id)!,size.lines,size.image,size.markers,size.details);
  assert.equal(touchAt(view,center(g.todoRect!),1)?.kind,'todo');
  assert.equal(touchAt(view,center(g.entryRect!),1)?.kind,'entry');
  assert.equal(touchAt(view,{x:g.imageX+25,y:g.imageY+25},1)?.kind,'image');
  dispatch(addBoundaryCommand({range:[a.id,b.id],title:'group'}));
  const boundary = scene().annotations.boundaries[0].rect;
  assert.equal(touchAt(scene(),{x:boundary.x, y:boundary.y+20},1)?.kind,'boundary');
  dispatch(addChildCommand(a.id,'A.child'));
  const ids = [store.getState().selection[0],b.id];
  const target = summaryTarget(current(),ids)!;
  assert.deepEqual(target.range,ids);
  assert.equal(target.topicId,current().rootTopic.id);
  dispatch(addSummaryCommand({...target,title:'Group'}));
  const id = current().summaries[0].id;
  dispatch(addSummaryCommand({...target,range:ids.slice().reverse(),title:'Ignored'}));
  assert.equal(current().summaries.length,1);
  const rect = selectionBox(scene(),id)!;
  assert.deepEqual(touchAt(scene(),center(rect),1),{id,kind:'summary'});
  dispatch(renameAnnotationCommand('summary',id,''));
  assert.equal(desktop().summaries[0].title,'');
  assert.equal(desktop().rootTopic.summaries[0].title,'');
  assert.equal(touchAt(scene(),center(selectionBox(scene(),id)!),1)?.id,id);
  dispatch(addRelationshipCommand({fromId:b.id,toId:id}));
  const line = current().relationships[0].id;
  dispatch(updateRelationshipStyleCommand(line,{lineColor:'#123456',lineWidth:4,lineStart:'dot',lineEnd:'arrow'}));
  const rel = scene().annotations.relationships[0];
  assert.equal(rel.lineStart,'dot'); assert.equal(rel.lineEnd,'arrow');
  assert.equal(desktop().relationships[0].style?.lineColor,'#123456');
  assert.equal(touchAt(scene(),rel.label,2)?.id,line);
  dispatch(renameAnnotationCommand('relationship',line,'Hi'));
  const pos = scene().annotations.relationships[0].label;
  assert.equal(touchAt(scene(),{x:pos.x,y:pos.y-10},2)?.id,line);
  store.getState().select([id,a.id]);
  dispatch(removeTopicsCommand([id,a.id]));
  assert.equal(current().relationships.length,0);
  assert.equal(current().summaries.length,0);
  undo(); assert.equal(current().relationships.length,1);
  assert.deepEqual(store.getState().selection,[id,a.id]);
  redo(); undo();
  dispatch(removeAnnotationCommand('boundary',current().boundaries[0].id));
  assert.equal(current().boundaries.length,0);
});

test('selected anchor governs cancellation; reparent, detach and position are atomic', () => {
  const { a,b,root,dispatch,scene,current,store,undo } = setup();
  const before = scene();
  const anchor = center(before.layout.boxes.get(b.id)!);
  const drag = { anchor:b.id, point:anchor,delta:{x:0,y:0},zoom:2 };
  assert.equal(dropCommand(before,current(),[a.id,b.id],drag),undefined);
  assert.equal(dropCommand(before,current(),[root.id,b.id],drag),undefined);
  const cmd = dropCommand(before,current(),[b.id],{...drag,point:center(before.layout.boxes.get(a.id)!)});
  dispatch(cmd!);
  assert.equal(current().rootTopic.children.attached[0].children.attached[0].id,b.id);
  assert.equal(dropCommand(scene(),current(),[a.id],{...drag,anchor:a.id,point:center(scene().layout.boxes.get(b.id)!)}),undefined);
  undo(); assert.equal(current().rootTopic.children.attached.length,2);
  const moved = { ...drag, point:{x:2000,y:1900}, delta:{x:1000,y:1200} };
  dispatch(dropCommand(scene(),current(),[b.id],moved)!);
  assert.equal(current().floatingTopics[0].id,b.id);
  const old = current().floatingTopics[0].position!;
  dispatch(dropCommand(scene(),current(),[b.id],moved)!);
  assert.equal(current().floatingTopics[0].position!.x,old.x+1000);
  undo(); undo();
  dispatch(addFloatingTopicCommand('floating'));
  assert.ok(scene().layout.boxes.has(store.getState().selection[0]));
});

test('fold, landscape and tablet geometry preserve world centre, edits and selection', () => {
  const { store,a,dispatch,scene,undo } = setup();
  store.getState().select([a.id]);
  dispatch(updateStyleCommand([a.id],{fontSize:24}));
  const view = {x:32,y:77,zoom:1.2};
  const prev = {width:320,height:700};
  const original = world(view,{x:160,y:350});
  for (const [width,height] of [[300,800],[730,380],[1024,768],[768,1024],[400,640],[1600,900]]) {
    const next = layoutFor({width,height,fontScale:1});
    const moved = viewportOnResize(view,prev,next);
    assert.deepEqual(world(moved,{x:width/2,y:height/2}),original);
    assert.equal(moved.zoom,view.zoom);
    assert.equal(scene().layout.styles.get(a.id)?.fontSize,24);
    assert.deepEqual(store.getState().selection,[a.id]);
  }
  undo(); assert.notEqual(scene().layout.styles.get(a.id)?.fontSize,24);
});

import { addSiblingCommand } from '@/editor/commands/topic';
test('floating descendants keep their actual parent on add sibling and delete, with references intact on undo', () => {
  const { dispatch,store,current,undo,a } = setup();
  dispatch(addFloatingTopicCommand('Floating'));
  const id = store.getState().selection[0];
  dispatch(addChildCommand(id,'Child'));
  const child = store.getState().selection[0];
  dispatch(addRelationshipCommand({fromId:child,toId:a.id}));
  dispatch(removeTopicsCommand([child]));
  assert.equal(current().floatingTopics[0].children.attached.length,0);
  assert.equal(current().relationships.length,0);
  undo();
  assert.equal(current().relationships.length,1);
  dispatch(addSiblingCommand(child,'Sibling'));
  assert.equal(current().floatingTopics.length,1);
  assert.deepEqual(current().floatingTopics[0].children.attached.map(t => t.title),['Child','Sibling']);
});

import { copyBranches, pasteBranches } from '../src/editorClipboard';
import { DatabaseSync } from 'node:sqlite';
import { openLibrary, type Storage } from '../src/library';
import { renameTopicCommand } from '@/editor/commands/topic';

test('branch clipboard snapshots once, remaps internal annotations, and reopens SQLite on desktop', () => {
  const db = new DatabaseSync(':memory:');
  const storage: Storage = {
    runSync:(sql,...args) => ({changes:Number(db.prepare(sql).run(...args).changes)}),
    getAllSync:<T>(sql:string,...args:(string|number)[]) => db.prepare(sql).all(...args) as T[],
    getFirstSync:<T>(sql:string,...args:(string|number)[]) => (db.prepare(sql).get(...args) ?? null) as T|null,
    execSync: sql => db.exec(sql),
  };
  const {doc,a,b,root} = setup();
  const library = openLibrary(storage);
  const key = library.insert(doc);
  const {store,close} = library.edit(key);
  const sheet = () => store.getState().doc.sheets[0];
  const { dispatch, undo, redo } = store.getState();
  dispatch(addChildCommand(a.id,'inner'));
  const child = store.getState().selection[0];
  dispatch(updateContentCommand([a.id],{notes:{plain:'important',html:''},href:'xmind:#'+child,
    content:{todo:true,attachments:[attachment('a.bin',new Uint8Array([1,2,3]))]}}));
  dispatch(updateStyleCommand([a.id],{shape:'diamond',textColor:'#EC3100'}));
  dispatch(addSummaryCommand({topicId:root.id,range:[a.id,b.id],title:'S'}));
  dispatch(addBoundaryCommand({range:[a.id,b.id],title:'B'}));
  dispatch(addRelationshipCommand({fromId:a.id,toId:sheet().summaries[0].id}));
  assert.equal(copyBranches(sheet(),[a.id,sheet().summaries[0].id]),undefined);
  const copy = copyBranches(sheet(),[a.id,child,b.id])!;
  dispatch(renameTopicCommand(a.id,'Changed'));
  dispatch(pasteBranches(root.id,copy));
  assert.equal(sheet().rootTopic.children.attached.length,4);
  undo(); assert.equal(sheet().rootTopic.children.attached.length,2);
  redo(); assert.equal(store.getState().save.status,'saved');
  close();
  const loaded = library.edit(key);
  const saved = parseDocument(JSON.parse(JSON.stringify(loaded.store.getState().doc))).document.sheets[0];
  const pasted = saved.rootTopic.children.attached[2];
  assert.equal(pasted.title,'A');
  assert.notEqual(pasted.id,a.id);
  assert.equal(pasted.style?.shape,'diamond');
  assert.equal(pasted.href,'xmind:#'+pasted.children.attached[0].id);
  assert.equal(pasted.notes.plain,'important');
  assert.equal(pasted.content?.todo,true);
  assert.deepEqual(attachmentBytes(pasted.content!.attachments![0]),new Uint8Array([1,2,3]));
  assert.equal(saved.summaries.length,2);
  assert.equal(saved.summaries[1].range[0],pasted.id);
  assert.equal(saved.rootTopic.summaries[1].id,saved.summaries[1].id);
  assert.equal(saved.relationships[1].end2Id,saved.summaries[1].id);
  assert.equal(saved.boundaries[1].range[0],pasted.id);
  loaded.close();
  db.close();
});
