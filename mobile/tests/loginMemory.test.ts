import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CloudClient, type LoginProfile, type LoginVault, type Runtime } from '../src/cloud/client';
import { disposable, memoryVault, origin, serverBinary, totp } from './cloud/server';

const uid = '01KMW0J0EQN6ERCR8D4WGABCDZ';
const session = { server: origin, username: 'name', uid, refreshToken: 'c'.repeat(43) };
const hint = { server: origin, identifier: 'name', uid };
function profiles(initial: unknown = null) {
  let value = initial;
  const vault: LoginVault = { read: async () => value, write: async (next: LoginProfile | null) => { value = next; } };
  return vault;
}
const offline: Runtime = { platform: 'iOS', random: async () => { throw Error(); }, send: async () => { throw Error(); } };

test('existing v1 refresh sessions migrate without a network request or saving a password', async () => {
  const refresh = memoryVault(), store = profiles();
  await refresh.write(session);
  const client = new CloudClient(offline, refresh, undefined, store);
  await client.restore();
  assert.deepEqual(await store.read(), hint);
  assert.deepEqual(await refresh.read(), session);
  assert.deepEqual(client.loginHint(), { server: origin, identifier: 'name', hasPassword: false });
  assert.equal(await client.logout(), false);
  const restart = new CloudClient(offline, refresh, undefined, store);
  await restart.restore();
  assert.deepEqual(restart.loginHint(), client.loginHint());
  await restart.forgetLogin();
  assert.equal(await store.read(), null);
  assert.equal(restart.loginHint(), undefined);
});

test('stored credentials require exact account, port and subpath; no secret is put in UI data or sent on a mismatch', async () => {
  let calls = 0;
  const store = profiles({ ...hint, password: 'fixture' });
  const client = new CloudClient({ ...offline, send: async () => { calls++; throw Error(); } }, memoryVault(), undefined, store);
  await client.restore();
  assert.deepEqual(client.loginHint(), { server: origin, identifier: 'name', hasPassword: true });
  for (const server of [origin + '.wrong', origin + '/other', origin + ':8888']) {
    await assert.rejects(client.login(server, 'name', undefined, true), /wrongAccount/);
  }
  await assert.rejects(client.login(origin, 'Name', undefined, true), /wrongAccount/);
  await store.write({ ...hint, uid: '01KMW0J0EQN6ERCR8D4WGABCDY', password: 'other' });
  await assert.rejects(client.login(origin, 'name', undefined, true), /wrongAccount/);
  assert.equal(calls, 0);
});

test('secure store failures do not break the current session or expose the previous identity', async () => {
  const refresh = memoryVault();
  await refresh.write(session);
  const store: LoginVault = { read: async () => { throw Error('sensitive'); }, write: async () => { throw Error('sensitive'); } };
  const client = new CloudClient(offline, refresh, undefined, store);
  await client.restore();
  assert.equal(client.identity()?.uid, uid);
  assert.ok(client.loginMemoryError);
  assert.equal(client.loginHint()?.hasPassword, false);
  assert.equal(await client.logout(), false);
  await assert.rejects(client.forgetLogin(), { message: 'secure' });
  const corrupt = new CloudClient(offline, memoryVault(), undefined, profiles({ ...hint, server: 'http://other', password: 'fixture' }));
  await corrupt.restore();
  assert.ok(corrupt.loginMemoryError);
  assert.equal(corrupt.loginHint(), undefined);
});

test('a remote invalidation clears the password without trying to sign in, but an outage preserves it', async () => {
  let online = false, calls = 0;
  const store = profiles({ ...hint, password: 'fixture' }), refresh = memoryVault();
  await refresh.write(session);
  const client = new CloudClient({ ...offline, send: async url => {
    calls++;
    assert.ok(url.endsWith('/refresh'));
    if (!online) throw Error();
    return Response.json({ error: { code: 'AUTH_REFRESH_INVALID' } }, { status: 401 });
  } }, refresh, undefined, store);
  await client.restore();
  await assert.rejects(client.request('/api/v1/auth/me'), /network/);
  assert.ok(client.loginHint()?.hasPassword);
  online = true;
  await assert.rejects(client.request('/api/v1/auth/me'), /reauth/);
  assert.equal(calls, 2);
  assert.equal(await refresh.read(), null);
  assert.deepEqual(await store.read(), hint);
});

test('Go + SQLite: opt-in waits for 2FA, explicit remembered login still requires 2FA, off removes it', { skip: !serverBinary }, async t => {
  const { runtime, phone, login, password } = await disposable(t);
  const admin = phone();
  await admin.login(origin, login, password);
  const setup = await admin.request('/api/v1/auth/2fa/setup', 'POST', { password }) as { secret: string };
  const { recoveryCodes } = await admin.request('/api/v1/auth/2fa/enable', 'POST',
    { password, code: totp(setup.secret) }) as { recoveryCodes: string[] };
  const store = profiles(), refresh = memoryVault();
  const client = new CloudClient(runtime, refresh, undefined, store);
  await client.login(origin, login, password, true);
  assert.ok(client.verifying);
  client.cancelVerification();
  assert.equal(await store.read(), null);
  await client.login(origin, login, password, true);
  await assert.rejects(client.verify('invalid'), /badCode/);
  assert.equal(await store.read(), null);
  await client.verify(recoveryCodes[0]);
  assert.deepEqual(client.loginHint(), { server: origin, identifier: login, hasPassword: true });
  assert.equal('password' in (await refresh.read())!, false);
  await client.logout();
  const reopened = new CloudClient(runtime, refresh, undefined, store);
  await reopened.restore();
  assert.equal(reopened.identity(), undefined);
  await reopened.login(origin, login, undefined, true);
  assert.ok(reopened.verifying);
  assert.equal(reopened.identity(), undefined);
  await reopened.verify(recoveryCodes[1]);
  assert.ok(reopened.identity());
  await reopened.forgetPassword();
  assert.equal(reopened.loginHint()?.hasPassword, false);
  assert.equal('password' in (await store.read() as object), false);
  assert.ok(reopened.identity());
});

test('Go + SQLite: sign-in defaults to identity only; remembering never promotes an old password for a different login', { skip: !serverBinary }, async t => {
  const { runtime, login, password } = await disposable(t);
  const store = profiles({ ...hint, server: origin + '/old', password: 'old' });
  const client = new CloudClient(runtime, memoryVault(), undefined, store);
  await client.restore();
  await client.login(origin, login, password);
  assert.deepEqual(await store.read(), { server: origin, uid: client.identity()?.uid, identifier: login });
  await client.logout();
  await assert.rejects(client.login(origin + '/old', 'name', undefined, true), /wrongAccount/);
});

test('a different active UID never inherits a previous account password, even on the same server', async () => {
  const store = profiles({ ...hint, uid: '01KMW0J0EQN6ERCR8D4WGABCDY', password: 'fixture' }), refresh = memoryVault();
  await refresh.write(session);
  const client = new CloudClient(offline, refresh, undefined, store);
  await client.restore();
  assert.equal(client.loginHint()?.hasPassword, false);
  assert.deepEqual(await store.read(), hint);
});
