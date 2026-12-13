import type { TFunction } from 'i18next';
import { createBubbleSheet } from '@/editor/model/bubble';
import { createFlowchartSheet } from '@/editor/model/flowchart';
import type { Sheet } from '@/editor/model/types';

export type DiagramKind = 'flow' | 'bubble';

function flowLabels(t: TFunction) {
  return {
    start: t('editor.flow.start'), process: t('editor.flow.process'), decision: t('editor.flow.decision'),
    revise: t('editor.flow.revise'), end: t('editor.flow.end'), yes: t('editor.flow.yes'), no: t('editor.flow.no'),
  };
}

function bubbleLabels(t: TFunction): [string, ...string[]] {
  return [
    t('editor.bubble.center'), t('editor.bubble.body'), t('editor.bubble.taste'), t('editor.bubble.acidity'),
    t('editor.bubble.finish'), t('editor.bubble.texture'), t('editor.bubble.aroma'),
  ];
}

export function diagramSearchTerms(kind: DiagramKind, t: TFunction): string[] {
  return kind === 'flow' ? Object.values(flowLabels(t)) : bubbleLabels(t);
}

/** 模板库与编辑器底部新建入口生成同一示例，每次都重新构造节点和连线。 */
export function createDiagramExample(kind: DiagramKind, t: TFunction): Sheet {
  if (kind === 'flow') return createFlowchartSheet(t('editor.flow.title'), flowLabels(t));
  const [center, ...labels] = bubbleLabels(t);
  return createBubbleSheet(t('editor.bubble.title'), center, labels);
}
