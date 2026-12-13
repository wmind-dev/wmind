import { createTopic } from '../model/create';
import { flowArrow, flowStyle, isFlowchart, nextFlowPosition, type FlowShape } from '../model/flowchart';
import { findTopicInSheet } from '../model/traverse';
import type { Sheet, Topic, TopicPosition } from '../model/types';
import { defineCommand, type CommandContext, type EditorCommand } from './types';

export function insertFlowNode(sheet: Sheet, ctx: CommandContext, shape: FlowShape,
  title: string, anchor?: Topic, connect = false, position?: TopicPosition) {
  const topic = createTopic({ id: ctx.nextId(), title, style: flowStyle(shape) });
  topic.position = position ?? nextFlowPosition(sheet, anchor);
  sheet.floatingTopics.push(topic);
  if (anchor && connect) {
    sheet.relationships.push({ id: ctx.nextId(), end1Id: anchor.id, end2Id: topic.id, title: '', style: flowArrow() });
  }
  return { select: [topic.id], edit: true };
}

export function addFlowNodeCommand(shape: FlowShape, title: string, fromId?: string): EditorCommand {
  return defineCommand({
    type: 'flowchart.add',
    label: '添加流程节点',
    apply(draft, ctx) {
      const sheet = draft.sheets.find((item) => item.id === ctx.sheetId);
      if (!sheet || !isFlowchart(sheet)) return;
      const anchor = fromId ? findTopicInSheet(sheet, fromId)?.topic : undefined;
      if (fromId && !anchor) return;
      return insertFlowNode(sheet, ctx, shape, title, anchor, true);
    },
  });
}

/** 锚点移动或删除时换原点，所有未移动的节点仍停在原处。 */
export function rebaseFlowNodes(sheet: Sheet, origin: TopicPosition): void {
  for (const topic of sheet.floatingTopics) {
    if (!topic.position) continue;
    topic.position = { x: topic.position.x - origin.x, y: topic.position.y - origin.y };
  }
}

/** 剪贴板的树不能直接接入流程锚点。展开为自由节点并把树分支转成有向边。 */
export function pasteFlowNodes(sheet: Sheet, ctx: CommandContext, anchor: Topic, topics: Topic[]) {
  const select: string[] = [];
  function append(topic: Topic, parent?: Topic) {
    const { attached, detached } = topic.children;
    topic.children = { attached: [], detached: [] };
    const shape = topic.style?.shape;
    const supported = shape === 'capsule' || shape === 'diamond' || shape === 'parallelogram' ? shape : 'rect';
    topic.style = { ...flowStyle(supported), ...topic.style, shape: supported };
    topic.position = nextFlowPosition(sheet, parent ?? anchor);
    sheet.floatingTopics.push(topic);
    if (parent) {
      sheet.relationships.push({ id: ctx.nextId(), end1Id: parent.id, end2Id: topic.id, title: '', style: flowArrow() });
    }
    select.push(topic.id);
    for (const child of attached) append(child, topic);
    for (const child of detached) append(child);
  }
  for (const topic of topics) append(topic);
  return { select };
}
