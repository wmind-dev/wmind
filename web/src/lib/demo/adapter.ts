import i18n from '@/lib/i18n';
import { createDocument, createTopic } from '@/editor/model/create';
import { countNodes } from '@/editor/model/traverse';
import { searchSheet } from '@/editor/model/search';
import { isWmindDocument } from '@/editor/model/validate';
import type { Theme, Topic, WmindDocument } from '@/editor/model/types';
import { ApiError } from '@/lib/api/errors';
import type { AuthSession, CurrentUser } from '@/lib/api/client';
import type { MapDetail, MapSummary, SaveResult } from '@/lib/api/maps';
import type { TemplateDetail, TemplateSummary } from '@/lib/api/templates';
import type { CustomTheme } from '@/lib/api/themes';
import type { Pagination, SiteConfig } from '@/lib/api/types';
import { DemoStorage, type DemoStore, type Revision, type StoredMap } from './storage';
import { inlineUpload } from './asset';
import { isEmbeddedImage } from './mode';
import version from '../../../../VERSION?raw';

const HISTORY_LIMIT = 10;
const MAX_DOCUMENT_BYTES = 32 * 1024 * 1024;
const DEMO_USER: CurrentUser = {
  uid: 'wmind-demo-visitor', username: 'demo', nickname: 'Demo', email: '', avatarUrl: '',
  role: 'user', status: 'active',
};
export const demoSiteConfig: SiteConfig = {
  siteName: 'Wmind', brand: 'Wmind', logoUrl: '', description: '',
  registrationEnabled: false, passwordMinLength: 8, aiEnabled: false, shareEnabled: false,
  importEnabled: true, exportEnabled: true, userTemplateEnabled: true,
  shareDefaultExpireDays: 7, shareDefaultAllowDownload: false,
  mapHistoryRetention: HISTORY_LIMIT, version: version.trim(),
};

export interface DemoOptions {
  method?: string;
  base?: string;
  body?: unknown;
  signal?: AbortSignal | null;
}
interface Envelope<T = unknown> { data: T; pagination?: Pagination }
function ok<T>(data: T): Envelope<T> { return { data }; }
function fail(code: string, status = 400, details?: unknown): never {
  throw new ApiError({ error: { code, message: '', details } }, status);
}

const now = () => new Date().toISOString();
const uuid = () => 'demo-' + crypto.randomUUID();
const size = (doc: WmindDocument) => new TextEncoder().encode(JSON.stringify(doc)).byteLength;
function name(input: unknown): string {
  if (typeof input !== 'string' || !input.trim()) fail('VALIDATION_FAILED');
  return input.trim();
}
function object(input: unknown): Record<string, unknown> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) fail('BAD_REQUEST');
  return input as Record<string, unknown>;
}

/** Imported server-relative or remote image URLs cannot make an implicit request. */
function localDocument(input: unknown): WmindDocument {
  if (!isWmindDocument(input)) fail('DOCUMENT_INVALID');
  const document = structuredClone(input);
  const stack: Topic[] = [];
  for (const sheet of document.sheets) stack.push(sheet.rootTopic, ...sheet.floatingTopics);
  while (stack.length) {
    const topic = stack.pop()!;
    if (topic.image && !isEmbeddedImage(topic.image.src)) topic.image = null;
    if (topic.content?.equation && !isEmbeddedImage(topic.content.equation.src)) delete topic.content.equation;
    for (const child of topic.children.attached) stack.push(child);
    for (const child of topic.children.detached) stack.push(child);
  }
  if (size(document) > MAX_DOCUMENT_BYTES) fail('DOCUMENT_TOO_LARGE', 413);
  return document;
}

function revision(map: StoredMap): Revision {
  return { version: map.version, title: map.title, createdAt: map.updatedAt, sizeBytes: map.sizeBytes, document: map.document };
}
function appendRevision(map: StoredMap) {
  map.revisions = [...map.revisions.filter(item => item.version !== map.version), revision(map)].slice(-HISTORY_LIMIT);
}
function detail(map: StoredMap): MapDetail {
  const { revisions: _history, ...result } = map;
  return result;
}
function summary(map: StoredMap): MapSummary {
  const { document: _doc, ...result } = detail(map);
  return result;
}
function templateSummary(template: TemplateDetail): TemplateSummary {
  const { document: _doc, ...result } = template;
  return result;
}
function createMap(title: string, document: WmindDocument, thumbnailUrl = ''): StoredMap {
  const time = now();
  const map: StoredMap = {
    uid: uuid(), title, thumbnailUrl, document, deleted: false, version: 1,
    nodeCount: countNodes(document), sizeBytes: size(document), createdAt: time, updatedAt: time, revisions: [],
  };
  appendRevision(map);
  return map;
}
function sampleMap() {
  const zh = i18n.language?.toLowerCase().startsWith('zh');
  const title = zh ? '我的第一张思维导图' : 'My first mind map';
  const doc = createDocument({ title });
  doc.sheets[0]!.title = zh ? '画布 1' : 'Canvas 1';
  const groups = zh
    ? [['开始探索', '双击编辑主题', 'Tab 添加子主题', 'Enter 添加同级主题'], ['整理想法', '项目规划', '学习笔记'], ['个性化', '切换主题', '插入图片与附件'], ['带走成果', '导入文件', '导出导图']]
    : [['Explore', 'Double-click to edit', 'Tab adds a child', 'Enter adds a sibling'], ['Organize ideas', 'Plan a project', 'Take study notes'], ['Customize', 'Change the theme', 'Insert images and attachments'], ['Make it yours', 'Import files', 'Export your map']];
  for (const [group, ...items] of groups) {
    const branch = createTopic({ title: group });
    branch.children.attached = items.map(title => createTopic({ title }));
    doc.sheets[0]!.rootTopic.children.attached.push(branch);
  }
  return createMap(title, doc);
}
function paginate<T>(items: T[], params: URLSearchParams): Envelope<T[]> {
  const page = Math.max(1, parseInt(params.get('page') ?? '1', 10) || 1);
  const pageSize = Math.min(100, Math.max(1, parseInt(params.get('page_size') ?? '20', 10) || 20));
  return { data: items.slice((page - 1) * pageSize, page * pageSize),
    pagination: { page, pageSize, total: items.length, totalPages: Math.max(1, Math.ceil(items.length / pageSize)) } };
}
function conflict(map: StoredMap, version: unknown) {
  if (version !== map.version) fail('MAP_VERSION_CONFLICT', 409, { currentVersion: map.version, currentUpdatedAt: map.updatedAt });
}
function updateContent(map: StoredMap, title: string, document: WmindDocument): SaveResult {
  map.title = title;
  map.document = document;
  map.nodeCount = countNodes(document);
  map.sizeBytes = size(document);
  map.version += 1;
  map.updatedAt = now();
  appendRevision(map);
  return saveResult(map);
}
function saveResult(map: StoredMap): SaveResult {
  return { uid: map.uid, version: map.version, nodeCount: map.nodeCount, updatedAt: map.updatedAt };
}
async function activeMap(store: DemoStore, uid: string, deleted = false): Promise<StoredMap> {
  const map = await store.get('maps', uid);
  if (!map || map.deleted !== deleted) fail('MAP_NOT_FOUND', 404);
  return map;
}

/** Same envelope as the HTTP client; only known local routes can succeed. */
export class DemoAdapter {
  constructor(private readonly storage: DemoStorage) {}

  private seeded?: Promise<void>;
  private seed() {
    this.seeded ??= this.storage.transaction(['meta', 'maps'], 'readwrite', async store => {
      if (await store.get('meta', 'seeded')) return;
      await store.put('maps', sampleMap());
      await store.put('meta', { uid: 'seeded' });
    }).catch(error => { this.seeded = undefined; throw error; });
    return this.seeded;
  }

  async request(path: string, options: DemoOptions = {}): Promise<Envelope> {
    options.signal?.throwIfAborted();
    const method = (options.method ?? 'GET').toUpperCase();
    if ((options.base && options.base !== '/api/v1') || !path.startsWith('/') || path.startsWith('//')) fail('AUTH_FORBIDDEN', 403);
    const url = new URL(path, 'https://wmind-demo.invalid');
    const [area, uid = '', action = '', tail = '', extra = ''] = url.pathname.slice(1).split('/').map(decodeURIComponent);
    const exact = (...segments: string[]) => url.pathname === '/' + segments.map(encodeURIComponent).join('/');
    const body = () => object(options.body);
    if (method === 'GET' && exact('site', 'config')) return ok(demoSiteConfig);
    if (method === 'POST' && exact('auth', 'refresh')) {
      await this.seed();
      const session: AuthSession = { accessToken: 'demo-local-only', expiresIn: 3600, user: DEMO_USER };
      return ok(session);
    }
    if (method === 'GET' && exact('auth', 'me')) { await this.seed(); return ok(DEMO_USER); }
    if (method === 'POST' && exact('files')) return ok(await inlineUpload(options.body));
    if (!['maps', 'trash', 'templates', 'themes'].includes(area ?? '')) fail('AUTH_FORBIDDEN', 403);
    await this.seed();

    // GET paths run in read-only transactions; write paths serialize across tabs.
    const mode = method === 'GET' ? 'readonly' : 'readwrite';
    if (area === 'maps' || area === 'trash') {
      return this.storage.transaction(['maps'], mode, async store => {
        if (method === 'GET' && !uid && exact(area)) {
          const trash = area === 'trash';
          const keyword = (url.searchParams.get('q') ?? '').trim();
          const filter = keyword.toLowerCase();
          const sort = url.searchParams.get('sort');
          const found: MapSummary[] = [];
          for (const map of await store.all('maps')) {
            if (map.deleted !== trash) continue;
            const item = summary(map);
            if (filter && !item.title.toLowerCase().includes(filter)) {
              const hit = map.document.sheets.flatMap(sheet => searchSheet(sheet, keyword))[0];
              if (!hit) continue;
              item.matchSnippet = hit.text.slice(0, 300);
            }
            found.push(item);
          }
          found.sort((a, b) => trash ? (b.deletedAt ?? '').localeCompare(a.deletedAt ?? '') :
            sort === 'title' ? a.title.localeCompare(b.title) :
              sort === 'created' ? b.createdAt.localeCompare(a.createdAt) : b.updatedAt.localeCompare(a.updatedAt));
          return paginate(found, url.searchParams);
        }
        if (area === 'trash') {
          if (method === 'DELETE' && exact('trash')) {
            for (const map of await store.all('maps')) if (map.deleted) await store.delete('maps', map.uid);
            return ok(undefined);
          }
          if (uid) {
            const map = await activeMap(store, uid, true);
            if (method === 'POST' && exact('trash', uid, 'restore')) {
              map.deleted = false; delete map.deletedAt; delete map.expiresAt;
              await store.put('maps', map); return ok(summary(map));
            }
            if (method === 'DELETE' && exact('trash', uid)) { await store.delete('maps', uid); return ok(undefined); }
          }
          return fail('RESOURCE_NOT_FOUND', 404);
        }
        if (method === 'POST' && exact('maps')) {
          const input = body();
          const map = createMap(name(input.title), localDocument(input.document));
          await store.put('maps', map);
          return ok(detail(map));
        }
        if (!uid) return fail('RESOURCE_NOT_FOUND', 404);
        const map = await activeMap(store, uid);
        if (exact('maps', uid)) {
          if (method === 'GET') return ok(detail(map));
          if (method === 'PUT') {
            const input = body();
            const doc = localDocument(input.document);
            if (input.viewOnly === true) {
              // Latest content wins; stale pan/zoom writes update only the view.
              map.document = { ...map.document }; // Do not mutate a shared historical snapshot.
              if (doc.viewState) map.document.viewState = doc.viewState;
              else delete map.document.viewState;
              map.sizeBytes = size(map.document);
            } else {
              const title = name(input.title);
              conflict(map, input.version);
              const { viewState: _old, ...oldContent } = map.document;
              const { viewState: _next, ...newContent } = doc;
              if (title === map.title && JSON.stringify(oldContent) === JSON.stringify(newContent)) {
                map.document = doc;
                map.sizeBytes = size(doc);
              } else updateContent(map, title, doc);
            }
            await store.put('maps', map); return ok(saveResult(map));
          }
          if (method === 'PATCH') {
            const title = name(body().title);
            if (title !== map.title) { map.title = title; map.updatedAt = now(); await store.put('maps', map); }
            return ok(summary(map));
          }
          if (method === 'DELETE') {
            map.deleted = true; map.deletedAt = now();
            await store.put('maps', map); return ok(undefined);
          }
        }
        if (method === 'POST' && exact('maps', uid, 'duplicate')) {
          const copy = createMap(map.title + (i18n.language?.startsWith('zh') ? ' 副本' : ' copy'), map.document, map.thumbnailUrl);
          await store.put('maps', copy); return ok(detail(copy));
        }
        if (method === 'PUT' && exact('maps', uid, 'thumbnail')) {
          const src = body().thumbnailUrl;
          if (typeof src !== 'string' || (src !== '' && !isEmbeddedImage(src))) return fail('VALIDATION_FAILED');
          map.thumbnailUrl = src; await store.put('maps', map); return ok(undefined);
        }
        if (action === 'revisions' && (!extra || extra === 'restore')) {
          if (method === 'GET' && exact('maps', uid, 'revisions')) {
            const history = map.revisions.slice().reverse().map(({ document: _doc, ...item }) => item);
            const page = paginate(history, url.searchParams);
            return ok({ items: page.data, currentVersion: map.version, retention: HISTORY_LIMIT, hasMore: page.pagination!.page < page.pagination!.totalPages });
          }
          const snapshot = map.revisions.find(item => item.version === Number(tail));
          if (!snapshot) return fail('MAP_NOT_FOUND', 404);
          if (method === 'GET' && exact('maps', uid, 'revisions', tail)) return ok(snapshot);
          if (method === 'POST' && exact('maps', uid, 'revisions', tail, 'restore')) {
            conflict(map, body().expectedVersion);
            const restored = updateContent(map, snapshot.title, snapshot.document);
            await store.put('maps', map); return ok(restored);
          }
        }
        return fail('RESOURCE_NOT_FOUND', 404);
      });
    }

    if (area === 'templates') {
      return this.storage.transaction(['maps', 'templates'], mode, async store => {
        if (method === 'GET' && exact('templates')) return ok((await store.all('templates')).map(templateSummary));
        if (method === 'POST' && exact('templates')) {
          const input = body();
          const map = await activeMap(store, String(input.mapUid));
          const time = now();
          const item: TemplateDetail = {
            uid: uuid(), name: name(input.name), category: 'user', structure: map.document.sheets[0]!.structure,
            thumbnailUrl: map.thumbnailUrl, isBuiltin: false, document: map.document, createdAt: time, updatedAt: time,
          };
          await store.put('templates', item); return ok(item);
        }
        if (!uid || !exact('templates', uid)) return fail('RESOURCE_NOT_FOUND', 404);
        const item = await store.get('templates', uid);
        if (!item) return fail('TEMPLATE_NOT_FOUND', 404);
        if (method === 'GET') return ok(item);
        if (method === 'PATCH') {
          item.name = name(body().name); item.updatedAt = now();
          await store.put('templates', item); return ok(templateSummary(item));
        }
        if (method === 'DELETE') { await store.delete('templates', uid); return ok(undefined); }
        return fail('RESOURCE_NOT_FOUND', 404);
      });
    }
    return this.storage.transaction(['themes'], mode, async store => {
      if (method === 'GET' && exact('themes')) {
        const data = (await store.all('themes')).sort((a,b) => a.createdAt.localeCompare(b.createdAt));
        return { data, pagination: { page: 1, pageSize: data.length, total: data.length, totalPages: 1 } };
      }
      if (method === 'POST' && exact('themes')) {
        const input = body();
        if ((await store.all('themes')).length >= 50) return fail('THEME_LIMIT_REACHED', 403);
        const id = uuid();
        const title = name(input.name);
        const time = now();
        const item: CustomTheme = { uid: id, name: title, category: 'custom', config: {
          ...(object(input.config) as unknown as Theme), id, name: title, category: 'custom',
        }, sortOrder: 0, createdAt: time, updatedAt: time };
        await store.put('themes', item); return ok(item);
      }
      if (!uid || !exact('themes', uid)) return fail('RESOURCE_NOT_FOUND', 404);
      const item = await store.get('themes', uid);
      if (!item) return fail('THEME_NOT_FOUND', 404);
      if (method === 'PUT') {
        const input = body(); item.name = name(input.name);
        item.config = { ...(object(input.config) as unknown as Theme), id: uid, name: item.name, category: 'custom' };
        item.updatedAt = now();
        await store.put('themes', item); return ok(item);
      }
      if (method === 'DELETE') { await store.delete('themes', uid); return ok(undefined); }
      return fail('RESOURCE_NOT_FOUND', 404);
    });
  }
}

let singleton: DemoAdapter | undefined;
export function requestDemo(path: string, options: DemoOptions): Promise<Envelope> {
  singleton ??= new DemoAdapter(new DemoStorage(indexedDB));
  return singleton.request(path, options);
}
