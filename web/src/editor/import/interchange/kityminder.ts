import type { Style, Topic } from '../../model/types';
import { mapMarker } from '../markers';
import type { ImportAdapter, ImportContext } from '../types';
import { color, InterchangeMap, object } from './common';

// 百度脑图 / KityMinder 原生 .km JSON。只提取已知字段，绝不访问 data.image、附件或外链。
function kmTopic(node: unknown, map: InterchangeMap, ctx: ImportContext, depth: number): Topic {
  if (depth > 256 || !object(node) || !object(node.data)) throw new Error('Invalid KityMinder node');
  const { data, children = [] } = node;
  if (typeof data.text !== 'string' || !Array.isArray(children)) throw new Error('Invalid KityMinder data');
  const style: Partial<Style> = {};
  const textColor = color(data.color);
  const fill = color(data.background);
  if (textColor) style.textColor = textColor;
  if (fill) style.fill = fill;
  if (data['font-weight'] === 'bold') style.fontWeight = 700;
  if (data['font-style'] === 'italic') style.fontStyle = 'italic';
  const size = data['font-size'];
  if (typeof size === 'number' && size >= 6 && size <= 96) style.fontSize = size;
  const topic = map.topic({
    title: data.text, style, collapsed: data.expandState === 'collapse',
    notes: typeof data.note === 'string' ? data.note : '',
    href: typeof data.hyperlink === 'string' ? data.hyperlink : '',
  });
  if (Array.isArray(data.resource)) {
    topic.labels = data.resource
      .filter((label): label is string => typeof label === 'string' && !!label.trim())
      .map((label) => ctx.title(label.trim()));
  }
  if (typeof data.priority === 'number') {
    const priority = mapMarker('priority-' + data.priority);
    if (priority) topic.markers.push(priority);
  }
  topic.children.attached = children.map((child) => kmTopic(child, map, ctx, depth + 1));
  return topic;
}

export const kityMinderAdapter: ImportAdapter = {
  id: 'kityminder',
  extensions: ['km'],
  detect: (input) => /\.km$/i.test(input.fileName) ? 0.99 : 0,
  parse(input, ctx) {
    const data: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(input.bytes));
    if (!object(data)) throw new Error('Expected KityMinder data');
    const map = new InterchangeMap(ctx);
    const document = map.document('kityminder', [kmTopic(data.root, map, ctx, 1)]);
    const sheet = document.sheets[0];
    if (data.template === 'right') sheet.structure = 'logic-right';
    if (data.template === 'structure') sheet.structure = 'org-chart';
    if (data.template === 'fish-bone') sheet.structure = 'fishbone';
    return document;
  },
};
