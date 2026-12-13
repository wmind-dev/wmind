import type { LayoutSpacing } from './constants';
import type { Point, TopicSize } from './types';

/** 包含标题、图片和行内控件的矩形内接于圆；标签仍在圆外并参与避让。 */
export function bubbleSize(size: TopicSize): TopicSize {
  const body = size.bodyHeight ?? size.height;
  const diameter = Math.max(80, Math.ceil(Math.hypot(size.width, body)));
  return {
    ...size,
    width: diameter,
    height: diameter + size.height - body,
    ...(size.bodyHeight ? { bodyHeight: diameter } : {}),
  };
}

interface Bubble<N> {
  node: N;
  parent?: N;
  slot: number;
  center: Point;
}

/**
 * 叶节点各占一个角度槽，父节点落在子树扇区中心。每层只扫描一次：
 * 相邻角度（含首尾）最小弦长决定这一圈半径，前后两圈再按内容外接圆分开。
 * 不用迭代力导向，重复打开、预览和导出的坐标一致。
 */
export function radialBubbles<N extends { children: N[]; size: TopicSize }>(
  root: N, spacing: LayoutSpacing,
): Bubble<N>[] {
  const levels: Bubble<N>[][] = [];
  let leaves = 0;
  function visit(node: N, depth: number, parent?: N) {
    const start = leaves;
    if (node.children.length === 0) leaves++;
    for (const child of node.children) visit(child, depth + 1, node);
    (levels[depth] ??= []).push({ node, parent, slot: (start + leaves) / 2, center: { x: 0, y: 0 } });
  }
  visit(root, 0);
  const unit = 2 * Math.PI / leaves;
  const first = levels[1]?.[0]?.slot ?? 0;
  let radius = 0, previousExtent = 0;
  for (const [depth, level] of levels.entries()) {
    let extent = 0, gap = leaves;
    for (const [index, bubble] of level.entries()) {
      const { width, height, bodyHeight = height } = bubble.node.size;
      extent = Math.max(extent, Math.hypot(width / 2, height - bodyHeight / 2));
      const next = level[index + 1]?.slot ?? level[0]!.slot + leaves;
      gap = Math.min(gap, next - bubble.slot);
    }
    if (depth > 0) {
      radius += previousExtent + extent + spacing.levelGap;
      if (level.length > 1) {
        radius = Math.max(radius, (2 * extent + spacing.siblingGap) / (2 * Math.sin(gap * unit / 2)));
      }
    }
    previousExtent = extent;
    for (const bubble of level) {
      const angle = (bubble.slot - first) * unit - Math.PI / 2;
      bubble.center = { x: radius * Math.cos(angle), y: radius * Math.sin(angle) };
    }
  }
  return levels.flat();
}
