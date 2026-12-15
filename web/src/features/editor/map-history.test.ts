import { expect, it } from 'vitest';
import { canRestoreRevision, previewImageSource } from './map-history';

it('only permits restore from the exact saved version and revision', () => {
  const saved = { version: 8, revision: 3, save: { status: 'saved' } };
  expect(canRestoreRevision(saved, 8, 3)).toBe(true);
  expect(canRestoreRevision(saved, 9, 3)).toBe(false);
  expect(canRestoreRevision(saved, 8, 4)).toBe(false);
  for (const status of ['dirty', 'saving', 'error', 'conflict']) {
    expect(canRestoreRevision({ ...saved, save: { status } }, 8, 3)).toBe(false);
  }
});

it('allows no remote, token-qualified or executable historical asset URL', () => {
  expect(previewImageSource('/uploads/file_456_a.png', false)).toBe('/uploads/file_456_a.png');
  expect(previewImageSource('/uploads/file_456_a.png', true)).toBeNull();
  expect(previewImageSource('data:image/png;base64,AAA=', true)).toContain('base64');
  for (const source of ['/uploads/test.png?share=outside', '//example.test/test.png', '/uploads/../test.png', 'data:image/svg+xml,unsafe']) {
    expect(previewImageSource(source, false)).toBeNull();
  }
});
