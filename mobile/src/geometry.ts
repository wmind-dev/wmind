import { layoutAnnotations, unionRect } from '@/editor/layout/annotations';
import { layoutMindmap } from '@/editor/layout/mindmap';
import type { Point, Rect, LayoutResult } from '@/editor/layout/types';
import type { Sheet, Theme } from '@/editor/model/types';

export function sceneFor(sheet: Sheet, base: Theme) {
  const theme = sheet.themeOverride ?? base;
  const layout = layoutMindmap({ sheet, theme });
  const annotations = layoutAnnotations(sheet, layout, theme);
  const bounds = annotations.bounds ? unionRect([layout.bounds, annotations.bounds])! : layout.bounds;
  if (![bounds.x, bounds.y, bounds.width, bounds.height].every(v => Number.isFinite(v) && Math.abs(v) < 1e7))
    throw Error('画布坐标超出范围。');
  return { layout, annotations, bounds, background: theme.global.backgroundColor };
}
export type Scene = ReturnType<typeof sceneFor>;
export type Viewport = Point & { zoom: number };
export type Size = { width: number; height: number };

export function centered(rect: Rect, size: Size, zoom: number): Viewport {
  'worklet';
  return { x: size.width / 2 - (rect.x + rect.width / 2) * zoom,
    y: size.height / 2 - (rect.y + rect.height / 2) * zoom, zoom };
}

export function fit(bounds: Rect, size: Size) {
  'worklet';
  const zoom = Math.min(1.8, Math.max(1, size.width - 36) / Math.max(1, bounds.width),
    Math.max(1, size.height - 36) / Math.max(1, bounds.height));
  return centered(bounds, size, zoom);
}

export function fitThumbnail(bounds: Rect, size: Size, padding: number) {
  const margin = 18 - padding;
  const view = fit(bounds, { width: size.width + margin * 2, height: size.height + margin * 2 });
  return { x: view.x - margin, y: view.y - margin, zoom: view.zoom };
}

export function world(view: Viewport, point: Point): Point {
  'worklet';
  return { x: (point.x - view.x) / view.zoom, y: (point.y - view.y) / view.zoom };
}

export function pinch(anchor: Point, focal: Point, next: number, min: number) {
  'worklet';
  const zoom = Math.min(6, Math.max(min, next));
  return { x: focal.x - anchor.x * zoom, y: focal.y - anchor.y * zoom, zoom };
}

export function hit(layout: LayoutResult, point: Point, zoom: number) {
  let id: string | null = null, best = Infinity;
  for (const box of layout.boxes.values()) {
    const dx = Math.abs(point.x - box.x - box.width / 2);
    const dy = Math.abs(point.y - box.y - box.height / 2);
    const distance = Math.hypot(dx, dy);
    const extra = Math.min(10 / zoom, 16);
    if (distance < best && dx <= box.width / 2 + extra && dy <= box.height / 2 + extra) {
      id = box.id;
      best = distance;
    }
  }
  return id;
}
