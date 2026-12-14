import { ensure, object, validId, type CloudClient } from './client';

const root = '/api/v1/shares';
export type OwnedShareLink = {
  uid: string; mapUid: string; mapTitle: string; url: string; hasPassword: boolean;
  /** Null can mean a protected legacy link without recoverable plaintext. */
  password: string | null; allowDownload: boolean; showNotes: boolean;
  createdAt: string; expiresAt: string | null; revokedAt: string | null;
  lastViewedAt: string | null; viewCount: number;
};
export type OwnedLinkUpdate = {
  password?: string | null; expiresInDays?: number; allowDownload?: boolean; showNotes?: boolean;
};
export type OwnedLinkQuery = { page?: number; pageSize?: number; mapUid?: string };
const integer = (v: unknown, min = 0): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= min;
const timestamp = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v));
const optionalTimestamp = (v: unknown): v is string | null => v === null || timestamp(v);
const validPassword = (v: unknown): v is string => typeof v === 'string' && v.trim() === v &&
  [...v].length >= 4 && [...v].length <= 64 && new TextEncoder().encode(v).length <= 72;

function ownedLink(v: unknown, server: string): OwnedShareLink {
  ensure(object(v) && validId(v.uid) && validId(v.mapUid) && typeof v.mapTitle === 'string' &&
    typeof v.token === 'string' && /^[A-Za-z0-9_-]{22}$/.test(v.token) &&
    typeof v.hasPassword === 'boolean' && typeof v.allowDownload === 'boolean' &&
    typeof v.showNotes === 'boolean' && timestamp(v.createdAt) && optionalTimestamp(v.expiresAt) &&
    optionalTimestamp(v.revokedAt) && optionalTimestamp(v.lastViewedAt) && integer(v.viewCount));
  // Never trust a response-provided external URL or append the owner's password.
  return { uid: v.uid, mapUid: v.mapUid, mapTitle: v.mapTitle, url: server + '/s/' + v.token,
    hasPassword: v.hasPassword, password: v.hasPassword && validPassword(v.password) ? v.password : null,
    allowDownload: v.allowDownload, showNotes: v.showNotes, createdAt: v.createdAt,
    expiresAt: v.expiresAt, revokedAt: v.revokedAt, lastViewedAt: v.lastViewedAt, viewCount: v.viewCount };
}

export async function listOwnedLinks(client: CloudClient,
  { page = 1, pageSize = 20, mapUid }: OwnedLinkQuery = {}, signal?: AbortSignal) {
  ensure(integer(page, 1) && page <= 2_147_483_647 && integer(pageSize, 1) && pageSize <= 100 &&
    (mapUid === undefined || validId(mapUid)), 'shareInvalid');
  const identity = client.identity();
  ensure(identity, 'reauth');
  const query = new URLSearchParams({ page: String(page), page_size: String(pageSize) });
  if (mapUid) query.set('map_uid', mapUid);
  const payload = await client.list(root + '?' + query.toString(), signal);
  ensure(object(payload) && Array.isArray(payload.data) && object(payload.pagination));
  const p = payload.pagination;
  ensure(p.page === page && p.pageSize === pageSize && integer(p.total) &&
    p.totalPages === Math.ceil(p.total / pageSize) && payload.data.length <= pageSize);
  const items = payload.data.map(v => ownedLink(v, identity.server));
  ensure(mapUid === undefined || items.every(link => link.mapUid === mapUid));
  return { items, pagination: { page, pageSize, total: p.total, totalPages: p.totalPages } };
}

export async function updateOwnedLink(client: CloudClient, uid: string,
  { password, expiresInDays, allowDownload, showNotes }: OwnedLinkUpdate, signal?: AbortSignal) {
  ensure(validId(uid) && (password === undefined || password === null || validPassword(password)) &&
    (expiresInDays === undefined || (integer(expiresInDays) && expiresInDays <= 3650)) &&
    (allowDownload === undefined || typeof allowDownload === 'boolean') &&
    (showNotes === undefined || typeof showNotes === 'boolean'), 'shareInvalid');
  const identity = client.identity();
  ensure(identity, 'reauth');
  const data = await client.request(root + '/' + uid, 'PATCH',
    { password, expiresInDays, allowDownload, showNotes }, false, signal);
  const link = ownedLink(data, identity.server);
  ensure(link.uid === uid);
  return link;
}

export async function revokeOwnedLink(client: CloudClient, uid: string, signal?: AbortSignal) {
  ensure(validId(uid), 'shareInvalid');
  await client.request(root + '/' + uid, 'DELETE', undefined, false, signal);
}
