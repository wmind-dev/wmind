import { test } from 'node:test';
import { once } from 'node:events';
import { createServer } from 'node:http';
import assert from 'node:assert/strict';
import { ulid } from '@/editor/model/ids';
import { CloudClient, type Runtime } from '../src/cloud/client';
import { generate } from '../src/cloud/actions';
import { loadSiteAI, settingsProblem, saveSiteAI, editSettings, type AIConfiguration } from '../src/ai/server';
import { disposable, memoryVault, origin, serverBinary } from './cloud/server';

const initial: AIConfiguration = { enabled: true, apiKeySet: true, baseUrl: 'https://provider.example/v1',
  model: 'model', reasoningEffort: 'low' };
const draft = editSettings(initial);

async function phone(role: string, send: Runtime['send'], mismatched = false) {
  const uid = ulid();
  const vault = memoryVault();
  await vault.write({ server: origin, username: 'demo', uid, refreshToken: 'r'.repeat(43) });
  const client = new CloudClient({ platform: 'Android', random: async n => new Uint8Array(n),
    async send(url, req) {
      assert.equal(new URL(url).origin, origin);
      if (url.endsWith('/refresh')) return Response.json({ data: {
        user: { uid, username: 'demo' }, accessToken: 'access', refreshToken: 't'.repeat(43), expiresIn: 900,
      } });
      if (url.endsWith('/logout')) return new Response(null, { status: 204 });
      assert.equal(req.headers.Authorization, 'Bearer access');
      if (url.endsWith('/auth/me')) return Response.json({ data: { uid: mismatched ? ulid() : uid, role } });
      return send(url, req);
    } }, vault);
  await client.restore();
  return { client, vault };
}

test('non-admin sees only site status and can generate a local editable document; unknown sessions fail closed', async () => {
  const requests: string[] = [];
  const { client } = await phone('user', async (url, req) => {
    requests.push(url);
    if (url.endsWith('/site/config')) return Response.json({ data: { aiEnabled: true, model: 'not for members' } });
    assert.deepEqual(JSON.parse(req.body!), { prompt: 'Plan' });
    return Response.json({ data: { title: 'Plan', children: [{ title: 'Budget', children: [] }] } });
  });
  const settings = await loadSiteAI(client);
  assert.equal(settings.admin, false);
  assert.equal(settings.enabled, true);
  assert.ok(!('model' in settings));
  await assert.rejects(saveSiteAI(client, settings, draft), /denied/);
  const doc = await generate(client, ' Plan ');
  assert.equal(doc.sheets[0].rootTopic.children.attached[0].title, 'Budget');
  assert.deepEqual(requests, [origin + '/api/v1/site/config', origin + '/api/v1/ai/generate']);
  for (const [role, mismatch] of [['invalid', false], ['admin', true]] as const) {
    const stranger = await phone(role, async () => { throw Error('unexpected'); }, mismatch);
    await assert.rejects(loadSiteAI(stranger.client), /denied|wrongAccount/);
  }
});

test('server settings enforce byte limits, endpoint change and safe key handling before save', () => {
  assert.equal(settingsProblem(initial, draft), undefined);
  assert.equal(settingsProblem(initial, { ...draft, baseUrl: initial.baseUrl + '/' }), undefined);
  assert.equal(settingsProblem(initial, { ...draft, baseUrl: 'https://other.example/v1' }), 'replace');
  assert.equal(settingsProblem(initial, { ...draft, baseUrl: 'https://other.example/v1', apiKey: 'replacement' }), undefined);
  assert.equal(settingsProblem(initial, { ...draft, clearApiKey: true }), 'required');
  assert.equal(settingsProblem(initial, { ...draft, clearApiKey: true, enabled: false }), undefined);
  assert.equal(settingsProblem(initial, { ...draft, model: '高'.repeat(67) }), 'invalid');
  for (const baseUrl of ['https://host?key=x','https://user:secret@host','https://test/#x','file:///tmp/x','https://']) {
    assert.equal(settingsProblem(initial, { ...draft, baseUrl, apiKey: 'x' }), 'invalid');
  }
  for (const apiKey of ['bad\r\nheader', 'a'.repeat(8193)]) {
    assert.equal(settingsProblem(initial, { ...draft, apiKey }), 'invalid');
  }
});

test('admin save allowlists fields, never persists provider secrets and rejects a stale editor', async () => {
  const writes: unknown[] = [];
  const { client, vault } = await phone('admin', async (url, req) => {
    assert.equal(url, origin + '/api/v1/admin/ai');
    if (req.method === 'PUT') writes.push(JSON.parse(req.body!));
    return Response.json({ data: { ...initial, systemPrompt: 'fixed', unexpected: 'ignored' } });
  });
  const current = await loadSiteAI(client);
  assert.equal(current.admin, true);
  assert.ok(!('systemPrompt' in current) && !('unexpected' in current));
  await saveSiteAI(client, current, { ...draft, model: ' next ' });
  await saveSiteAI(client, current, { ...draft, apiKey: 'new-key' });
  await saveSiteAI(client, current, { ...draft, enabled: false, clearApiKey: true });
  const fields = { enabled: true, baseUrl: initial.baseUrl, model: 'model', reasoningEffort: 'low' };
  assert.deepEqual(writes, [
    { ...fields, model: 'next' }, { ...fields, apiKey: 'new-key' }, { ...fields, enabled: false, clearApiKey: true },
  ]);
  assert.ok(!JSON.stringify(await vault.read()).includes('new-key'));
  await client.logout();
  await assert.rejects(saveSiteAI(client, current, draft), /wrongAccount/);
  assert.equal(writes.length, 3);
});

test('aborting AI settings read does not cancel another client request or clear identity', async () => {
  const abort = new AbortController();
  const { client } = await phone('admin', async (url, req) => {
    if (url.endsWith('/site/config')) return Response.json({ data: { aiEnabled: false } });
    return new Promise((_, fail) => {
      req.signal.addEventListener('abort', () => fail(Error('cancel')));
      abort.abort();
    });
  });
  await assert.rejects(loadSiteAI(client, abort.signal), /cancelled/);
  assert.deepEqual(await client.request('/api/v1/site/config'), { aiEnabled: false });
  assert.ok(client.identity());
});

test('stale endpoint, revoked admin and malformed configuration cannot trigger a write', async () => {
  let writes = 0;
  let reply = () => Response.json({ data: initial });
  const { client } = await phone('admin', async (_url, req) => {
    if (req.method === 'PUT') writes++;
    return reply();
  });
  const settings = await loadSiteAI(client);
  reply = () => Response.json({ data: { ...initial, baseUrl: 'https://changed.example/v1' } });
  await assert.rejects(saveSiteAI(client, settings, draft), /changed/);
  reply = () => Response.json({ error: { code: 'FORBIDDEN' } }, { status: 403 });
  await assert.rejects(saveSiteAI(client, settings, draft), /denied/);
  reply = () => Response.json({ data: { ...initial, apiKey: 'should not be returned' } });
  await assert.rejects(loadSiteAI(client), /protocol/);
  assert.equal(writes, 0);
});

test('Go backend: admin settings and prompt-only generation with a loopback test provider', { skip: !serverBinary }, async t => {
  const requests: { url?: string; auth?: string; body: string }[] = [];
  const provider = createServer(async (req, res) => {
    let body = '';
    req.setEncoding('utf8');
    for await (const chunk of req) body += chunk;
    requests.push({ url: req.url, auth: req.headers.authorization, body });
    const content = JSON.stringify({ title: 'Plan', children: [{ title: 'Budget', children: [] }] });
    res.end(JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] }));
  });
  provider.listen(0, '127.0.0.1');
  t.after(() => { provider.close(); });
  await once(provider, 'listening');
  const addr = provider.address();
  assert.ok(addr && typeof addr === 'object');
  const config = { ...draft, baseUrl: 'http://127.0.0.1:' + addr.port + '/v1' };
  const { phone, login, password } = await disposable(t);
  const client = phone();
  await client.login(origin, login, password);
  const empty = await loadSiteAI(client);
  assert.ok(empty.admin && !empty.enabled && !empty.apiKeySet);
  const enabled = await saveSiteAI(client, empty, { ...config, apiKey: 'fake-key' });
  assert.ok(enabled.admin && enabled.apiKeySet && enabled.enabled);
  assert.ok(!JSON.stringify(enabled).includes('fake-key'));
  const changed = await saveSiteAI(client, enabled, { ...config, model: 'second' });
  assert.ok(changed.admin && changed.model === 'second' && changed.apiKeySet);
  const doc = await generate(client, 'Plan');
  assert.equal(doc.sheets[0].rootTopic.children.attached[0].title, 'Budget');
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, '/v1/chat/completions');
  assert.equal(requests[0].auth, 'Bearer fake-key');
  const body = JSON.parse(requests[0].body);
  assert.equal(body.model, 'second');
  assert.equal(body.reasoning_effort, 'low');
  assert.equal(body.messages.length, 1);
  assert.equal(body.messages[0].role, 'user');
  assert.match(body.messages[0].content, /^用户要求：\nPlan\n\n你是思维导图整理助手/);
  assert.ok(!requests[0].body.includes('fake-key'));
  const removed = await saveSiteAI(client, changed, { ...config, enabled: false, clearApiKey: true });
  assert.ok(removed.admin && !removed.apiKeySet && !removed.enabled);
  await assert.rejects(generate(client, 'Disabled'), /aiUnavailable/);
  assert.equal(requests.length, 1);
});

test('admin protocol is opt-in, checked for stale writes, and omitted on legacy servers', async () => {
  let current = { ...initial, protocol: 'chat', reasoningSummary: false };
  const writes: unknown[] = [];
  const { client } = await phone('admin', async (_, req) => {
    if (req.method === 'PUT') {
      const patch = JSON.parse(req.body!);
      writes.push(patch);
      current = { ...current, ...patch };
    }
    return Response.json({ data: current });
  });
  const was = await loadSiteAI(client);
  assert.ok(was.admin);
  const after = await saveSiteAI(client, was, { ...editSettings(was), protocol: 'responses', reasoningSummary: true });
  assert.equal(after.protocol, 'responses');
  assert.equal(after.reasoningSummary, true);
  assert.deepEqual(writes, [{ enabled: true, baseUrl: initial.baseUrl, model: initial.model,
    reasoningEffort: 'low', protocol: 'responses', reasoningSummary: true }]);
  await assert.rejects(saveSiteAI(client, was, editSettings(was)), /changed/);
  assert.equal(writes.length, 1);
  assert.equal(settingsProblem(initial, { ...draft, protocol: 'responses' }), 'invalid');
});
