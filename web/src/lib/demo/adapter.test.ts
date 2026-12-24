import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DemoAdapter } from './adapter';
import { DemoStorage } from './storage';
import { demoXmindImageSources, inlineUpload } from './asset';
import { buildXmind } from '@/editor/export/xmind';
import { buildExportContext, DEFAULT_EXPORT_OPTIONS } from '@/editor/export/context';
import { unzipSync } from 'fflate';
import { createDocument, createTopic } from '@/editor/model/create';
import type { MapDetail, MapSummary } from '@/lib/api/maps';
import type { AuthSession } from '@/lib/api/client';
import type { TemplateDetail } from '@/lib/api/templates';
import type { CustomTheme } from '@/lib/api/themes';
import type { WmindDocument } from '@/editor/model/types';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
let factory: IDBFactory;
let storage: DemoStorage;
let adapter: DemoAdapter;
let second: DemoStorage | undefined;
function req<T>(path: string, method = 'GET', body?: unknown) {
  return adapter.request(path, { method, body }).then(envelope => envelope.data as T);
}
function create(title = 'Local test') {
  return req<MapDetail>('/maps', 'POST', { title, document: createDocument({ title }) });
}

beforeEach(() => {
  factory = new IDBFactory();
  storage = new DemoStorage(factory);
  adapter = new DemoAdapter(storage);
  second = undefined;
  vi.stubGlobal('fetch', vi.fn(() => { throw Error('Network forbidden in demo'); }));
});
afterEach(async () => {
  expect(fetch).not.toHaveBeenCalled();
  await storage.close();
  await second?.close();
  vi.unstubAllGlobals();
});

describe('demo IndexedDB adapter', () => {
  it('seeds exactly once across simultaneous tabs and does not resurrect the sample after purge', async () => {
    second = new DemoStorage(factory);
    const other = new DemoAdapter(second);
    const [auth, list] = await Promise.all([
      req<AuthSession>('/auth/refresh', 'POST'),
      other.request('/maps'),
    ]);
    expect(auth.user.role).toBe('user');
    expect((list.data as MapSummary[])).toHaveLength(1);
    const sample = (await req<MapSummary[]>('/maps'))[0]!;
    await req('/maps/' + sample.uid, 'DELETE');
    await req('/trash', 'DELETE');
    await storage.close();
    storage = new DemoStorage(factory);
    adapter = new DemoAdapter(storage);
    expect(await req('/maps')).toEqual([]);
  });

  it('lists pagination summaries, content search, rename, duplicate and persisted content after reopening', async () => {
    const item = await create('Local map');
    const edited = structuredClone(item.document);
    edited.sheets[0]!.rootTopic.children.attached.push(createTopic({ title: 'Find me' }));
    await req('/maps/' + item.uid, 'PUT', { title: 'Local map', version: 1, document: edited });
    const list = await adapter.request('/maps?q=Find%20me&page=1&page_size=1');
    expect(list.pagination).toMatchObject({ total: 1, totalPages: 1 });
    expect(list.data).toMatchObject([{ uid: item.uid, nodeCount: 2, version: 2, matchSnippet: 'Find me' }]);
    expect((list.data as MapSummary[])[0]).not.toHaveProperty('document');
    await req('/maps/' + item.uid, 'PATCH', { title: 'Renamed' });
    const copy = await req<MapDetail>('/maps/' + item.uid + '/duplicate', 'POST');
    expect(copy.uid).not.toEqual(item.uid);
    expect(copy.title).toContain('Renamed');
    await storage.close();
    second = new DemoStorage(factory);
    const reopened = new DemoAdapter(second);
    expect((await reopened.request('/maps/' + item.uid)).data).toMatchObject({ title: 'Renamed', version: 2, document: edited });
  });

  it('serializes competing saves, reports version conflict, never overwrites newer content with stale view-only writes', async () => {
    const item = await create();
    const path = '/maps/' + item.uid;
    const winner = structuredClone(item.document);
    winner.sheets[0]!.rootTopic.title = 'First';
    const loser = structuredClone(item.document);
    loser.sheets[0]!.rootTopic.title = 'Second';
    second = new DemoStorage(factory);
    const other = new DemoAdapter(second);
    const writes = await Promise.allSettled([
      req(path, 'PUT', { title: item.title, version: 1, document: winner }),
      other.request(path, { method: 'PUT', body: { title: item.title, version: 1, document: loser } }),
    ]);
    expect(writes.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    const denied = writes.find(result => result.status === 'rejected') as PromiseRejectedResult;
    expect(denied.reason).toMatchObject({ code: 'MAP_VERSION_CONFLICT', status: 409, details: { currentVersion: 2 } });
    const before = await req<MapDetail>(path);
    const stale = structuredClone(item.document);
    stale.viewState = { activeSheetId: stale.sheets[0]!.id, sheets: { [stale.sheets[0]!.id]: { centerX: 20, centerY: 30, zoom: 1.1 } } };
    await req(path, 'PUT', { title: 'Stale', version: 1, document: stale, viewOnly: true });
    const after = await req<MapDetail>(path);
    expect(after.version).toEqual(2);
    expect(after.title).toEqual(before.title);
    expect(after.document.sheets).toEqual(before.document.sheets);
    expect(after.document.viewState).toEqual(stale.viewState);
    expect(await req(path + '/revisions/2')).toMatchObject({ document: before.document });
    expect((await req<{ document: WmindDocument }>(path + '/revisions/2')).document.viewState).toEqual(before.document.viewState);
  });

  it('retains saved map history and atomically restores a revision; stale restores cannot overwrite', async () => {
    const item = await create();
    const path = '/maps/' + item.uid;
    const changed = structuredClone(item.document);
    changed.sheets[0]!.rootTopic.title = 'Changed';
    await req(path, 'PUT', { title: item.title, document: changed, version: 1 });
    expect(await req(path + '/revisions')).toMatchObject({ currentVersion: 2, retention: 10, items: [{ version: 2 }, { version: 1 }] });
    expect(await req(path + '/revisions/1')).toMatchObject({ document: item.document });
    await expect(req(path + '/revisions/1/restore', 'POST', { expectedVersion: 1 })).rejects.toMatchObject({ status: 409 });
    expect(await req(path + '/revisions/1/restore', 'POST', { expectedVersion: 2 })).toMatchObject({ version: 3 });
    expect((await req<MapDetail>(path)).document).toEqual(item.document);
  });

  it('soft deletion, restore, permanent deletion and empty refuse to delete live maps', async () => {
    const keep = await create('keep');
    const item = await create('discard');
    await req('/maps/' + item.uid, 'DELETE');
    await expect(req('/maps/' + item.uid)).rejects.toMatchObject({ status: 404 });
    expect(await req('/trash')).toMatchObject([{ uid: item.uid, deleted: true, deletedAt: expect.any(String) }]);
    await req('/trash/' + item.uid + '/restore', 'POST');
    expect(await req('/maps/' + item.uid)).toMatchObject({ deleted: false });
    await expect(req('/trash/' + keep.uid, 'DELETE')).rejects.toMatchObject({ status: 404 });
    await req('/maps/' + item.uid, 'DELETE');
    await req('/trash/' + item.uid, 'DELETE');
    await req('/trash', 'DELETE');
    expect(await req('/trash')).toEqual([]);
    expect(await req('/maps/' + keep.uid)).toMatchObject({ uid: keep.uid });
  });

  it('persists templates, custom themes, document image and embedded attachment bytes independent of map deletion', async () => {
    const item = await create();
    const document = structuredClone(item.document);
    document.sheets[0]!.rootTopic.image = { src: PNG, width: 1, height: 1 };
    document.sheets[0]!.rootTopic.content = { attachments: [{ id: 'a', name: 'test.txt', kind: 'file', bytes: 3, data: 'YWJj' }] };
    document.sheets[0]!.rootTopic.children.attached.push({ ...createTopic(), image: { src: 'https://example.test/image.png', width: 40, height: 40 } });
    await req('/maps/' + item.uid, 'PUT', { title: item.title, version: 1, document });
    await req('/maps/' + item.uid + '/thumbnail', 'PUT', { thumbnailUrl: PNG });
    const template = await req<TemplateDetail>('/templates', 'POST', { mapUid: item.uid, name: 'Local template' });
    expect(template.thumbnailUrl).toBe(PNG);
    expect(template.document.sheets[0]!.rootTopic.children.attached[0]!.image).toBeNull();
    await req('/templates/' + template.uid, 'PATCH', { name: 'Renamed template' });
    const theme = await req<CustomTheme>('/themes', 'POST', { name: 'Local theme', config: document.theme });
    await req('/themes/' + theme.uid, 'PUT', { name: 'Renamed theme', config: document.theme });
    await req('/maps/' + item.uid, 'DELETE'); await req('/trash', 'DELETE');
    await storage.close();
    second = new DemoStorage(factory);
    const fresh = new DemoAdapter(second);
    expect((await fresh.request('/templates')).data).toMatchObject([{ name: 'Renamed template', thumbnailUrl: PNG }]);
    expect((await fresh.request('/templates/' + template.uid)).data).toMatchObject({
      document: { sheets: [{ rootTopic: { image: { src: PNG }, content: { attachments: [{ data: 'YWJj' }] } } }] },
    });
    expect((await fresh.request('/themes')).data).toMatchObject([{ name: 'Renamed theme', config: { id: theme.uid, category: 'custom' } }]);
    await fresh.request('/themes/' + theme.uid, { method:'DELETE' });
    await fresh.request('/templates/' + template.uid, { method:'DELETE' });
    expect((await fresh.request('/themes')).data).toEqual([]);
    expect((await fresh.request('/templates')).data).toEqual([]);
  });

  it('rolls back a failed database transaction and fails closed on unknown, alternate-base, or disabled requests', async () => {
    await expect(storage.transaction(['meta'], 'readwrite', async store => {
      await store.put('meta', { uid: 'uncommitted' }); throw Error('intentional abort');
    })).rejects.toThrow('intentional abort');
    expect(await storage.transaction(['meta'], 'readonly', store => store.get('meta','uncommitted'))).toBeUndefined();
    for (const path of ['/shares','/admin/settings','/ai/chat','/users/me','/unknown', 'https://example.test/admin']) {
      await expect(req(path)).rejects.toMatchObject({ status: 403 });
    }
    await expect(adapter.request('/maps', { base:'https://example.test' })).rejects.toMatchObject({status:403});
    const controller = new AbortController(); controller.abort();
    await expect(adapter.request('/maps', {signal: controller.signal})).rejects.toHaveProperty('name','AbortError');
  });

  it('returns demo config with editing enabled and server features disabled', async () => {
    expect(await req('/site/config')).toMatchObject({ aiEnabled: false, shareEnabled: false, registrationEnabled: false, importEnabled: true, exportEnabled: true, userTemplateEnabled: true });
  });

  it('image upload validates magic, decodes dimensions, supplies self-contained reusable data', async () => {
    const form = new FormData();
    const bytes = Uint8Array.from(atob(PNG.split(',')[1]!), char => char.charCodeAt(0));
    form.append('file', new Blob([bytes], {type:'text/plain'}), 'wrong.txt');
    const decode = vi.fn().mockResolvedValue({width: 1,height:1});
    const uploaded = await inlineUpload(form, decode);
    expect(uploaded).toMatchObject({url: PNG, width:1,height:1,format:'png',bytes:bytes.length});
    const bad = new FormData(); bad.append('file',new Blob(['<svg/>'],{type:'image/png'}));
    await expect(inlineUpload(bad, decode)).rejects.toMatchObject({code:'FILE_TYPE_NOT_ALLOWED'});
    await expect(inlineUpload(form, vi.fn().mockRejectedValue(Error('invalid image')))).rejects.toMatchObject({code:'FILE_TYPE_NOT_ALLOWED'});
  });

  it('packages the already-inline demo images into XMind without any image request', () => {
    const doc = createDocument({ title: 'Export' });
    doc.sheets[0]!.rootTopic.image = { src: PNG, width: 1, height: 1 };
    const ctx = buildExportContext(doc, doc.sheets[0]!.id, DEFAULT_EXPORT_OPTIONS);
    const result = buildXmind(doc, ctx, demoXmindImageSources(doc, new Map()));
    expect(result.images).toBe(1);
    expect(result.skippedImages).toBe(0);
    expect(unzipSync(result.bytes)['resources/image-1.png']).toEqual(Uint8Array.from(atob(PNG.split(',')[1]!), char => char.charCodeAt(0)));
  });

  it('returns independent documents, not mutable references shared with earlier callers', async () => {
    const item = await create();
    const before = (await req<MapDetail>('/maps/' + item.uid)).document;
    const original: WmindDocument = structuredClone(before);
    before.title = 'bad mutation';
    expect((await req<MapDetail>('/maps/' + item.uid)).document).toEqual(original);
  });
});
