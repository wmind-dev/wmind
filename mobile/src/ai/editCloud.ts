import type { AIEditContext } from '@/editor/commands/ai-edit';
import { ensure, object, validId, type CloudClient } from '../cloud/client';
import { decodeEditResult, publicSummary } from './editReply';

const root = '/api/v1/ai/sessions';
const validSession = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{32}$/.test(v);
export type EditSession = {
  uid: string; kind: 'edit'; title: string; mapUid: string; sheetId: string; version: number; updatedAt: number;
};
export type EditHistory = { reasoningSummary?: string; requestId: string; prompt: string; status: EditStatus; reply: string; sequence: number };
const modes = ['ready', 'pending_confirmation', 'applied', 'cancelled', 'failed', 'running'] as const;
type EditStatus = typeof modes[number];

function session(input: unknown): EditSession {
  ensure(object(input) && validSession(input.uid) && input.kind === 'edit' && validId(input.mapUid) &&
    typeof input.sheetId === 'string' && typeof input.title === 'string' && typeof input.updatedAt === 'number'
    && typeof input.version === 'number' && Number.isSafeInteger(input.version) && input.version >= 0);
  return { uid: input.uid, kind: 'edit', mapUid: input.mapUid, sheetId: input.sheetId,
    version: input.version, title: input.title, updatedAt: input.updatedAt };
}

function history(input: unknown): EditHistory {
  ensure(object(input) && typeof input.requestId === 'string' && input.requestId.length <= 100 &&
    typeof input.prompt === 'string' && input.prompt.length <= 10_000 &&
    modes.includes(input.status as EditStatus) && Number.isSafeInteger(input.sequence));
  const raw = input.result;
  const reply = object(raw) && typeof raw.reply === 'string' ? raw.reply.slice(0, 4000) : '';
  // Never return old model instructions from a history read.
  return { ...publicSummary(input.reasoningSummary), requestId: input.requestId, prompt: input.prompt, status: input.status as EditStatus, reply, sequence: input.sequence as number };
}

export async function listEditSessions(client: CloudClient, page: number, mapUid: string, sheetId: string, signal: AbortSignal) {
  ensure(validId(mapUid) && Number.isSafeInteger(page) && page > 0);
  const payload = await client.request(root + '?page=' + page + '&pageSize=20&kind=edit', 'GET', undefined, false, signal);
  ensure(Array.isArray(payload) && payload.length <= 20);
  const matching = payload.map(session).filter(item => item.mapUid === mapUid && item.sheetId === sheetId);
  return { matching, more: payload.length === 20 };
}
export async function loadEditSession(client: CloudClient, uid: string, signal: AbortSignal, before?: number) {
  ensure(validSession(uid));
  const payload = await client.request(root + '/' + uid + '?pageSize=30' + (before ? '&before=' + before : ''), 'GET', undefined, false, signal);
  ensure(object(payload) && Array.isArray(payload.messages) && typeof payload.canContinue === 'boolean');
  return { session: session(payload.session), turns: payload.messages.map(history).reverse(), canContinue: payload.canContinue };
}
export async function openEditSession(client: CloudClient, mapUid: string, sheetId: string, title: string, signal: AbortSignal) {
  return session(await client.request(root, 'POST', { kind: 'edit', title, mapUid, sheetId }, false, signal));
}
export type OutboundEdit = { requestId: string; expectedVersion: number; expectedMapVersion: number; context: AIEditContext;
  prompt: string; allowEdits: boolean };
export async function editTurn(client: CloudClient, active: EditSession, body: OutboundEdit, signal: AbortSignal) {
  ensure(validSession(active.uid));
  const raw = await client.request(root + '/' + active.uid + '/messages', 'POST', body, false, signal);
  const turn = history(raw);
  ensure(object(raw) && turn.requestId === body.requestId && turn.sequence === body.expectedVersion + 1 && turn.prompt === body.prompt && raw.mapVersion === body.expectedMapVersion);
  const result = turn.status === 'ready' || turn.status === 'pending_confirmation'
    ? decodeEditResult(raw.result, body.allowEdits) : null;
  return { turn, result };
}
export async function markEdit(client: CloudClient, active: EditSession, requestId: string, status: 'applied' | 'cancelled', signal?: AbortSignal) {
  ensure(validSession(active.uid) && /^[A-Za-z0-9_-]{6,120}$/.test(requestId));
  await client.request(root + '/' + active.uid + '/messages/' + requestId, 'PATCH', { status }, false, signal);
}
