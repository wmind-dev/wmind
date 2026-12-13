import { describe, expect, it } from 'vitest';
import { buildExportContext, DEFAULT_EXPORT_OPTIONS } from '../export/context';
import { buildExportSvg } from '../export/svg';
import { resolveDrop } from '../interaction/drop-target';
import { layoutAnnotations } from '../layout/annotations';
import { layoutMindmap } from '../layout/mindmap';
import { createDocument } from '../model/create';
import { createFlowchartSheet, isFlowchart } from '../model/flowchart';
import { parseDocument } from '../model/validate';
import { createEditorStore } from '../store/editor-store';
import { addRelationshipCommand, removeAnnotationCommand, renameAnnotationCommand, updateRelationshipStyleCommand } from './annotation';
import { changeTitleCommand } from './document';
import { addFlowNodeCommand } from './flowchart';
import { copySheetCommand } from './sheet';
import { addChildCommand, addSiblingCommand, moveFloatingTopicsCommand, pasteTopicsCommand, removeTopicsCommand } from './topic';

function fixture() {
  const doc = createDocument();
  const sheet = createFlowchartSheet('流程', {
    start: '开始', end: '结束', process: '审核', decision: '通过？', revise: '修改', yes: '是', no: '否',
  });
  doc.sheets = [sheet];
  const store = createEditorStore({ doc });
  const current = () => store.getState().doc.sheets[0]!;
  return { doc, sheet, current, store, dispatch: store.getState().dispatch };
}

describe('流程图', () => {
  it('保存并重新解析后仍是有向图：分支、汇合、回路、形状、锚点和标签都能导出', () => {
    const { doc, sheet } = fixture();
    const parsed = parseDocument(JSON.parse(JSON.stringify(doc)));
    const reopened = parsed.document.sheets[0]!;
    expect(isFlowchart(reopened)).toBe(true);
    expect(reopened.relationships).toEqual(sheet.relationships);
    expect(reopened.floatingTopics.map(t => t.position)).toEqual(sheet.floatingTopics.map(t => t.position));
    const [process, decision, revise, end] = reopened.floatingTopics;
    expect(reopened.relationships.filter(edge => edge.end1Id === decision!.id).map(e => [e.title, e.end2Id]))
      .toEqual([['是', end!.id], ['否', revise!.id]]);
    expect(reopened.relationships.filter(edge => edge.end2Id === process!.id).map(e => e.end1Id))
      .toEqual([reopened.rootTopic.id, revise!.id]);
    const layout = layoutMindmap({ sheet: reopened, theme: doc.theme });
    expect(layout.edges).toHaveLength(0);
    expect(layout.boxes.size).toBe(5);
    const annotations = layoutAnnotations(reopened, layout, doc.theme);
    expect(annotations.relationships).toHaveLength(5);
    expect(annotations.relationships.every(r => r.lineEnd === 'arrow')).toBe(true);
    const svg = buildExportSvg(buildExportContext(parsed.document, reopened.id, DEFAULT_EXPORT_OPTIONS));
    for (const label of ['开始', '修改', '是', '否', '结束']) expect(svg).toContain(label);
    expect(svg).toContain(annotations.relationships[4]!.path);
  });

  it('自由拖动到另一个节点也不会挂接成子树，斜线在菱形边缘相交', () => {
    const { doc, sheet, current, dispatch } = fixture();
    const decision = sheet.floatingTopics[1]!, revise = sheet.floatingTopics[2]!;
    const layout = layoutMindmap({ sheet, theme: doc.theme });
    const target = layout.boxes.get(decision.id)!;
    expect(resolveDrop(layout.boxes, sheet, [revise.id], target)?.mode).toBe('reposition');
    dispatch(moveFloatingTopicsCommand([{ id: revise.id, position: { x: 300, y: 400 } }]));
    const moved = layoutMindmap({ sheet: current(), theme: doc.theme });
    const box = moved.boxes.get(decision.id)!;
    const p = layoutAnnotations(current(), moved, doc.theme).relationships[3]!.from;
    expect(Math.abs((p.x - box.x) * 2 / box.width - 1) + Math.abs((p.y - box.y) * 2 / box.height - 1)).toBeCloseTo(1);
  });

  it('移动起点、批量移动及重新选锚不改其他节点相对位置，删除清理边并可撤销', () => {
    const { sheet, store, current, dispatch } = fixture();
    const id = sheet.rootTopic.id;
    const first = sheet.floatingTopics[0]!.id;
    dispatch(moveFloatingTopicsCommand([{ id, position: { x: 30, y: 10 } }, { id: first, position: { x: 30, y: 128 } }]));
    expect(current().floatingTopics[0]!.position).toEqual({ x: 0, y: 118 });
    expect(current().floatingTopics[1]!.position).toEqual({ x: -30, y: 256 });
    dispatch(removeTopicsCommand([id]));
    expect(current().rootTopic.id).toBe(first);
    expect(current().rootTopic.position).toBeUndefined();
    expect(current().floatingTopics[0]!.position).toEqual({ x: -30, y: 138 });
    expect(current().relationships).toHaveLength(4);
    store.getState().undo();
    expect(current().rootTopic.id).toBe(id);
    expect(current().relationships).toHaveLength(5);
    store.getState().redo();
    expect(current().rootTopic.id).toBe(first);
  });

  it('插入、Tab、Enter 均产生独立节点，连线可改方向、标注、删除和撤销', () => {
    const { sheet, current, dispatch, store } = fixture();
    const end = sheet.floatingTopics.at(-1)!.id;
    dispatch(addFlowNodeCommand('diamond', '重试？', end));
    const check = current().floatingTopics.at(-1)!;
    expect(check.style?.shape).toBe('diamond');
    expect(current().relationships.at(-1)).toMatchObject({ end1Id: end, end2Id: check.id });
    store.getState().undo();
    expect(current().relationships).toHaveLength(5);
    expect(current().floatingTopics).toHaveLength(4);
    store.getState().redo();
    dispatch(addChildCommand(check.id));
    dispatch(addSiblingCommand(check.id));
    expect(current().relationships).toHaveLength(7);
    expect(current().floatingTopics).toHaveLength(7);
    expect(current().floatingTopics.every(t => t.children.attached.length === 0)).toBe(true);
    dispatch(addRelationshipCommand({ fromId: check.id, toId: sheet.rootTopic.id }));
    const edge = current().relationships.at(-1)!;
    expect(edge.style?.lineEnd).toBe('arrow');
    dispatch(renameAnnotationCommand('relationship', edge.id, '重新开始'));
    dispatch(updateRelationshipStyleCommand(edge.id, { lineStart: 'arrow', lineEnd: 'none' }));
    const parsed = parseDocument(JSON.parse(JSON.stringify(store.getState().doc)));
    expect(parsed.document.sheets[0]!.relationships.at(-1)).toMatchObject({ title: '重新开始', style: { lineStart: 'arrow', lineEnd: 'none' } });
    dispatch(removeAnnotationCommand('relationship', edge.id));
    expect(current().relationships).toHaveLength(7);
    store.getState().undo();
    expect(current().relationships).toHaveLength(8);
    dispatch(removeTopicsCommand([check.id]));
    expect(current().relationships).toHaveLength(5);
  });

  it('粘贴到流程起点和后继时不混入子树，导图的父子关系转成有向边', () => {
    const { sheet, current, dispatch } = fixture();
    const sample = createDocument().sheets[0]!.rootTopic;
    sample.children.attached.push(createDocument().sheets[0]!.rootTopic);
    dispatch(pasteTopicsCommand(sheet.rootTopic.id, [sample]));
    expect(current().rootTopic.children.attached).toHaveLength(0);
    expect(current().floatingTopics).toHaveLength(6);
    const [parent, child] = current().floatingTopics.slice(-2);
    expect(current().relationships.at(-1)).toMatchObject({ end1Id: parent!.id, end2Id: child!.id });
    dispatch(pasteTopicsCommand(parent!.id, [sheet.floatingTopics[1]!]));
    expect(current().floatingTopics.at(-1)!.style?.shape).toBe('diamond');
    expect(current().floatingTopics).toHaveLength(7);
  });

  it('文档标题与流程起点独立，复制时保留模式、重建端点 id；不识别未来版本', () => {
    const { sheet, current, dispatch, store } = fixture();
    dispatch(changeTitleCommand('文档'));
    expect(current().rootTopic.title).toBe('开始');
    dispatch(copySheetCommand(sheet, 'copy', '副本', sheet.id));
    const copy = store.getState().doc.sheets[1]!;
    expect(isFlowchart(copy)).toBe(true);
    expect(copy.relationships[0]!.end1Id).toBe(copy.rootTopic.id);
    expect(copy.relationships[0]!.end2Id).toBe(copy.floatingTopics[0]!.id);
    expect(copy.rootTopic.id).not.toBe(sheet.rootTopic.id);
    expect(isFlowchart({ ...sheet, extensions: [{ type: 'wmind.flowchart', version: 2 }] })).toBe(false);
  });
});
