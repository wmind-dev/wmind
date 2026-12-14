import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { documentFromAI, systemPrompt } from '../src/ai/document';
import { LocalAI, endpointURL, type Transport, type AIProfileDraft } from '../src/ai/standalone';

const draft: AIProfileDraft = { baseUrl: 'https://private.example/v1/', apiKey: 'test-secret', model: 'chat', reasoningEffort: 'medium' };
const reply = (text = '{"title":"Plan","children":[{"title":"Budget","children":[]}]}') =>
  Response.json({ choices: [{ message: { content: text }, finish_reason: 'stop' }] });
function local(send: Transport = async () => reply(), timeout?: number) {
  let slot: string | null = null;
  const client = new LocalAI({ read: async () => slot, write: async value => { slot = value; } },
    send, (() => { let n = 0; return () => String(++n); })(), timeout);
  return { client, saved: () => slot };
}

test('fixed instructions match the server and only bounded tree structure becomes a map', () => {
  const go = readFileSync(new URL('../../backend/internal/ai/config.go', import.meta.url), 'utf8');
  assert.equal(go.match(/const SystemPrompt = `([^\x60]+)`/)?.[1], systemPrompt);
  for (const bad of [{ title: 'x', link: 'https://a.test' }, { title: 'a'.repeat(201) },
    { title: 'ok', children: Array(500).fill({ title: 'X' }) }, { title: ' ', children: null }])
    assert.throws(() => documentFromAI(bad), /aiFailed/);
  assert.equal(documentFromAI({ title: '😀'.repeat(200) }).title.length, 400);
});
test('only HTTPS completion URLs without user info, fragments, or query params', () => {
  assert.equal(endpointURL('https://private.example/v1/'), 'https://private.example/v1/chat/completions');
  assert.equal(endpointURL('https://private.example/api/chat/completions'), 'https://private.example/api/chat/completions');
  for (const bad of ['http://example.com','https://user:pass@host.test','https://host.test/?secret=k','https://host.test/#v2',
    'https://host.test/../api', 'https://host.test\\evil.test','https://host.test/%2f','https:///host.test', 'https://host.test:0'])
    assert.throws(() => endpointURL(bad), /https/);
});
test('no sign-in required; only vault receives key; change and removal are explicit', async () => {
  const { client, saved } = local();
  assert.equal(await client.profile(), null);
  const status = await client.save(null, draft);
  assert.ok(saved()!.includes('test-secret'));
  assert.ok(!JSON.stringify(status).includes('test-secret'));
  assert.deepEqual(await client.profile(), status);
  await assert.rejects(client.save(status, { ...draft, baseUrl: 'https://moved.example/v1/', apiKey: '' }), /replace/);
  const next = await client.save(status, { ...draft, model: 'new', apiKey: '' });
  assert.ok(saved()!.includes('test-secret'));
  await assert.rejects(client.remove(status), /changed/);
  await client.remove(next);
  assert.equal(saved(), null);
});
test('confirmed revision sends only a prompt to the approved endpoint, with no redirects or cookies', async () => {
  let calls = 0;
  const { client } = local(async (url, req) => {
    calls++;
    assert.equal(url, 'https://private.example/v1/chat/completions');
    assert.equal(req.credentials, 'omit');
    assert.equal(req.redirect, 'error');
    assert.equal(req.headers.Authorization, 'Bearer test-secret');
    assert.deepEqual(JSON.parse(req.body), { model: 'chat', stream: false, reasoning_effort: 'medium',
      messages: [{ role: 'user', content: '用户要求：\nTest Plan\n\n' + systemPrompt }] });
    return reply();
  });
  const configured = await client.save(null, draft);
  const doc = await client.generate(configured, ' Test Plan ', new AbortController().signal);
  assert.equal(doc.sheets[0].rootTopic.children.attached[0].title, 'Budget');
  await client.save(configured, { ...draft, baseUrl: 'https://other.example/v1', apiKey: 'different-key' });
  await assert.rejects(client.generate(configured, 'Test', new AbortController().signal), /changed/);
  assert.equal(calls, 1);
});
test('reject redirects, structured errors, tool outputs and oversized streams', async () => {
  const replies: [Response, string][] = [
    [new Response(null, { status: 307, headers: { location: 'https://other.example/v1' } }), 'network'],
    [new Response(null, { status: 401 }), 'providerAuth'],
    [new Response(null, { status: 429 }), 'limit'],
    [Response.json({ choices: [{ finish_reason: 'tool_calls', message: { tool_calls: [{ name: 'never' }] } }] }), 'aiFailed'],
    [Response.json({ choices: [{ finish_reason: 'length', message: { content: '{}' } }] }), 'aiFailed'],
    [Response.json({ error: { code: 'overloaded', message: 'private provider diagnostics' } }), 'aiFailed'],
    [reply('unrelated prose {"title":"x"}'), 'aiFailed'],
    [new Response(new Uint8Array((1 << 20) + 1)), 'tooLarge'],
  ];
  for (const [response, code] of replies) {
    let calls = 0;
    const { client } = local(async () => { calls++; return response; });
    const p = await client.save(null, draft);
    await assert.rejects(client.generate(p, 'prompt', new AbortController().signal), new RegExp(code));
    assert.equal(calls, 1);
  }
});
test('cancel and timeout abort transport without modifying secure storage', async () => {
  let sent!: () => void;
  const start = new Promise<void>(resolve => { sent = resolve; });
  const hang: Transport = (_, req) => {
    sent();
    return new Promise((_, reject) => req.signal.addEventListener('abort', () => reject(Error('cancel'))));
  };
  const { client } = local(hang);
  const p = await client.save(null, draft);
  const controller = new AbortController();
  const pending = client.generate(p, 'prompt', controller.signal);
  await start; controller.abort();
  await assert.rejects(pending, /cancelled/);
  assert.deepEqual(await client.profile(), p);
  const timed = local(hang, 5).client;
  await assert.rejects(timed.generate(await timed.save(null, draft), 'prompt', new AbortController().signal), /network/);
});
