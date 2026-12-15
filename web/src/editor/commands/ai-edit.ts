import { original, produce } from 'immer';
import { isFlowchart } from '../model/flowchart';
import { findTopic } from '../model/traverse';
import type { Topic, WmindDocument } from '../model/types';
import { addChildCommand, moveTopicCommand, removeTopicsCommand, renameTopicCommand } from './topic';
import { defineCommand, type CommandContext } from './types';

const MAX_NODES = 160;
const MAX_OPS = 24;
const MAX_DEPTH = 48;
const MAX_ADDITIONS = 20;

export type AIEditOperation =
  | { op: 'add'; parent: string; title: string; ref?: string }
  | { op: 'rename'; id: string; title: string }
  | { op: 'move'; id: string; parent: string; index?: number }
  | { op: 'delete'; id: string };

type Node = { id: string; parent: string | null; title: string };
export type AIEditContext = { sheetId: string; selectedIds: string[]; nodes: Node[]; truncated: boolean };
export type AIEditSnapshot = { doc: WmindDocument; revision: number; context: AIEditContext };

export class AIEditRejected extends Error {
  constructor(readonly code: 'invalid' | 'scope' | 'conflict' | 'confirmation' | 'unsupported' | 'limit') {
    super('AI edit rejected: ' + code);
  }
}
function need(ok: unknown, code: AIEditRejected['code'] = 'invalid'): asserts ok {
  if (!ok) throw new AIEditRejected(code);
}

export function captureAIEdit(doc: WmindDocument, sheetId: string, selection: readonly string[], revision: number): AIEditSnapshot {
  const sheet = doc.sheets.find(sheet => sheet.id === sheetId);
  need(sheet && !isFlowchart(sheet), 'unsupported');
  const selected = new Set(selection);
  const inCanvas = new Set<string>();
  const nodes: Node[] = [];
  let truncated = false;
  const stack = [{ topic: sheet.rootTopic, parent: null as string | null, inside: selected.size === 0 }];
  while (stack.length) {
    const { topic, parent, inside } = stack.pop()!;
    need(!inCanvas.has(topic.id), 'scope');
    inCanvas.add(topic.id);
    const include = inside || selected.has(topic.id);
    if (include && nodes.length < MAX_NODES) nodes.push({ id: topic.id, parent,
      title: topic.titleFormat === 'rich' ? '' : [...topic.title].slice(0, 160).join('') });
    else if (include) truncated = true;
    for (let i = topic.children.attached.length - 1; i >= 0; i--)
      stack.push({ topic: topic.children.attached[i], parent: topic.id, inside: include });
  }
  need(selection.every(id => inCanvas.has(id)), 'scope');
  const allowed = new Set(nodes.map(n => n.id));
  for (const node of nodes) if (node.parent && !allowed.has(node.parent)) node.parent = null;
  return { doc, revision, context: { sheetId, selectedIds: [...selected], nodes, truncated } };
}

const record = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && Object.getPrototypeOf(v) === Object.prototype;
const id = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 200 && !/[\x00-\x20]/.test(v);
const ref = (v: unknown): v is string => typeof v === 'string' && /^@[1-9][0-9]?$/.test(v);
const plain = (v: unknown): v is string => typeof v === 'string' && v === v.trim() && v.length > 0 && [...v].length <= 160 &&
  !/[<>`\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]|\b(?:https?|ftp|javascript|data|file|content|mailto):|\/\/|\bwww\./i.test(v);
const only = (item: Record<string, unknown>, keys: string[]) => Object.keys(item).every(key => keys.includes(key));
export function parseAIEdit(value: unknown): AIEditOperation[] {
  need(record(value) && only(value, ['operations']) && Array.isArray(value.operations));
  need(value.operations.length <= MAX_OPS, 'limit');
  return Array.from(value.operations, (item: unknown) => {
    need(record(item));
    if (item.op === 'add') {
      need(only(item, ['op', 'parent', 'title', 'ref']) && id(item.parent) && plain(item.title) &&
        (item.ref === undefined || ref(item.ref)));
      return { op: 'add', parent: item.parent, title: item.title, ref: item.ref };
    }
    if (item.op === 'rename') {
      need(only(item, ['op', 'id', 'title']) && id(item.id) && plain(item.title));
      return { op: 'rename', id: item.id, title: item.title };
    }
    if (item.op === 'move') {
      need(only(item, ['op', 'id', 'parent', 'index']) && id(item.id) && id(item.parent));
      const { index } = item;
      need(index === undefined || typeof index === 'number' && Number.isSafeInteger(index) && index >= 0);
      return { op: 'move', id: item.id, parent: item.parent, index };
    }
    need(item.op === 'delete' && only(item, ['op', 'id']) && id(item.id));
    return { op: 'delete', id: item.id };
  });
}

export function prepareAIEdit(snapshot: AIEditSnapshot, payload: unknown) {
  const { doc, revision, context } = snapshot;
  const operations = parseAIEdit(payload);
  const counts = { add: 0, rename: 0, move: 0, delete: 0 };
  for (const operation of operations) counts[operation.op]++;
  need(counts.add <= MAX_ADDITIONS, 'limit');

  function mutate(draft: WmindDocument, ctx: CommandContext, stats?: { deletedTopics: number }) {
    const allowed = new Set(context.nodes.map(n => n.id));
    const refs = new Map<string, string>();
    const active = (key: string) => {
      const actual = refs.get(key) ?? key;
      need(allowed.has(actual), 'scope');
      const found = findTopic(draft, actual);
      need(found && found.sheet.id === context.sheetId && !found.isFloating, 'scope');
      return found;
    };
    const shape = (topic: Topic, check?: (topic: Topic) => void) => {
      let height = 0;
      const pending = [{ topic, depth: 0 }];
      while (pending.length) {
        const { topic, depth } = pending.pop()!;
        height = Math.max(height, depth);
        need(depth < MAX_DEPTH, 'limit');
        check?.(topic);
        for (const child of [...topic.children.attached, ...topic.children.detached])
          pending.push({ topic: child, depth: depth + 1 });
      }
      return height;
    };
    function depthOf(found: ReturnType<typeof active>) {
      let parent = found.parent;
      let depth = 0;
      while (parent) {
        need(++depth <= MAX_DEPTH, 'limit');
        const next = findTopic(draft, parent.id);
        need(next && next.sheet.id === context.sheetId, 'scope');
        parent = next.parent;
      }
      return depth;
    }
    for (const operation of operations) {
      if (operation.op === 'add') {
        const parent = active(operation.parent);
        need(depthOf(parent) < MAX_DEPTH, 'limit');
        need(!operation.ref || !refs.has(operation.ref) && !allowed.has(operation.ref));
        const newId = ctx.nextId();
        need(id(newId) && !findTopic(draft, newId), 'conflict');
        addChildCommand(parent.topic.id, operation.title).apply(draft, { ...ctx, nextId: () => newId });
        if (operation.ref) refs.set(operation.ref, newId);
        allowed.add(newId);
        continue;
      }
      const found = active(operation.id);
      if (operation.op === 'rename') {
        need(found.topic.titleFormat === 'plain', 'scope');
        renameTopicCommand(found.topic.id, operation.title).apply(draft, ctx);
        continue;
      }
      need(found.parent, 'scope');
      if (operation.op === 'delete') {
        shape(found.topic, topic => {
          need(allowed.delete(topic.id), 'scope');
          if (stats) stats.deletedTopics++;
        });
        removeTopicsCommand([found.topic.id]).apply(draft, ctx);
      } else {
        const target = active(operation.parent);
        const height = shape(found.topic, topic => need(topic.id !== target.topic.id && allowed.has(topic.id), 'scope'));
        need(depthOf(target) + 1 + height <= MAX_DEPTH, 'limit');
        const maxIndex = target.topic.children.attached.length - Number(found.parent.id === target.topic.id);
        need(operation.index === undefined || operation.index <= maxIndex);
        moveTopicCommand(found.topic.id, target.topic.id, operation.index).apply(draft, ctx);
      }
    }
  }
  let i = 0;
  const stats = { deletedTopics: 0 };
  produce(doc, draft => mutate(draft, { sheetId: context.sheetId, now: 0, nextId: () => {
    let token: string;
    do token = '$ai-preview-' + i++; while (findTopic(draft, token));
    return token;
  } }, stats));
  const requiresConfirmation = counts.delete > 0;
  return { requiresConfirmation, counts, deletedTopics: stats.deletedTopics,
    command(currentRevision: number, confirmed = false) {
      need(currentRevision === revision, 'conflict');
      need(confirmed || !requiresConfirmation, 'confirmation');
      return defineCommand({ type: 'ai.edit.batch', label: 'AI 编辑', apply(draft, ctx) {
        need(original(draft) === doc && ctx.sheetId === context.sheetId, 'conflict');
        mutate(draft, ctx);
      } });
    } };
}
