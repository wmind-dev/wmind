import { describe, expect, it } from 'vitest';
import { centeredViewport, revealedViewport, restoredViewport, savedCanvasView, scrollAxis } from './canvas-navigation';

describe('画布导航', () => {
  it('键盘导航只补足越界距离，不改变缩放，完全可见时复用视角', () => {
    const size = { width: 900, height: 600 };
    const view = { x: -60, y: 0, zoom: 2 };
    const box = { x: 400, y: 100, width: 100, height: 50 };
    const next = revealedViewport(view, box, size);
    expect(next).toEqual({ x: -116, y: 0, zoom: 2 });
    expect(revealedViewport(next, box, size)).toBe(next);
    expect(revealedViewport(next, { ...box, x: -250, y: -10 }, size)).toEqual({ x: 516, y: 36, zoom: 2 });
  });
  it('过大的主题可见左上角，隐藏画布不移动', () => {
    const view = { x: -200, y: -300, zoom: 1.5 };
    const box = { x: 20, y: 10, width: 800, height: 400 };
    expect(revealedViewport(view, box, { width: 100, height: 160 }, 64)).toEqual({ x: -5, y: 25, zoom: 1.5 });
    expect(revealedViewport(view, box, { width: 0, height: 0 })).toBe(view);
  });
  it('不同容器尺寸恢复同一世界坐标中心并保留缩放', () => {
    const view = savedCanvasView({ x: -500, y: 220, zoom: 1.5 }, { width: 1000, height: 600 });
    const next = restoredViewport(view, { width: 375, height: 420 });
    expect(savedCanvasView(next, { width: 375, height: 420 })).toEqual(view);
    expect(next.zoom).toBe(1.5);
  });
  it('保持缩放并将中心主题几何中心定位到可视区域中心', () => {
    for (const zoom of [0.1, 0.75, 1, 2, 4]) {
      const root = { x: -125, y: 70, width: 150, height: 48 };
      const next = centeredViewport({ x: 1500, y: -700, zoom }, root, { width: 900, height: 600 });
      expect(next.zoom).toBe(zoom);
      expect(next.x + (root.x + root.width / 2) * zoom).toBe(450);
      expect(next.y + (root.y + root.height / 2) * zoom).toBe(300);
    }
  });
  it('小图、负坐标、大图及远距离平移时滚动位置可逆且滑块不越界', () => {
    for (const offset of [-10000, -100, 0, 500, 10000]) {
      for (const zoom of [0.1, 1, 4]) {
        for (const length of [100, 5000]) {
          const axis = scrollAxis(-300, length, 800, offset, zoom);
          expect(axis.fraction).toBeGreaterThanOrEqual(0);
          expect(axis.fraction).toBeLessThanOrEqual(1);
          expect(axis.visible).toBeGreaterThan(0);
          expect(axis.visible).toBeLessThan(1);
          expect(-(axis.min + axis.range * axis.fraction)).toBeCloseTo(offset);
        }
      }
    }
  });
});
