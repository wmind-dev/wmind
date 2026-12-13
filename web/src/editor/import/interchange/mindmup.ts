import { IMPORT_LIMITS } from '../limits';
import type { Topic } from '../../model/types';
import type { ImportAdapter } from '../types';
import { color, InterchangeMap, object, type RecordValue } from './common';

function id(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
}

// ideas 的键是有符号的浮点 rank，并非数组下标或源节点 ID。同侧按绝对值递增。
function children(value: unknown): [number, RecordValue][] {
  if (value === undefined) return [];
  if (!object(value)) throw new Error('Invalid ideas');
  const ranked: [number, RecordValue][] = [];
  for (const [key, idea] of Object.entries(value)) {
    const rank = Number(key);
    if (!object(idea) || !Number.isFinite(rank) || rank === 0) throw new Error('Invalid idea');
    ranked.push([rank, idea]);
  }
  return ranked.sort(([a], [b]) => Math.abs(a) - Math.abs(b));
}

function convert(idea: RecordValue, map: InterchangeMap, rank: number, depth: number): Topic {
  if (depth > 256 || typeof idea.title !== 'string') throw new Error('Invalid MindMup topic');
  const attr = object(idea.attr) ? idea.attr : {};
  const style = object(attr.style) ? attr.style : object(idea.style) ? idea.style : {};
  const fill = color(style.background);
  const note = object(attr.note) ? attr.note.text : attr.note;
  const href = object(attr.hyperlink) ? attr.hyperlink.url : attr.hyperlink;
  const topic = map.topic({
    id: id(idea.id), title: idea.title, side: rank < 0 ? 'left' : 'right',
    style: fill ? { fill } : {}, collapsed: attr.collapsed === true || style.collapsed === true,
    notes: typeof note === 'string' ? note : '', href: typeof href === 'string' ? href : '',
  });
  topic.children.attached = children(idea.ideas).map(([key, child]) => convert(child, map, key, depth + 1));
  return topic;
}

export const mindMupAdapter: ImportAdapter = {
  id: 'mindmup',
  extensions: ['mup'],
  detect: (input) => /\.mup$/i.test(input.fileName) ? 0.99 : 0,
  parse(input, ctx) {
    const data: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(input.bytes));
    if (!object(data)) throw new Error('Expected MindMup document');
    const version = data.formatVersion ?? 1;
    if (version !== 1 && version !== 2 && version !== 3) throw new Error('Unsupported MindMup version');
    const map = new InterchangeMap(ctx);
    // MapJS v3 以虚拟根包住一组独立的中心主题；v1/v2 的根本身就是中心主题。
    const roots = version === 3 && data.id === 'root'
      ? children(data.ideas).map(([key, child]) => convert(child, map, key, 1))
      : [convert(data, map, 1, 1)];
    if (Array.isArray(data.links)) {
      if (data.links.length > IMPORT_LIMITS.maxTopics) throw new Error('Too many MindMup links');
      for (const link of data.links) {
        if (object(link)) map.link(id(link.ideaIdFrom), id(link.ideaIdTo));
      }
    }
    return map.document('mindmup', roots);
  },
};
