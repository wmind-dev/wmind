import { test } from 'node:test';
import assert from 'node:assert/strict';
import { constants, generateKeyPairSync, privateDecrypt, randomBytes } from 'node:crypto';
import { CloudClient, address, type Runtime, type Saved } from '../src/cloud/client';
import { disposable, origin, memoryVault, serverBinary, totp } from './cloud/server';

const id = '01KMW0J0EQN6ERCR8D4WGABCDZ';
const saved: Saved = { server: origin, uid: id, username: 'demo', refreshToken: 'a'.repeat(43) };
const rand = async (n: number) => new Uint8Array(randomBytes(n));
function response(data: unknown, status = 200) { return Response.json(status === 200 ? { data } : { error: { code: data } }, { status }); }
const next = { user: { uid: id, username: 'demo' }, accessToken: 'new-token', refreshToken: 'b'.repeat(43), expiresIn: 900 };

test('cloud: normalize HTTPS only and reject embedded credentials, query, traversal and alternate schemes', () => {
  for (const url of ['http://bad.test', 'https://user:pw@bad.test', 'https://e.test?a=1',
    'https://e.test#part', 'file:///map', 'https://e.test/%2e%2e', 'https://e.test/../private']) {
    assert.throws(() => address(url));
  }
  assert.equal(address(' https://WMIND.Example.Test/api/v1/ '), origin);
});

test('mobile login sends a fresh labeled OAEP envelope, never a password, and persists only the refresh secret', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const challengeId = 'b'.repeat(43);
  const jwk = { ...publicKey.export({ format: 'jwk' }), alg: 'RSA-OAEP-256' };
  const vault = memoryVault();
  const password = '中文密码 Pass!22';
  let verified = false;
  const client = new CloudClient({ platform: 'Android', random: rand, send: async (url, init) => {
    if (url.endsWith('/challenge')) return response({ challengeId, publicKey: jwk, expiresIn: 120 });
    const input = JSON.parse(init.body!);
    assert.deepEqual(Object.keys(input).sort(), ['challengeId', 'encryptedPassword', 'identifier']);
    assert.equal(privateDecrypt({ key: privateKey, oaepHash: 'sha256', padding: constants.RSA_PKCS1_OAEP_PADDING,
      oaepLabel: Buffer.from('wmind/login/v1:' + challengeId) }, Buffer.from(input.encryptedPassword, 'base64')).toString(), password);
    verified = true;
    return response(next);
  } }, vault);
  await client.login(origin, 'demo', password);
  assert.equal(verified, true);
  assert.deepEqual(await vault.read(), { ...saved, refreshToken: next.refreshToken });
});

test('restore is offline; simultaneous requests cause a single rotation; only explicit rejection expires login', async () => {
  let calls = 0;
  const vault = memoryVault();
  await vault.write(saved);
  const runtime: Runtime = { platform: 'Android', random: rand, send: async (url, init) => {
    if (url.endsWith('/refresh')) {
      calls++;
      if (calls === 1) throw Error('offline');
      if (calls === 2) return response('TEMPORARY', 503);
      if (calls === 3) return response(next);
      return response('AUTH_REFRESH_INVALID', 401);
    }
    assert.equal(init.headers.Authorization, 'Bearer new-token');
    return response('ok');
  } };
  const client = new CloudClient(runtime, vault);
  const read = () => client.request('/api/v1/maps');
  await client.restore();
  assert.equal(calls, 0);
  await assert.rejects(read(), /network/);
  await assert.rejects(read(), /serverError/);
  assert.deepEqual(await vault.read(), saved);
  assert.deepEqual(await Promise.all([read(), read(), read()]), ['ok', 'ok', 'ok']);
  assert.equal(calls, 3);
  const second = new CloudClient(runtime, vault);
  await second.restore();
  await assert.rejects(second.request('/api/v1/maps'), /reauth/);
  assert.equal(second.identity(), undefined);
  assert.equal(await vault.read(), null);
});

test('Go + SQLite: native device, refresh rotation, remote logout and recovery-code login', { skip: !serverBinary }, async t => {
  const { phone, login, password } = await disposable(t);
  const vault = memoryVault();
  const a = phone(vault), b = phone();
  await a.login(origin, login, password);
  await b.login(origin, login, password);
  const before = await vault.read();
  const restored = phone(vault);
  await restored.restore();
  const { sessions } = await restored.request('/api/v1/auth/sessions') as { sessions: { id: string; current: boolean; platform: string }[] };
  assert.equal(sessions.length, 2);
  assert.ok(sessions.every(item => item.platform === 'mobile'));
  assert.ok(before?.refreshToken !== (await vault.read())?.refreshToken);
  await restored.request('/api/v1/auth/sessions/' + sessions.find(s => !s.current)!.id, 'DELETE');
  await assert.rejects(b.request('/api/v1/auth/me'), /reauth/);
  assert.equal(b.identity(), undefined);
  const setup = await restored.request('/api/v1/auth/2fa/setup', 'POST', { password }) as { secret: string };
  const enabled = await restored.request('/api/v1/auth/2fa/enable', 'POST',
    { password, code: totp(setup.secret) }) as { recoveryCodes: string[] };
  const c = phone();
  await c.login(origin, login, password);
  assert.equal(c.verifying, true);
  assert.equal(c.identity(), undefined);
  await c.verify(enabled.recoveryCodes[0]);
  assert.ok(c.identity()?.uid);
  assert.equal(await c.logout(), true);
  assert.equal(c.identity(), undefined);
});
