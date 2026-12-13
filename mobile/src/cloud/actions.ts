import { createDocument, createTopic } from '@/editor/model/create';
import type { Topic } from '@/editor/model/types';
import { CloudClient, ensure, object, validId } from './client';
import { pageSize, type Sync } from './sync';

const api = '/api/v1';
const sessionId = (s: unknown): s is string => typeof s === 'string' && /^[a-f0-9]{32}$/.test(s);
export async function devices(client: CloudClient) {
  const raw = await client.request(api + '/auth/sessions');
  ensure(object(raw) && Array.isArray(raw.sessions));
  return raw.sessions.map((s: unknown) => {
    ensure(object(s) && sessionId(s.id) && typeof s.device === 'string' && typeof s.lastActiveAt === 'string'
      && typeof s.platform === 'string' && typeof s.current === 'boolean');
    return { id: s.id, device: s.device || s.platform, lastActiveAt: s.lastActiveAt, current: s.current };
  });
}
export async function revokeDevice(client: CloudClient, device: { id: string; current: boolean }) {
  ensure(!device.current && sessionId(device.id), 'denied');
  await client.request(api + '/auth/sessions/' + device.id, 'DELETE');
}
export async function security(client: CloudClient) {
  const data = await client.request(api + '/auth/2fa/status');
  ensure(object(data) && typeof data.enabled === 'boolean' && typeof data.recoveryCodesRemaining === 'number');
  return { enabled: data.enabled, remaining: data.recoveryCodesRemaining };
}
export async function trash(client: CloudClient, page = 1) {
  ensure(Number.isSafeInteger(page) && page > 0);
  const data = await client.request(api + '/trash?page=' + page + '&page_size=' + pageSize);
  ensure(Array.isArray(data));
  return data.map((v: unknown) => {
    ensure(object(v) && validId(v.uid) && v.deleted === true && typeof v.title === 'string');
    return { uid: v.uid, title: v.title, expiresAt: typeof v.expiresAt === 'string' ? v.expiresAt : null };
  });
}
export async function restoreMap(client: CloudClient, uid: string) {
  ensure(validId(uid));
  const data = await client.request(api + '/trash/' + uid + '/restore', 'POST');
  ensure(object(data) && data.uid === uid && data.deleted === false);
}

export type ShareSettings = {
  password: string; allowDownload: boolean; showNotes: boolean; expiresInDays: 1 | 7 | 30;
};
export type ShareLink = {
  uid: string; mapUid: string; url: string; created: string; expires: string | null;
  revoked: boolean; hasPassword: boolean; allowDownload: boolean; showNotes: boolean;
};
function link(value: unknown, mapUid: string, site: string): ShareLink {
  ensure(object(value) && value.mapUid === mapUid && validId(value.uid) && typeof value.token === 'string'
    && /^[A-Za-z0-9_-]{22}$/.test(value.token) && typeof value.createdAt === 'string'
    && typeof value.hasPassword === 'boolean' && typeof value.allowDownload === 'boolean'
    && typeof value.showNotes === 'boolean' && (value.expiresAt === null || typeof value.expiresAt === 'string'));
  // Never pass a response-provided arbitrary URL or the owner's password to the system share sheet.
  return { uid: value.uid, mapUid, url: site + '/s/' + value.token, created: value.createdAt, expires: value.expiresAt,
    revoked: !!value.revokedAt, hasPassword: value.hasPassword, allowDownload: value.allowDownload, showNotes: value.showNotes };
}
export async function links(client: CloudClient, sync: Sync, key: string) {
  const { remote, server } = sync.owned(key);
  const data = await client.request(api + '/maps/' + remote + '/shares');
  ensure(Array.isArray(data));
  return data.map(v => link(v, remote, server)).filter(v => !v.revoked);
}
export async function createLink(client: CloudClient, sync: Sync, key: string, options: ShareSettings) {
  const { password, expiresInDays, showNotes, allowDownload } = options;
  ensure([1, 7, 30].includes(expiresInDays) && typeof showNotes === 'boolean' && typeof allowDownload === 'boolean' &&
    (!password || (password.trim() === password && [...password].length >= 4 && [...password].length <= 64 && new TextEncoder().encode(password).length <= 72)),
    'shareInvalid');
  const uid = await sync.checkSynced(key);
  const { server, remote } = sync.owned(key);
  ensure(uid === remote, 'changed');
  const data = await client.request(api + '/maps/' + uid + '/shares', 'POST',
    { password, expiresInDays, showNotes, allowDownload });
  return link(data, uid, server);
}
export async function revokeLink(client: CloudClient, sync: Sync, key: string, share: ShareLink) {
  ensure(sync.owned(key).remote === share.mapUid && validId(share.uid), 'changed');
  await client.request(api + '/shares/' + share.uid, 'DELETE');
}

// Prompt-only endpoint. No editor state, provider key, existing map, or file can enter this request.
export async function generate(client: CloudClient, prompt: string) {
  ensure(prompt.trim().length && prompt.length <= 10000, 'aiFailed');
  const result = await client.request(api + '/ai/generate', 'POST', { prompt: prompt.trim() });
  let count = 0;
  function convert(node: unknown, depth: number): Topic {
    ensure(object(node) && typeof node.title === 'string' && node.title.trim() && node.title.length <= 2000
      && (node.children == null || Array.isArray(node.children)) && ++count <= 500 && depth <= 12, 'aiFailed');
    const topic = createTopic({ title: node.title });
    topic.children.attached = (node.children ?? []).map(child => convert(child, depth + 1));
    return topic;
  }
  const root = convert(result, 1);
  const doc = createDocument({ title: root.title });
  doc.sheets[0].rootTopic = root;
  return doc;
}
