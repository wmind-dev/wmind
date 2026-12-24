import { IDBFactory } from 'fake-indexeddb';
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

it('activates the adapter at the real API entry point only for the demo flag', async () => {
  vi.stubEnv('VITE_WMIND_DEMO', '1');
  vi.stubGlobal('indexedDB', new IDBFactory());
  const network = vi.fn(() => { throw Error('Network forbidden'); });
  vi.stubGlobal('fetch', network);
  vi.resetModules();
  const { api, refreshSession, getAccessToken } = await import('@/lib/api/client');
  expect(await refreshSession()).toMatchObject({ user:{ uid:'wmind-demo-visitor', role:'user' } });
  expect(getAccessToken()).toEqual('demo-local-only');
  expect((await api.list('/maps')).items).toHaveLength(1);
  await expect(api.get('/admin/settings')).rejects.toMatchObject({ status:403 });
  expect(network).not.toHaveBeenCalled();
});
