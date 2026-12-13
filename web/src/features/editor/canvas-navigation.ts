import type { Rect } from '@/editor/layout/types';
import type { Viewport } from '@/editor/viewer/viewer-types';
import type { CanvasView } from '@/editor/model/types';

/** 视口平移均使用屏幕像素；留一屏空白，使小图也能通过滚动条平移。 */
export function scrollAxis(start: number, length: number, size: number, offset: number, zoom: number) {
  const min = Math.min(start * zoom - size, -offset);
  const max = Math.max((start + length) * zoom, -offset + size) + size;
  const total = Math.max(size, max - min);
  const range = Math.max(0, total - size);
  return { min, range, fraction: range ? (-offset - min) / range : 0, visible: size / total };
}

/** 只移动被遮住的一边。小窗口缩减留白；节点过大时优先露出文字开头。 */
export function revealedViewport(view: Viewport, box: Rect, size: { width: number; height: number }, padding = 16): Viewport {
  if (size.width <= 0 || size.height <= 0) return view;
  const reveal = (offset: number, start: number, length: number, extent: number) => {
    const margin = Math.min(padding, extent / 4);
    const end = extent - margin - (start + length) * view.zoom;
    return Math.max(margin - start * view.zoom, Math.min(offset, end));
  };
  const x = reveal(view.x, box.x, box.width, size.width);
  const y = reveal(view.y, box.y, box.height, size.height);
  return x === view.x && y === view.y ? view : { x, y, zoom: view.zoom };
}

export function centeredViewport(viewport: Viewport, root: Rect, size: { width: number; height: number }): Viewport {
  return { ...viewport, x: size.width / 2 - (root.x + root.width / 2) * viewport.zoom,
    y: size.height / 2 - (root.y + root.height / 2) * viewport.zoom };
}

export function savedCanvasView(viewport: Viewport, size: { width: number; height: number }): CanvasView {
  return { centerX: (size.width / 2 - viewport.x) / viewport.zoom,
    centerY: (size.height / 2 - viewport.y) / viewport.zoom, zoom: viewport.zoom };
}

export function restoredViewport(view: CanvasView, size: { width: number; height: number }): Viewport {
  return { x: size.width / 2 - view.centerX * view.zoom, y: size.height / 2 - view.centerY * view.zoom, zoom: view.zoom };
}

export function fittedViewport(bounds: Rect, size: { width: number; height: number }): Viewport {
  const zoom = Math.max(0.2, Math.min(1.2, Math.min(size.width / Math.max(1, bounds.width), size.height / Math.max(1, bounds.height)) * 0.94));
  return restoredViewport({ centerX: bounds.x + bounds.width / 2, centerY: bounds.y + bounds.height / 2, zoom }, size);
}
