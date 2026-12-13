import { describe, expect, it } from 'vitest';
import { addChildCommand, setCollapsedCommand } from '../commands/topic';
import { buildExportContext, DEFAULT_EXPORT_OPTIONS } from '../export/context';
import { buildExportSvg } from '../export/svg';
import { createBubbleSheet, isBubbleSheet } from '../model/bubble';
import { createDocument, createTopic, defaultTheme } from '../model/create';
import { parseDocument } from '../model/validate';
import { createEditorStore } from '../store/editor-store';
import { layoutMindmap } from './mindmap';
import type { NodeBox } from './types';

const cx = (box: NodeBox) => box.x + box.width / 2;
const cy = (box: NodeBox) => box.y + box.height / 2;

describe('气泡图', () => {
  it('环绕中心，线段两端在圆周上，重复测量几何一致', () => {
    const sheet = createBubbleSheet('气泡图', '咖啡', ['醇厚', '香气', '微苦', '回甘', '柔和', '果酸']);
    const input = { sheet, theme: defaultTheme() };
    const layout = layoutMindmap(input);
    expect(layoutMindmap(input)).toEqual(layout);
    const center = layout.boxes.get(sheet.rootTopic.id)!;
    expect(layout.styles.get(center.id)?.borderWidth).toBeGreaterThan(0);
    expect(layout.styles.get(center.id)?.borderColor).not.toBe(input.theme.palette.backgroundColor);
    expect(layout.edges).toHaveLength(6);
    const radii = new Set<number>();
    for (const edge of layout.edges) {
      const child = layout.boxes.get(edge.childId)!;
      expect(child.width).toBe(child.height);
      expect(edge.lineStyle).toBe('straight');
      expect(Math.hypot(edge.from.x - cx(center), edge.from.y - cy(center))).toBeCloseTo(center.width / 2);
      expect(Math.hypot(edge.to.x - cx(child), edge.to.y - cy(child))).toBeCloseTo(child.width / 2);
      radii.add(Math.round(Math.hypot(cx(child) - cx(center), cy(child) - cy(center))));
    }
    expect(radii.size).toBe(1);
    expect([...layout.boxes.values()].some(box => cx(box) < cx(center) - 60)).toBe(true);
    expect([...layout.boxes.values()].some(box => cx(box) > cx(center) + 60)).toBe(true);
  });

  it('多层不等宽分支和外置标签不重叠，含首尾与只有一项的层', () => {
    const sheet = createBubbleSheet('气泡图', '中心', Array.from({ length: 24 }, (_, i) => '气泡' + i));
    const main = sheet.rootTopic.children.attached;
    for (let i = 0; i < 8; i++) {
      main[i]!.children.attached = Array.from({ length: i + 1 }, () => createTopic({ title: '下级'.repeat(i + 1) }));
    }
    main[0]!.children.attached[0]!.children.attached.push(createTopic({ title: '末级' }));
    main[1]!.labels = ['长标签', '另一个标签'];
    const layout = layoutMindmap({ sheet, theme: defaultTheme() });
    const items = [...layout.boxes.values()];
    expect(items).toHaveLength(62);
    for (const [index, a] of items.entries()) {
      for (const b of items.slice(index + 1)) {
        expect(a.x + a.width <= b.x || b.x + b.width <= a.x
          || a.y + (a.outerHeight ?? a.height) <= b.y || b.y + (b.outerHeight ?? b.height) <= a.y).toBe(true);
      }
    }
  });

  it('沿用子主题、折叠和撤销，重开与 SVG 导出保留气泡及分支', () => {
    const doc = createDocument();
    const sheet = createBubbleSheet('气泡图', '中心', ['描述']);
    doc.sheets = [sheet];
    const store = createEditorStore({ doc });
    const first = sheet.rootTopic.children.attached[0]!.id;
    const layout = () => layoutMindmap({ sheet: store.getState().doc.sheets[0]!, theme: doc.theme });
    store.getState().dispatch(addChildCommand(first, '细节'));
    expect(layout().boxes.size).toBe(3);
    store.getState().dispatch(setCollapsedCommand(first, true));
    expect(layout().boxes.size).toBe(2);
    store.getState().undo();
    expect(layout().boxes.size).toBe(3);
    const restored = parseDocument(JSON.parse(JSON.stringify(store.getState().doc))).document;
    expect(isBubbleSheet(restored.sheets[0]!)).toBe(true);
    expect(restored.sheets[0]!.topicShape).toBe('circle');
    const svg = buildExportSvg(buildExportContext(restored, sheet.id, DEFAULT_EXPORT_OPTIONS));
    expect(svg).toContain('细节');
    expect(svg.match(/<circle\b/g)?.length).toBeGreaterThanOrEqual(3);
    expect(svg.match(/data-edge-id=/g)).toHaveLength(2);
  });
});
