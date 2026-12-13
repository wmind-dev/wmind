import { onlineManager } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { createAppQueryClient } from './query-client';

afterEach(() => {
  onlineManager.setOnline(true);
  vi.unstubAllGlobals();
});

it('桌面端断网仍能读取并保存本机导图', async () => {
  vi.stubGlobal('window', { __WMIND__: { mode: 'local' } });
  onlineManager.setOnline(false);
  const client = createAppQueryClient();
  await expect(client.fetchQuery({ queryKey: ['maps'], queryFn: async () => ['offline'] })).resolves.toEqual(['offline']);
  const mutation = client.getMutationCache().build(client, { mutationFn: async () => 'saved' });
  await expect(mutation.execute(undefined)).resolves.toBe('saved');
  client.clear();
});

it('网页端保留离线暂停', () => {
  const defaults = createAppQueryClient().getDefaultOptions();
  expect(defaults.queries?.networkMode).toBe('online');
  expect(defaults.mutations?.networkMode).toBe('online');
});
