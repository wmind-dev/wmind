/**
 * 内置模板：按结构或用途选择，离线可用。
 *
 * 它们是**前端静态资源**，不经过服务端，与内置配色同一个理由
 * （见 `db/queries/shared/themes.sql` 的文件头与 ADR-019）：
 *
 * 1. 选择对话框要渲染实时预览，预览需要文档，所以文档必须在请求回来之前就存在；
 * 2. 模板名是 i18n 键，一个 TEXT 列存不下一份能在两种语言里都成立的文案；
 * 3. 骨架由 `createDocument` / `createTopic` 构造，文档模型新增必填字段时
 *    这里自动跟上，而不是悄悄产出一份非法骨架。
 *
 * 基础类用共享词表，场景类用各自的示例；两种语言共用骨架而不共用文案。
 */

import type { TFunction } from 'i18next';
import { createDiagramExample, diagramSearchTerms, type DiagramKind } from '@/features/editor/diagram-examples';
import { createDocument, createTopic } from '@/editor/model/create';
import { themeById } from '@/editor/theme/palettes';
import type { StructureClass, Topic, WmindDocument } from '@/editor/model/types';

/** 骨架里的一个节点。`n` 会填进文案的 `{{n}}` 占位符。 */
interface SkeletonNode {
  /** `templates.sample.*` 下的键名。 */
  key: string;
  n?: number;
  children?: SkeletonNode[];
}

export const TEMPLATE_CATEGORIES = ['basic', 'work', 'education', 'analysis', 'knowledge', 'life'] as const;
export type TemplateCategory = typeof TEMPLATE_CATEGORIES[number];

export type BuiltinTemplate = {
  category: TemplateCategory;
  /** 稳定标识，同时用作 React key 与埋点。 */
  uid: string;
  /** 普通模板和图形示例复用各自的界面名字键。 */
  nameKey: string;
  structure: StructureClass;
  /** 默认配色（palettes.json 里的 id）。 */
  paletteId: string;
} & ({ skeleton: SkeletonNode } | { diagram: DiagramKind });

/** 快速造一棵「N 个一级分支、每支 M 个要点」的树。 */
function branches(count: number, childrenPer: number, childKey = 'point'): SkeletonNode[] {
  return Array.from({ length: count }, (_, index) => ({
    key: 'branch',
    n: index + 1,
    children: Array.from({ length: childrenPer }, (_, childIndex) => ({
      key: childKey,
      n: childIndex + 1,
    })),
  }));
}

/** 工作与学习等场景的每一行是一个主分支，其余键按顺序生成子主题。 */
function example(
  uid: string, category: Exclude<TemplateCategory, 'basic'>, structure: StructureClass,
  paletteId: string, rows: [string, ...string[]][],
): BuiltinTemplate {
  return {
    uid, category, structure, paletteId, nameKey: `templates.builtin.${uid}`,
    skeleton: {
      key: `${uid}.root`,
      children: rows.map(([branch, ...points]) => ({
        key: `${uid}.${branch}`,
        children: points.map((key) => ({ key: `${uid}.${key}` })),
      })),
    },
  };
}

export const BUILTIN_TEMPLATES: readonly BuiltinTemplate[] = [
  {
    category: 'basic',
    uid: 'mindmap',
    nameKey: 'templates.builtin.mindmap',
    structure: 'mindmap',
    paletteId: 'vivid-dawn',
    skeleton: { key: 'topic', children: branches(4, 2) },
  },
  {
    category: 'basic',
    uid: 'flowchart',
    nameKey: 'editor.flow.title',
    diagram: 'flow',
    structure: 'mindmap',
    paletteId: 'vivid-dawn',
  },
  {
    category: 'basic',
    uid: 'bubble',
    nameKey: 'editor.bubble.title',
    diagram: 'bubble',
    structure: 'mindmap',
    paletteId: 'vivid-dawn',
  },
  {
    category: 'basic',
    uid: 'logic',
    nameKey: 'templates.builtin.logic',
    structure: 'logic-right',
    paletteId: 'vivid-code',
    skeleton: {
      key: 'topic',
      children: [
        { key: 'branch', n: 1, children: [{ key: 'point', n: 1 }, { key: 'point', n: 2 }, { key: 'point', n: 3 }] },
        { key: 'branch', n: 2, children: [{ key: 'point', n: 1 }, { key: 'point', n: 2 }] },
        { key: 'branch', n: 3 },
      ],
    },
  },
  {
    category: 'basic',
    uid: 'brace',
    nameKey: 'templates.builtin.brace',
    structure: 'brace',
    paletteId: 'classic-champagne',
    skeleton: {
      key: 'topic',
      children: Array.from({ length: 4 }, (_, index) => ({
        key: 'part',
        n: index + 1,
        children: [{ key: 'subitem', n: 1 }, { key: 'subitem', n: 2 }],
      })),
    },
  },
  {
    category: 'basic',
    uid: 'org',
    nameKey: 'templates.builtin.org',
    structure: 'org-chart',
    paletteId: 'vivid-island',
    skeleton: {
      key: 'topic',
      children: Array.from({ length: 3 }, (_, index) => ({
        key: 'dept',
        n: index + 1,
        children: [{ key: 'team', n: 1 }, { key: 'team', n: 2 }],
      })),
    },
  },
  {
    category: 'basic',
    uid: 'tree',
    nameKey: 'templates.builtin.tree',
    structure: 'tree-right',
    paletteId: 'classic-greentea',
    skeleton: {
      key: 'topic',
      children: Array.from({ length: 3 }, (_, index) => ({
        key: 'category',
        n: index + 1,
        children: [{ key: 'item', n: 1 }, { key: 'item', n: 2 }, { key: 'item', n: 3 }],
      })),
    },
  },
  {
    category: 'basic',
    uid: 'timeline',
    nameKey: 'templates.builtin.timeline',
    structure: 'timeline',
    paletteId: 'vivid-vitality',
    skeleton: {
      key: 'topic',
      children: Array.from({ length: 4 }, (_, index) => ({
        key: 'stage',
        n: index + 1,
        children: [{ key: 'milestone', n: 1 }],
      })),
    },
  },
  {
    category: 'basic',
    uid: 'fishbone',
    nameKey: 'templates.builtin.fishbone',
    structure: 'fishbone',
    paletteId: 'classic-rose',
    skeleton: {
      key: 'topic',
      children: Array.from({ length: 4 }, (_, index) => ({
        key: 'cause',
        n: index + 1,
        children: [{ key: 'detail', n: 1 }, { key: 'detail', n: 2 }],
      })),
    },
  },
  {
    category: 'basic',
    uid: 'treetable',
    nameKey: 'templates.builtin.treetable',
    structure: 'tree-table',
    paletteId: 'vivid-mint',
    skeleton: {
      key: 'topic',
      children: Array.from({ length: 3 }, (_, index) => ({
        key: 'category',
        n: index + 1,
        children: [{ key: 'item', n: 1 }, { key: 'item', n: 2 }],
      })),
    },
  },
  {
    category: 'basic',
    uid: 'logicLeft',
    nameKey: 'templates.builtin.logicLeft',
    structure: 'logic-left',
    paletteId: 'classic-coral',
    skeleton: { key: 'topic', children: branches(3, 2) },
  },
  example('delivery', 'work', 'mindmap', 'vivid-kimono', [
    ['scope', 'included', 'excluded'],
    ['prototype', 'flow', 'signOff'],
    ['build', 'client', 'api'],
    ['test', 'limit', 'restore'],
    ['launch', 'access', 'support'],
    ['change', 'estimate', 'approval'],
  ]),
  example('estimate', 'work', 'logic-right', 'vivid-code', [
    ['boundary', 'search', 'notIncluded'],
    ['prerequisite', 'spec', 'samples'],
    ['effort', 'design', 'dev', 'qa'],
    ['terms', 'formula', 'excluded'],
    ['acceptance', 'check', 'unavailable'],
  ]),
  example('meeting', 'work', 'tree-right', 'classic-greentea', [
    ['attendees', 'when', 'who'],
    ['issue', 'backlog', 'cause'],
    ['decision', 'rule', 'date'],
    ['actions', 'product', 'support'],
    ['followUp', 'metric', 'question'],
  ]),
  example('study', 'education', 'brace', 'classic-champagne', [
    ['question', 'compare', 'known'],
    ['concept', 'formula', 'units'],
    ['example', 'input', 'output'],
    ['mistake', 'pause', 'average'],
    ['practice', 'prompt', 'answer'],
  ]),
  example('exam', 'education', 'timeline', 'vivid-vitality', [
    ['diagnose', 'mock', 'tag'],
    ['practice', 'daily', 'weak'],
    ['simulate', 'time', 'compare'],
    ['review', 'repeat', 'prep'],
  ]),
  example('retro', 'analysis', 'mindmap', 'classic-rainbow', [
    ['goal', 'metric', 'window'],
    ['actual', 'result', 'drop'],
    ['wins', 'steps', 'valid'],
    ['change', 'test', 'check'],
  ]),
  example('diagnosis', 'analysis', 'fishbone', 'classic-rose', [
    ['stock', 'sync', 'compare'],
    ['process', 'batch', 'cutoff'],
    ['team', 'shift', 'training'],
    ['system', 'retry', 'sample'],
  ]),
  example('knowledge', 'knowledge', 'tree-right', 'vivid-mint', [
    ['address', 'name', 'resolve'],
    ['connect', 'identity', 'secure'],
    ['request', 'path', 'response'],
    ['render', 'html', 'assets'],
  ]),
  example('reading', 'knowledge', 'logic-left', 'classic-cream', [
    ['source', 'chapter', 'ask'],
    ['claim', 'cost', 'method'],
    ['reflect', 'case', 'exception'],
    ['trial', 'plan', 'check'],
  ]),
  example('trip', 'life', 'mindmap', 'classic-flowers', [
    ['travel', 'ticket', 'stay'],
    ['route', 'first', 'second'],
    ['pack', 'weather', 'luggage'],
    ['backup', 'indoor', 'booking'],
  ]),
  example('budget', 'life', 'tree-table', 'classic-zen', [
    ['income', 'salary', 'other'],
    ['fixed', 'rent', 'bills'],
    ['variable', 'food', 'transport'],
    ['balance', 'reserve', 'trip'],
  ]),
] as const;

/** 按 uid 取一个内置模板。 */
export function builtinTemplate(uid: string): BuiltinTemplate | undefined {
  return BUILTIN_TEMPLATES.find((item) => item.uid === uid);
}

/**
 * 结构名的兜底。
 *
 * 服务端存的是从文档里读出来的字符串；万一遇到当前前端不认识的结构（旧版本
 * 存下的、或将来新增的），退回 mindmap，而不是让 `editor.structures.xxx`
 * 在界面上显示成原始键名。
 */
const KNOWN_STRUCTURES = new Set<string>([
  'mindmap', 'logic-right', 'logic-left', 'org-chart', 'tree-right',
  'timeline', 'fishbone', 'brace', 'tree-table',
]);

export function asStructureClass(value: string): StructureClass {
  return KNOWN_STRUCTURES.has(value) ? (value as StructureClass) : 'mindmap';
}

function sampleTitle(t: TFunction, node: SkeletonNode) {
  return t(`templates.sample.${node.key}`, node.n === undefined ? undefined : { n: node.n });
}

/** 搜索只走骨架文案，不为视口外的卡片分配文档和节点 ID。 */
export function templateSearchText(def: BuiltinTemplate, t: TFunction): string {
  const titles = [t(def.nameKey), t(`templates.tab.${def.category}`)];
  if ('diagram' in def) return titles.concat(diagramSearchTerms(def.diagram, t)).join(' ').toLowerCase();
  titles.push(t(`editor.structures.${def.structure}`));
  function visit(node: SkeletonNode) {
    titles.push(sampleTitle(t, node));
    node.children?.forEach(visit);
  }
  visit(def.skeleton);
  return titles.join(' ').toLowerCase();
}

function buildTopic(t: TFunction, node: SkeletonNode): Topic {
  const topic = createTopic({ title: sampleTitle(t, node) });
  topic.children.attached = (node.children ?? []).map((child) => buildTopic(t, child));
  return topic;
}

/**
 * 按当前语言构造一份完整的模板文档。
 *
 * **每次调用都生成新的文档 id 与节点 id**：预览用的那几份与真正建图用的那份
 * 是彼此独立的文档。共用同一份会让「从同一个模板建两张图」的两张图带着完全
 * 相同的节点 id，将来做跨导图复制/对比时就是一个坑。
 */
export function buildTemplateDocument(def: BuiltinTemplate, t: TFunction): WmindDocument {
  const name = t(def.nameKey);
  const document = createDocument({
    title: name,
    structure: def.structure,
    theme: themeById(def.paletteId),
  });
  if ('diagram' in def) {
    document.sheets = [createDiagramExample(def.diagram, t)];
    return document;
  }
  const sheet = document.sheets[0];
  if (sheet) {
    sheet.title = t('editor.sheets.defaultTitle', { index: 1 });
    sheet.rootTopic = buildTopic(t, def.skeleton);
  }
  return document;
}
