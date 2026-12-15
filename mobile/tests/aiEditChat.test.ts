import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { createDocument } from '@/editor/model/create';
import { createEditorStore } from '@/editor/store/editor-store';
import { captureAIEdit, prepareAIEdit } from '@/editor/commands/ai-edit';
import { LocalAI } from '../src/ai/standalone';
import { decodeEditResult } from '../src/ai/editReply';
import { editTurn, loadEditSession, listEditSessions } from '../src/ai/editCloud';
import type { CloudClient } from '../src/cloud/client';

const fixture = () => createEditorStore({ doc: createDocument({ title: 'Fixture only' }) });
const response = (reply: unknown) => new Response(JSON.stringify({ choices: [
  { finish_reason: 'stop', message: { content: JSON.stringify(reply) } },
] }), { headers: { 'Content-Type': 'application/json' } });

test('two mock chat turns use fresh minimal scope; safe edits undo in a single transaction', async () => {
  const store = fixture();
  const start = store.getState();
  const root = start.doc.sheets[0].rootTopic.id;
  let saved: string | null = null;
  const inputs: unknown[] = [];
  const ai = new LocalAI({ read: async () => saved, write: async value => { saved = value; } }, async (url, init) => {
    assert.equal(url, 'https://mock.example/v1/chat/completions');
    assert.equal(init.credentials, 'omit');
    const wire = JSON.parse(init.body!);
    inputs.push(wire);
    assert.ok(!init.body?.includes('dummy-key'));
    if (inputs.length === 1) return response({ reply: 'Added branch.', operations: [{ op: 'add', parent: root, title: 'Sprint' }] });
    const last = JSON.parse(wire.messages.at(-1).content);
    const added = last.scope.nodes.find((node: { title: string }) => node.title === 'Sprint');
    assert.ok(added?.id);
    return response({ reply: 'Renamed branch.', operations: [{ op: 'rename', id: added.id, title: 'Release' }] });
  }, () => 'synthetic-profile');
  const profile = await ai.save(null, { baseUrl: 'https://mock.example/v1', model: 'fake', reasoningEffort: '', apiKey: 'dummy-key' });
  let history: { role: 'assistant'; content: string }[] = [];
  for (const prompt of ['Add Sprint', 'Rename Sprint to Release']) {
    const { doc, revision, sheetId, selection } = store.getState();
    const snapshot = captureAIEdit(doc, sheetId, selection, revision);
    const result = await ai.edit(profile, snapshot.context, history, prompt, true, new AbortController().signal);
    store.getState().dispatch(prepareAIEdit(snapshot, { operations: result.operations }).command(revision));
    history = [...history, { role: 'assistant', content: result.reply }];
  }
  assert.equal(store.getState().doc.sheets[0].rootTopic.children.attached[0].title, 'Release');
  store.getState().undo();
  assert.equal(store.getState().doc.sheets[0].rootTopic.children.attached[0].title, 'Sprint');
  store.getState().undo();
  assert.equal(store.getState().doc.sheets[0].rootTopic.children.attached.length, 0);
});

test('readonly and unknown operations fail closed; abort prevents any model request', async () => {
  assert.throws(() => decodeEditResult({ reply: 'Unknown', operations: [{ op: 'exec', code: 'bad' }] }, true));
  assert.throws(() => decodeEditResult({ reply: 'No', operations: [{ op: 'delete', id: 'somewhere' }] }, false));
  assert.throws(() => decodeEditResult({ reply: 'other', operations: [], permission: 'override' }, true));
  const store = fixture().getState();
  let saved: string | null = null;
  let sent = false;
  const ai = new LocalAI({ read: async () => saved, write: async v => { saved = v; } }, async () => {
    sent = true; return response({ reply: 'ok', operations: [] });
  }, () => 'fixture');
  const profile = await ai.save(null, { baseUrl: 'https://mock.example/v1', model: 'fake', reasoningEffort: '', apiKey: 'key' });
  const abort = new AbortController(); abort.abort();
  const snapshot = captureAIEdit(store.doc, store.sheetId, store.selection, store.revision);
  await assert.rejects(ai.edit(profile, snapshot.context, [], 'Ask', false, abort.signal), /cancelled/);
  assert.equal(sent, false);
});

test('server receipts are idempotent by request and state; historical operations are never reloaded', async () => {
  const uid = 'b2ba76b1e55e4e6e94812095613ff596';
  const mapUid = '01JX0000000000000000000002';
  const session = { uid, mapUid, sheetId: 'sheet', title: 'Synthetic', kind: 'edit' as const, updatedAt: 200, version: 0 };
  const receipt = { requestId: 'fixture-request-01', sequence: 1, prompt: 'Ask', status: 'ready', mapVersion: 2,
    reasoningSummary: 'Public explanation', result: { reply: 'Answer', operations: [] } };
  const signal = new AbortController().signal;
  let latest = receipt;
  const client = { request: async (path: string) => path.includes('/messages') ? latest :
    path.includes('kind=edit') ? [session] : { session, messages: [latest], canContinue: true } } as unknown as CloudClient;
  assert.equal((await listEditSessions(client, 1, mapUid, 'sheet', signal)).matching.length, 1);
  const body = { requestId: receipt.requestId, expectedMapVersion: 2, expectedVersion: 0,
    context: { sheetId: 'sheet', selectedIds: [], nodes: [], truncated: false }, allowEdits: false, prompt: 'Ask' };
  assert.equal((await editTurn(client, session, body, signal)).result?.reply, 'Answer');
  assert.equal((await editTurn(client, session, body, signal)).turn.reasoningSummary, 'Public explanation');
  assert.equal((await loadEditSession(client, uid, signal)).turns[0].reasoningSummary, 'Public explanation');
  latest = { ...receipt, status: 'applied' };
  assert.equal((await editTurn(client, session, body, signal)).result, null);
  assert.equal('result' in (await loadEditSession(client, uid, signal)).turns[0], false);
  latest = { ...receipt, mapVersion: 3 };
  await assert.rejects(editTurn(client, session, body, signal));
});


test('assistant uses native text editing; no dedicated audio capture or permission is installed', () => {
  const assistant = readFileSync('src/ai/Assistant.tsx', 'utf8');
  const manifest = readFileSync('app.json', 'utf8');
  assert.match(assistant, /<TextInput testID="ai-chat-input"[^>]*multiline/);
  assert.doesNotMatch(assistant, /dictate|dictation|onSubmitEditing|RECORD_AUDIO/);
  assert.doesNotMatch(manifest, /RECORD_AUDIO|NSMicrophoneUsageDescription|NSSpeechRecognitionUsageDescription/);
  assert.equal(existsSync('modules/wmind-dictation/expo-module.config.json'), false);
});

import { replayQuestion } from '../src/ai/replayQuestion';

test('edit and re-ask copy user text, not operation IDs, replies or mutation permissions', () => {
  const original = Object.freeze({ id: 'old-id', content: 'Rename the root', role: 'user' as const, allowEdits: true });
  const ready = { locked: false, readOnly: false, draft: '' };
  assert.deepEqual(replayQuestion(original, ready), { prompt: original.content, allowEdits: false });
  assert.equal(replayQuestion({ ...original, role: 'assistant' }, ready), undefined);
  for (const patch of [{ locked: true }, { readOnly: true }, { draft: 'unsent' }])
    assert.equal(replayQuestion(original, { ...ready, ...patch }), undefined);
  assert.equal(original.allowEdits, true);
});

test('full page chat retains the editor and keeps pending, message and summary controls distinct', () => {
  const chat = readFileSync('src/ai/Assistant.tsx', 'utf8');
  const editor = readFileSync('src/Editor.tsx', 'utf8');
  assert.doesNotMatch(chat, /<Panel|<Modal/);
  assert.match(editor, /const hideEditor = !!exportPreview \|\| assistant/);
  for (const id of ['ai-chat-page', 'ai-chat-back', 'ai-chat-outgoing', 'ai-chat-reask-', 'ai-chat-edit-', 'ai-chat-summary-'])
    assert.ok(chat.includes(id));
});
