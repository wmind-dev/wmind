import { fromByteArray } from 'base64-js';
import { ulid } from '@/editor/model/ids';
import type { WmindDocument, TopicImage } from '@/editor/model/types';
import { decodeMap, maxBytes } from '../documents';
import { columns, type Entry, type Library } from '../library';
import { CloudClient, CloudError, ensure, object, validId, type Identity } from './client';

const maps = '/api/v1/maps';
export const pageSize = 25;
export type CloudMap = {
  uid: string; version: number; documentHash: string; title: string; nodeCount: number; updatedAt: string;
};
type Remote = CloudMap & { document: WmindDocument };
type Local = Entry & { document: WmindDocument };
type Binding = {
  local: string; server: string; owner: string; remote: string; version: number; hash: string;
  title: string; digest: string; rev: number; assets: string; syncedAt: number; conflict: number;
};
export type Conflict = { kind: 'conflict'; key: string; rev: number; remote: CloudMap; generation: number };
export type Decision = 'local' | 'cloud' | 'copy';
export type Outcome = Conflict | { kind: 'uploaded' | 'downloaded' | 'matched' | 'copied'; key: string };
export type Status = 'unbound' | 'other' | 'pending' | 'conflict' | 'modified' | 'synced';
const imageKey = /^\/uploads\/(?:file_(?:[1-9][0-9]*_)?[a-f0-9]{32}\.(?:png|jpg|gif|webp)|avatar_[0-9A-HJKMNP-TV-Z]{26}_[0-9A-HJKMNP-TV-Z]{26}\.png)$/;
function sha(input: string) {
  const forge = require('node-forge') as typeof import('node-forge');
  return forge.md.sha256.create().update(input, 'utf8').digest().toHex();
}
function digest({ viewState: _ignored, ...doc }: WmindDocument) {
  // Local baselines are independent of the server's canonical hash. Ignore viewport-only edits
  // and key order but keep title, extensions, attachments and all topic content.
  return sha(JSON.stringify(doc, (_, v: unknown) => object(v)
    ? Object.fromEntries(Object.keys(v).sort().map(key => [key, v[key]])) : v));
}

function parse(body: string) {
  try {
    const { document, warnings } = decodeMap(body);
    ensure(!warnings.length, 'unsupported');
    return document;
  } catch { throw new CloudError('unsupported'); }
}
function readSummary(value: unknown, uid?: string): CloudMap {
  ensure(object(value) && validId(value.uid) && (!uid || value.uid === uid) &&
    typeof value.version === 'number' && Number.isSafeInteger(value.version) && value.version > 0 &&
    typeof value.documentHash === 'string' && /^[a-f0-9]{64}$/i.test(value.documentHash) &&
    typeof value.title === 'string' && typeof value.nodeCount === 'number' && typeof value.updatedAt === 'string');
  ensure(!value.deleted, 'missing');
  return { uid: value.uid, title: value.title, version: value.version, nodeCount: value.nodeCount,
    documentHash: value.documentHash, updatedAt: value.updatedAt };
}
function readDetail(value: unknown, uid: string): Remote {
  const header = readSummary(value, uid);
  ensure(object(value) && object(value.document));
  const raw = JSON.stringify(value.document);
  ensure(new TextEncoder().encode(raw).length <= maxBytes, 'tooLarge');
  // A rename may only update the map header.
  return { ...header, document: { ...parse(raw), title: header.title } };
}
function* images(doc: WmindDocument): Generator<TopicImage> {
  const topics = doc.sheets.flatMap(s => [s.rootTopic, ...s.floatingTopics]);
  while (topics.length) {
    const topic = topics.pop()!;
    if (topic.image) yield topic.image;
    if (topic.content?.equation) yield topic.content.equation;
    topics.push(...topic.children.attached, ...topic.children.detached);
  }
}

async function downloadAssets(client: CloudClient, remote: Remote) {
  const cache = new Map<string, string>();
  const index: Record<string, string> = {};
  let budget = maxBytes - new TextEncoder().encode(JSON.stringify(remote.document)).length;
  for (const image of images(remote.document)) {
    const src = image.src;
    // No remote URLs or redirects, and no credentials on an arbitrary document-provided path.
    if (!src.startsWith('/uploads/')) continue;
    ensure(imageKey.test(src), 'imageFailed');
    let uri = cache.get(src);
    if (!uri) {
      const bytes = await client.request(src, 'GET', undefined, true).catch(e => {
        if (e instanceof CloudError && (e.code === 'reauth' || e.code === 'cancelled')) throw e;
        throw new CloudError('imageFailed');
      });
      ensure(bytes instanceof Uint8Array && bytes.length > 0 && bytes.length * 4 / 3 <= budget, 'tooLarge');
      const ext = src.split('.').pop();
      uri = 'data:image/' + (ext === 'jpg' ? 'jpeg' : ext) + ';base64,' + fromByteArray(bytes);
      cache.set(src, uri);
      index[sha(uri)] = src;
    }
    budget -= uri.length - src.length;
    ensure(budget >= 0, 'tooLarge');
    image.src = uri;
  }
  return JSON.stringify(index);
}
// Restore only paths previously received for this exact server/account/map and identical bytes.
// All other embedded images and attachments stay portable with the document.
function forUpload(local: Local, binding: Binding) {
  const document = JSON.parse(JSON.stringify(local.document)) as WmindDocument;
  const index: unknown = JSON.parse(binding.assets);
  ensure(object(index), 'saveFailed');
  for (const image of images(document)) {
    if (image.src.startsWith('/uploads/')) throw new CloudError('imageFailed');
    if (!image.src.startsWith('data:') || binding.assets === '{}') continue;
    const src = index[sha(image.src)];
    if (typeof src === 'string' && imageKey.test(src)) image.src = src;
  }
  return document;
}
function same(a: CloudMap, b: CloudMap) {
  return a.uid === b.uid && a.version === b.version && a.documentHash === b.documentHash && a.title === b.title;
}

export function openSync(library: Library, client: CloudClient) {
  const { db } = library;
  db.execSync('PRAGMA foreign_keys=ON; CREATE TABLE IF NOT EXISTS cloud_maps (' +
    'local TEXT PRIMARY KEY REFERENCES maps(key) ON DELETE CASCADE,server TEXT NOT NULL,owner TEXT NOT NULL,' +
    'remote TEXT NOT NULL,version INTEGER NOT NULL DEFAULT 0,hash TEXT NOT NULL DEFAULT \'\',title TEXT NOT NULL DEFAULT \'\',' +
    'digest TEXT NOT NULL DEFAULT \'\',rev INTEGER NOT NULL DEFAULT 0,assets TEXT NOT NULL DEFAULT \'{}\',' +
    'syncedAt INTEGER NOT NULL DEFAULT 0,conflict INTEGER NOT NULL DEFAULT 0, UNIQUE(server,owner,remote));');
  function transaction<T>(work: () => T) {
    db.execSync('BEGIN IMMEDIATE');
    try { const result = work(); db.execSync('COMMIT'); return result; }
    catch (e) { db.execSync('ROLLBACK'); throw e; }
  }
  function binding(key: string) {
    return db.getFirstSync<Binding>('SELECT * FROM cloud_maps WHERE local=?', key);
  }
  function active() {
    const identity = client.identity();
    ensure(identity, 'reauth');
    return identity;
  }
  function owns(b: Binding, identity = client.identity()) {
    return identity && identity.server === b.server && identity.uid === b.owner;
  }
  function owned(key: string) {
    const b = binding(key);
    ensure(b && validId(b.remote), 'notSynced');
    ensure(owns(b, active()), 'wrongAccount');
    return b;
  }
  function status(entry: Entry): Status {
    const b = binding(entry.key);
    if (!b) return 'unbound';
    if (!owns(b)) return 'other';
    if (b.conflict) return 'conflict';
    if (!b.version) return 'pending';
    return b.rev === entry.rev ? 'synced' : 'modified';
  }
  function local(key: string) {
    const row = db.getFirstSync<Entry & { body: string }>('SELECT * FROM maps WHERE key=?', key);
    ensure(row, 'changed');
    const { body, ...info } = row;
    return { ...info, document: parse(body) };
  }
  function unchanged(item: Local, b: Binding) {
    const current = owned(item.key);
    const rev = db.getFirstSync<{rev: number}>('SELECT rev FROM maps WHERE key=?', item.key);
    ensure(rev?.rev === item.rev && current.remote === b.remote && current.version === b.version
      && current.hash === b.hash && current.rev === b.rev, 'changed');
  }
  function find(uid: string) {
    const id = active();
    return db.getFirstSync<{local: string}>('SELECT local FROM cloud_maps WHERE server=? AND owner=? AND remote=?',
      id.server, id.uid, uid)?.local;
  }
  function reserve(key: string, uid: string, id: Identity) {
    ensure(validId(uid) && !binding(key) && !find(uid), 'changed');
    db.runSync('INSERT INTO cloud_maps (local,server,owner,remote) VALUES (?,?,?,?)', key, id.server, id.uid, uid);
    return owned(key);
  }
  function remember(item: Local, head: CloudMap, assets: string) {
    const b = owned(item.key);
    ensure(b.remote === head.uid, 'changed');
    ensure(db.runSync('UPDATE cloud_maps SET version=?,hash=?,title=?,digest=?,rev=?,assets=?,syncedAt=?,conflict=0 WHERE local=?',
      head.version, head.documentHash, head.title, digest(item.document), item.rev, assets, Date.now(), item.key).changes, 'changed');
  }
  async function list(page = 1) {
    ensure(Number.isSafeInteger(page) && page > 0);
    const data = await client.request(maps + '?page=' + page + '&page_size=' + pageSize);
    ensure(Array.isArray(data));
    return data.map(v => readSummary(v));
  }
  async function fetchDetail(uid: string) {
    ensure(validId(uid));
    return readDetail(await client.request(maps + '/' + uid), uid);
  }
  async function download(uid: string): Promise<Outcome> {
    const id = active();
    ensure(!find(uid), 'changed');
    const remote = await fetchDetail(uid);
    const assets = await downloadAssets(client, remote);
    return transaction(() => {
      const key = library.insert(remote.document);
      reserve(key, uid, id);
      remember(local(key), remote, assets);
      return { kind: 'downloaded', key };
    });
  }
  async function pull(item: Local, b: Binding, remote: Remote, copyTitle?: string): Promise<Outcome> {
    const assets = await downloadAssets(client, remote);
    return transaction(() => {
      unchanged(item, b);
      if (copyTitle) library.insert({ ...item.document, title: copyTitle });
      ensure(db.runSync('UPDATE maps SET rev=rev+1,title=?,updated=?,nodes=?,sheets=?,body=? WHERE key=? AND rev=?',
        ...columns(remote.document), item.key, item.rev).changes, 'changed');
      remember(local(item.key), remote, assets);
      return { kind: copyTitle ? 'copied' : 'downloaded', key: item.key };
    });
  }
  async function push(item: Local, b: Binding, head: CloudMap): Promise<Outcome> {
    unchanged(item, b);
    const response = await client.request(maps + '/' + b.remote, 'PUT',
      { title: item.title, version: head.version, document: forUpload(item, b) });
    ensure(object(response));
    const updated = readSummary({ ...response, title: item.title }, b.remote);
    ensure(updated.version >= head.version, 'changed');
    unchanged(item, b);
    remember(item, updated, b.assets);
    return { kind: 'uploaded', key: item.key };
  }
  function conflict(item: Local, head: CloudMap): Conflict {
    db.runSync('UPDATE cloud_maps SET conflict=1 WHERE local=?', item.key);
    return { kind: 'conflict', key: item.key, rev: item.rev, generation: client.generation, remote: readSummary(head) };
  }
  async function sync(key: string, uploadNew = false): Promise<Outcome> {
    const id = active();
    const item = local(key);
    if (!binding(key)) {
      ensure(uploadNew, 'notSynced');
      // Reserve a fresh remote UID before POST. A lost reply or process death is safe to retry.
      reserve(key, ulid(), id);
    }
    const b = owned(key);
    if (!b.version) {
      const document = forUpload(item, b);
      const remote = readDetail(await client.request(maps, 'POST', { uid: b.remote, title: item.title, document }), b.remote);
      unchanged(item, b);
      if (digest(document) !== digest(remote.document)) return conflict(item, remote);
      remember(item, remote, b.assets);
      return { kind: 'uploaded', key };
    }
    const remote = await fetchDetail(b.remote);
    unchanged(item, b);
    const localChanged = b.rev !== item.rev && b.digest !== digest(item.document);
    const cloudChanged = b.hash !== remote.documentHash || b.title !== remote.title;
    if (!cloudChanged && localChanged) return push(item, b, remote);
    if (cloudChanged) {
      if (!localChanged) return pull(item, b, remote);
      // A failed response after a successful PUT is a match, not a conflict.
      if (digest(forUpload(item, b)) !== digest(remote.document)) return conflict(item, remote);
    }
    remember(item, remote, b.assets);
    return { kind: 'matched', key };
  }
  async function resolve(snapshot: Conflict, choice: Decision, copyTitle?: string) {
    ensure(client.generation === snapshot.generation, 'changed');
    const b = owned(snapshot.key);
    const item = local(snapshot.key);
    ensure(item.rev === snapshot.rev && b.remote === snapshot.remote.uid && b.conflict, 'changed');
    const remote = await fetchDetail(b.remote);
    ensure(same(remote, snapshot.remote), 'changed');
    if (choice === 'local') return push(item, b, remote);
    ensure(choice === 'cloud' || (choice === 'copy' && copyTitle?.trim()), 'changed');
    return pull(item, b, remote, choice === 'copy' ? copyTitle : undefined);
  }
  async function checkSynced(key: string) {
    const b = owned(key);
    const item = local(key);
    ensure(b.version && !b.conflict && item.rev === b.rev, 'notSynced');
    const remote = await fetchDetail(b.remote);
    unchanged(item, b);
    ensure(b.version === remote.version && b.hash === remote.documentHash && b.title === remote.title, 'notSynced');
    return b.remote;
  }
  function recent() {
    const id = active();
    return db.getAllSync<{ local: string; title: string; syncedAt: number; version: number }>(
      'SELECT b.local,m.title,b.syncedAt,b.version FROM cloud_maps b JOIN maps m ON b.local=m.key ' +
      'WHERE server=? AND owner=? AND syncedAt>0 ORDER BY syncedAt DESC LIMIT 8', id.server, id.uid);
  }
  return { status, owned, find, list, download, sync, resolve, checkSynced, recent };
}
export type Sync = ReturnType<typeof openSync>;
