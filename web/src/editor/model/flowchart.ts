import { createSheet, createTopic } from './create';
import { newRelationshipId } from './ids';
import type { Relationship, Sheet, Style, Topic, TopicPosition } from './types';

export type FlowchartLabels = Record<'start' | 'process' | 'decision' | 'revise' | 'end' | 'yes' | 'no', string>;
export type FlowShape = 'capsule' | 'rect' | 'diamond' | 'parallelogram';

export function isFlowchart(sheet: Sheet): boolean {
  return sheet.extensions?.some((entry) => typeof entry === 'object' && entry !== null
    && 'type' in entry && entry.type === 'wmind.flowchart' && 'version' in entry && entry.version === 1) ?? false;
}

export function flowStyle(shape: FlowShape): Partial<Style> {
  const [fill, borderColor, textColor] = {
    capsule: ['#D6F5EA', '#219479', '#105340'],
    rect: ['#E2EDFF', '#5686D9', '#1D4385'],
    diamond: ['#FFF0C7', '#D28A22', '#79420E'],
    parallelogram: ['#EEE6FF', '#956AD7', '#4D297A'],
  }[shape] as [string, string, string];
  return {
    shape, fill, borderColor, textColor, fillPattern: 'solid', borderWidth: 2, borderStyle: 'solid',
    fontSize: 15, fontWeight: 600, textAlign: 'center',
  };
}

export function flowArrow(): Partial<Style> {
  return { lineStyle: 'straight', lineStart: 'none', lineEnd: 'arrow', lineWidth: 2, lineColor: '#617694' };
}

/** 关系可构成有向图；children 保持无环，旧版仍可遍历每个主题。 */
export function createFlowchartSheet(title: string, labels: FlowchartLabels): Sheet {
  const sheet = createSheet({ title, rootTitle: labels.start });
  sheet.extensions.push({ type: 'wmind.flowchart', version: 1 });
  const start = sheet.rootTopic;
  start.style = flowStyle('capsule');
  const node = (title: string, shape: FlowShape, x: number, y: number) => {
    const topic = createTopic({ title, style: flowStyle(shape) });
    topic.position = { x, y };
    sheet.floatingTopics.push(topic);
    return topic;
  };
  const edge = (from: Topic, to: Topic, title = ''): Relationship => {
    const relationship = { id: newRelationshipId(), end1Id: from.id, end2Id: to.id, title, style: flowArrow() };
    sheet.relationships.push(relationship);
    return relationship;
  };
  const process = node(labels.process, 'rect', 0, 118);
  const decision = node(labels.decision, 'diamond', 0, 266);
  const revise = node(labels.revise, 'rect', 264, 266);
  const end = node(labels.end, 'capsule', 0, 420);
  edge(start, process);
  edge(process, decision);
  edge(decision, end, labels.yes);
  edge(decision, revise, labels.no);
  const loop = edge(revise, process);
  loop.style = { ...loop.style, lineStyle: 'elbow' };
  loop.routing = { start: { x: 0, y: -148 }, end: { x: 264, y: 0 } };
  return sheet;
}

/** 插入时优先下方，其次右、左。占用按普通流程框预留，不重排已有节点。 */
export function nextFlowPosition(sheet: Sheet, anchor?: Topic): TopicPosition {
  const origin = anchor?.position ?? { x: 0, y: 0 };
  const occupied = [sheet.rootTopic, ...sheet.floatingTopics].map((topic) => topic.position ?? { x: 0, y: 0 });
  const free = (x: number, y: number) => !occupied.some((p) => Math.abs(p.x - x) < 196 && Math.abs(p.y - y) < 116);
  for (const [dx, dy] of [[0, 148], [250, 0], [-250, 0], [0, -148]] as const) {
    const x = origin.x + dx, y = origin.y + dy;
    if (free(x, y)) return { x, y };
  }
  return { x: origin.x, y: occupied.reduce((max, p) => Math.max(max, p.y), 0) + 148 };
}
