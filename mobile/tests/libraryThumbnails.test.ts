import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fitThumbnail } from '../src/geometry';

test('list thumbnails contain wide and tall maps without changing aspect ratio', () => {
  for (const width of [46, 58]) {
    for (const bounds of [{ x: -100, y: -20, width: 900, height: 55 }, { x: 44, y: -600, width: 55, height: 900 }]) {
      const size = { width, height: 38 };
      const view = fitThumbnail(bounds, size, 4);
      const left = view.x + bounds.x * view.zoom;
      const top = view.y + bounds.y * view.zoom;
      const right = left + bounds.width * view.zoom;
      const bottom = top + bounds.height * view.zoom;
      assert.ok(left >= 4 - 1e-9 && right <= size.width - 4 + 1e-9);
      assert.ok(top >= 4 - 1e-9 && bottom <= size.height - 4 + 1e-9);
      assert.ok(Math.abs(left + right - size.width) < 1e-9);
      assert.ok(Math.abs(top + bottom - size.height) < 1e-9);
    }
  }
});
