/**
 * 内置模板的构造与文案完整性。
 *
 * 这一组测的是「只有渲染出来才会发现」的错：骨架引用了语言文件里不存在的键、
 * 结构名不在前端支持范围内、文档过不了 `parseDocument`。它们都不会让构建失败，
 * 只会让模板卡片上出现一个原始键名，或者建出一张打不开的图。
 */

import { describe, expect, it } from 'vitest';
import i18n from '@/lib/i18n';
import { parseDocument } from '@/editor/model/validate';
import { renameTopicCommand } from '@/editor/commands/topic';
import { buildExportContext, DEFAULT_EXPORT_OPTIONS } from '@/editor/export/context';
import { exportMarkdown, exportOpml } from '@/editor/export/text';
import { buildXmind } from '@/editor/export/xmind';
import { importRegistry } from '@/editor/import/builtins';
import { layoutMindmap } from '@/editor/layout/mindmap';
import type { Sheet, Topic } from '@/editor/model/types';
import { findTopic } from '@/editor/model/traverse';
import { createEditorStore } from '@/editor/store/editor-store';
import { BUILTIN_TEMPLATES, TEMPLATE_CATEGORIES, asStructureClass, buildTemplateDocument, templateSearchText } from './builtin';

const STRUCTURES = new Set([
  'mindmap', 'logic-right', 'logic-left', 'org-chart', 'tree-right',
  'timeline', 'fishbone', 'brace', 'tree-table',
]);

/** 收集骨架里用到的所有键，用来比对语言文件。 */
function skeletonKeys(node: { key: string; children?: { key: string; children?: unknown }[] }): string[] {
  const keys = [node.key];
  for (const child of node.children ?? []) {
    keys.push(...skeletonKeys(child as Parameters<typeof skeletonKeys>[0]));
  }
  return keys;
}

describe('内置模板', () => {
  it('默认思维导图模板使用黎明配色和白底中心主题', () => {
    const document = buildTemplateDocument(BUILTIN_TEMPLATES[0]!, i18n.t.bind(i18n));
    expect(document.theme.id).toBe('vivid-dawn');
    expect(document.theme.centralTopic?.fill).toBe('#FFFFFF');
  });
  it('基础类一一覆盖布局，场景类各有实用示例，uid 不重复', () => {
    const basic = BUILTIN_TEMPLATES.filter((def) => def.category === 'basic' && 'skeleton' in def);
    expect(BUILTIN_TEMPLATES.flatMap((def) => 'diagram' in def ? [def.diagram] : [])).toEqual(['flow', 'bubble']);
    expect(new Set(basic.map((def) => def.structure))).toEqual(STRUCTURES);
    expect(basic).toHaveLength(STRUCTURES.size);
    expect(new Set(BUILTIN_TEMPLATES.map((def) => def.uid)).size).toBe(BUILTIN_TEMPLATES.length);
    for (const key of TEMPLATE_CATEGORIES) {
      expect(BUILTIN_TEMPLATES.filter((def) => def.category === key).length).toBeGreaterThanOrEqual(2);
    }
  });

  it.each(BUILTIN_TEMPLATES.map((def) => [def.uid, def] as const))('%s：文档能过 parseDocument', (_uid, def) => {
    const document = buildTemplateDocument(def, i18n.t.bind(i18n));
    const parsed = parseDocument(document);
    expect(parsed.document.sheets).toHaveLength(1);
    expect(parsed.document.sheets[0]?.structure).toBe(def.structure);
    // 标题被归一化成模板名，不是空串。
    expect(parsed.document.title.length).toBeGreaterThan(0);
  });

  it.each(BUILTIN_TEMPLATES.map((def) => [def.uid, def] as const))('%s：结构在前端支持范围内', (_uid, def) => {
    expect(STRUCTURES.has(def.structure)).toBe(true);
    // themeById 遇到不认识的配色会静默回退。
    expect(buildTemplateDocument(def, i18n.t.bind(i18n)).theme.id).toBe(def.paletteId);
  });

  it.each(BUILTIN_TEMPLATES.filter((def) => 'skeleton' in def).map((def) => [def.uid, def] as const))('%s：至少三层，且每层都有文案', (_uid, def) => {
    const document = buildTemplateDocument(def, i18n.t.bind(i18n));
    const root = document.sheets[0]?.rootTopic;
    expect(root?.title.length).toBeGreaterThan(0);
    expect(root?.children.attached.length).toBeGreaterThan(0);
    for (const branch of root?.children.attached ?? []) {
      expect(branch.title.length).toBeGreaterThan(0);
    }
    // 至少有一个分支带子节点——「三层左右」的示例内容。
    const hasGrandchild = (root?.children.attached ?? []).some((branch) => branch.children.attached.length > 0);
    expect(hasGrandchild).toBe(true);
  });

  it('骨架用到的文案键在中英两种语言里都存在', () => {
    const keys = new Set(BUILTIN_TEMPLATES.flatMap((def) => 'skeleton' in def ? skeletonKeys(def.skeleton) : []));
    for (const language of ['zh-CN', 'en-US']) {
      for (const key of keys) {
        const value = i18n.getResource(language, 'translation', `templates.sample.${key}`);
        expect(value, `${language} 缺少 templates.sample.${key}`).toBeTruthy();
      }
      for (const def of BUILTIN_TEMPLATES) {
        const value = i18n.getResource(language, 'translation', def.nameKey);
        expect(value, `${language} 缺少 ${def.nameKey}`).toBeTruthy();
      }
    }
  });

  it('占位符被真实数字替换，没有残留的 {{n}}', () => {
    const document = buildTemplateDocument(BUILTIN_TEMPLATES[0]!, i18n.t.bind(i18n));
    const titles: string[] = [];
    const walk = (topic: { title: string; children: { attached: unknown[] } }) => {
      titles.push(topic.title);
      for (const child of topic.children.attached) walk(child as Parameters<typeof walk>[0]);
    };
    walk(document.sheets[0]!.rootTopic);
    expect(titles.some((title) => title.includes('{{n}}'))).toBe(false);
    // 至少有一个标题带上了序号，否则说明占位符根本没被传进去。
    expect(titles.some((title) => /\d/.test(title))).toBe(true);
  });

  it('每次构造都是独立文档（节点 id 不共用）', () => {
    const first = buildTemplateDocument(BUILTIN_TEMPLATES[0]!, i18n.t.bind(i18n));
    const second = buildTemplateDocument(BUILTIN_TEMPLATES[0]!, i18n.t.bind(i18n));
    expect(first.id).not.toBe(second.id);
    expect(first.sheets[0]!.rootTopic.id).not.toBe(second.sheets[0]!.rootTopic.id);
  });

  it('asStructureClass 把不认识的结构退回 mindmap', () => {
    expect(asStructureClass('brace')).toBe('brace');
    expect(asStructureClass('something-new')).toBe('mindmap');
    expect(asStructureClass('')).toBe('mindmap');
  });
});

function flatten(topic: Topic): Topic[] {
  return [topic, ...topic.children.attached.flatMap(flatten)];
}

function topics(sheet: Sheet) {
  return [sheet.rootTopic, ...sheet.floatingTopics].flatMap(flatten);
}

function sheetIds(sheet: Sheet) {
  return [sheet.id, ...topics(sheet).map((topic) => topic.id), ...sheet.relationships.map((edge) => edge.id)];
}

function outline(topic: Topic): unknown {
  return [topic.title, topic.children.attached.map(outline)];
}

describe.each(['zh-CN', 'en-US'])('%s 模板实际内容', (language) => {
  const t = i18n.getFixedT(language);
  it.each(BUILTIN_TEMPLATES)('$uid：预览和新图同形不同 ID，可编辑撤销并经三种文档格式往返', (def) => {
    const preview = buildTemplateDocument(def, t);
    const doc = parseDocument(buildTemplateDocument(def, t)).document;
    const sheet = doc.sheets[0]!;
    const original = preview.sheets[0]!;
    const ids = new Set([preview.id, ...sheetIds(original)]);
    const nodes = topics(sheet);
    const createdIds = [doc.id, ...sheetIds(sheet)];
    expect(createdIds.some((id) => ids.has(id))).toBe(false);
    expect(new Set(createdIds).size).toBe(createdIds.length);
    expect(sheet.title).toBe('diagram' in def ? doc.title : t('editor.sheets.defaultTitle', { index: 1 }));
    if ('diagram' in def) {
      const search = templateSearchText(def, t);
      expect(search).not.toMatch(/editor\.|templates\./);
      for (const node of nodes) expect(search).toContain(node.title.toLowerCase());
      expect(sheet.extensions).toEqual([{ type: 'wmind.' + def.uid, version: 1 }]);
      expect(sheet.floatingTopics.map(outline)).toEqual(original.floatingTopics.map(outline));
    }
    expect(outline(sheet.rootTopic)).toEqual(outline(original.rootTopic));
    for (const title of [doc.title, sheet.title, ...nodes.map((node) => node.title)]) {
      expect(title.trim()).not.toBe('');
      expect(title).not.toMatch(/{{|templates\.|editor\./);
      if (language === 'en-US') expect(title).not.toMatch(/[一-鿿]/);
    }

    const layout = layoutMindmap({ sheet: original, theme: preview.theme });
    const context = buildExportContext(doc, sheet.id, DEFAULT_EXPORT_OPTIONS);
    expect(layout.boxes.size).toBe(nodes.length);
    expect(context.sheets[0]!.layout.bounds).toEqual(layout.bounds);
    const store = createEditorStore({ doc });
    const branch = sheet.rootTopic.children.attached[0] ?? sheet.floatingTopics[0]!;
    store.getState().dispatch(renameTopicCommand(branch.id, 'Revision'));
    expect(findTopic(store.getState().doc, branch.id)!.topic.title).toBe('Revision');
    store.getState().undo();
    expect(findTopic(store.getState().doc, branch.id)!.topic.title).toBe(branch.title);
    expect(outline(store.getState().doc.sheets[0]!.rootTopic)).toEqual(outline(original.rootTopic));

    const files = {
      xmind: buildXmind(doc, context, new Map()).bytes,
      md: new TextEncoder().encode(exportMarkdown(doc, sheet.id)),
      opml: new TextEncoder().encode(exportOpml(doc, sheet.id)),
    };
    for (const [extension, bytes] of Object.entries(files)) {
      const imported = importRegistry.run({ fileName: `template.${extension}`, bytes });
      const result = imported.document.sheets[0]!;
      if (def.uid === 'flowchart' && extension !== 'xmind') {
        // Markdown 和 OPML 无法表示有向回路，至少要留住每个流程框的文字。
        const titles = imported.document.sheets.flatMap(topics).map((node) => node.title);
        expect(titles, extension).toEqual(expect.arrayContaining(nodes.map((node) => node.title)));
      } else {
        expect(outline(result.rootTopic), extension).toEqual(outline(sheet.rootTopic));
      }
      if (extension === 'xmind') {
        expect(result.structure).toBe(def.structure);
        expect(result.extensions).toEqual(sheet.extensions);
        expect(result.floatingTopics.map(outline)).toEqual(sheet.floatingTopics.map(outline));
      }
    }
  });
});
