import { test, type TestContext } from 'node:test';
import { devices, security, revokeDevice, trash, restoreMap, generate, links, createLink, revokeLink, type ShareSettings } from '../src/cloud/actions';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { ulid } from '@/editor/model/ids';
import { newMap } from '../src/documents';
import { openLibrary, columns, type Storage } from '../src/library';
import { CloudClient, type Runtime } from '../src/cloud/client';
import { openSync } from '../src/cloud/sync';
import { disposable, origin, memoryVault, serverBinary } from './cloud/server';

function device(t: TestContext, client: CloudClient) {
  const db = new DatabaseSync(':memory:');
  t.after(() => { db.close(); });
  const storage: Storage = {
    runSync: (sql, ...args) => ({ changes: Number(db.prepare(sql).run(...args).changes) }),
    getAllSync: <T>(sql: string, ...args: (number | string)[]) => db.prepare(sql).all(...args) as T[],
    getFirstSync: <T>(sql: string, ...args: (number | string)[]) => (db.prepare(sql).get(...args) ?? null) as T | null,
    execSync: sql => db.exec(sql),
  };
  const lib = openLibrary(storage);
  const sync = openSync(lib, client);
  function read(key: string) {
    const edit = lib.edit(key);
    try { return edit.store.getState().doc; } finally { edit.close(); }
  }
  function rename(key: string, title: string) {
    storage.runSync('UPDATE maps SET rev=rev+1,title=?,updated=?,nodes=?,sheets=?,body=? WHERE key=?',
      ...columns({ ...read(key), title }), key);
  }
  return { lib, read, rename, sync, client };
}
const imagePath = '/uploads/file_7_' + 'a'.repeat(32) + '.png';
const cloudMap = (title = '项目规划') => ({ uid: ulid(), title, version: 1, nodeCount: 1, updatedAt: new Date().toISOString(),
  documentHash: 'a'.repeat(64), document: newMap(title) });
async function fake(send: Runtime['send'], uid = ulid()) {
  const vault = memoryVault();
  await vault.write({ server: origin, refreshToken: 'a'.repeat(43), uid, username: 'tester' });
  const client = new CloudClient({ platform: 'Android', random: async n => new Uint8Array(n),
    send: async (url, init) => url.endsWith('/refresh')
      ? Response.json({ data: { user: { uid, username: 'tester' }, accessToken: 'new', refreshToken: 'b'.repeat(43), expiresIn: 900 } })
      : send(url, init) }, vault);
  await client.restore();
  return client;
}

test('download caches owned images offline, restores source on edit and cannot leak credentials to arbitrary image paths', async t => {
  const remote = cloudMap();
  remote.document.sheets[0].rootTopic.image = { src: imagePath, width: 8, height: 8 };
  let downloads = 0, sent: unknown;
  const a = device(t, await fake(async (url, init) => {
    if (url.endsWith(imagePath)) {
      downloads++;
      assert.equal(init.headers.Authorization, 'Bearer new');
      return new Response(new Uint8Array([137, 80, 78, 71]));
    }
    if (init.method === 'PUT') {
      sent = JSON.parse(init.body!).document.sheets[0].rootTopic.image.src;
      return Response.json({ data: { ...remote, version: 2 } });
    }
    return Response.json({ data: remote });
  }));
  const { key } = await a.sync.download(remote.uid);
  assert.equal(a.read(key).sheets[0].rootTopic.image?.src, 'data:image/png;base64,iVBORw==');
  a.rename(key, '更新');
  await a.sync.sync(key);
  assert.equal(sent, imagePath);
  assert.equal(downloads, 1);
  remote.uid = ulid();
  remote.document.sheets[0].rootTopic.image.src = '/uploads/../../auth/logout';
  await assert.rejects(a.sync.download(remote.uid), /imageFailed|unsupported/);
  assert.equal(a.lib.list().length, 1);
  const other = openSync(a.lib, await fake(async () => { throw Error('no requests expected'); }));
  await assert.rejects(other.sync(key, true), /wrongAccount/);
  assert.equal(other.status(a.lib.list()[0]), 'other');
  assert.deepEqual(other.recent(), []);
});

test('new map upload is explicit, retried with the reserved id, and never overwrites an in-flight local edit', async t => {
  const ids: string[] = [];
  const remote = cloudMap();
  const a = device(t, await fake(async (_url, init) => {
    if (init.method === 'POST') {
      remote.uid = JSON.parse(init.body!).uid;
      ids.push(remote.uid);
      if (ids.length === 1) throw Error('offline');
    } else a.rename(key, 'Offline local edit');
    return Response.json({ data: remote });
  }));
  const key = a.lib.insert(remote.document);
  await assert.rejects(a.sync.sync(key), /notSynced/);
  assert.equal(ids.length, 0);
  await assert.rejects(a.sync.sync(key, true), /network/);
  assert.equal(a.sync.status(a.lib.list()[0]), 'pending');
  assert.equal((await a.sync.sync(key)).kind, 'uploaded');
  assert.deepEqual(ids, [remote.uid, remote.uid]);
  remote.title = 'new cloud title'; remote.version++;
  await assert.rejects(a.sync.sync(key), /changed/);
  assert.equal(a.read(key).title, 'Offline local edit');
  a.lib.remove(a.lib.list()[0]);
  assert.equal(a.sync.find(remote.uid), undefined);
});

test('Go + SQLite: two phones, two-way edits, stale decisions, atomic conflict copies and cloud deletion', { skip: !serverBinary }, async t => {
  const { phone, login, password } = await disposable(t);
  const a = device(t, phone()), b = device(t, phone());
  await a.client.login(origin, login, password);
  await b.client.login(origin, login, password);
  const doc = newMap('进度表');
  doc.sheets[0].rootTopic.content = { attachments: [{ id: ulid(), kind: 'file', name: 'a.txt', data: 'YWJj', bytes: 3 }] };
  const ka = a.lib.insert(doc);
  assert.equal((await a.sync.sync(ka, true)).kind, 'uploaded');
  const uid = a.sync.owned(ka).remote;
  const cloud = await b.sync.list();
  assert.ok(cloud.find(row => row.uid === uid && row.title === doc.title));
  const kb = (await b.sync.download(uid)).key;
  assert.deepEqual(b.read(kb).sheets[0].rootTopic.content, doc.sheets[0].rootTopic.content);
  await assert.rejects(b.sync.download(uid), /changed/);
  a.rename(ka, '手机 A'); await a.sync.sync(ka);
  assert.equal((await b.sync.sync(kb)).kind, 'downloaded');
  assert.equal(b.read(kb).title, '手机 A');
  b.rename(kb, '手机 B'); await b.sync.sync(kb);
  await a.sync.sync(ka);
  assert.equal(a.read(ka).title, '手机 B');
  for (const choice of ['copy', 'cloud', 'local'] as const) {
    a.rename(ka, choice + ' A'); b.rename(kb, choice + ' B');
    await a.sync.sync(ka);
    const conflict = await b.sync.sync(kb);
    assert.ok(conflict.kind === 'conflict');
    a.rename(ka, choice + ' A2'); await a.sync.sync(ka);
    await assert.rejects(b.sync.resolve(conflict, choice, 'copy'), /changed/);
    assert.equal(b.read(kb).title, choice + ' B');
    const next = await b.sync.sync(kb);
    assert.ok(next.kind === 'conflict');
    await b.sync.resolve(next, choice, '副本');
    if (choice === 'copy') assert.ok(b.lib.list().some(row => row.title === '副本' && b.sync.status(row) === 'unbound'));
    await a.sync.sync(ka);
    assert.equal(a.read(ka).title, choice + (choice === 'local' ? ' B' : ' A2'));
    assert.equal(a.read(ka).title, b.read(kb).title);
    assert.equal(await b.sync.checkSynced(kb), uid);
  }
  await a.client.request('/api/v1/maps/' + uid, 'DELETE');
  await assert.rejects(b.sync.sync(kb), /missing/);
  await b.client.logout();
  assert.equal(b.read(kb).title, 'local B');
  assert.equal(b.lib.list().length, 2);
});

test('Go + SQLite: device sessions, protected cloud share, revocation while dirty and trash restoration', { skip: !serverBinary }, async t => {
  const { phone, login, password } = await disposable(t);
  const a = device(t, phone()), b = phone();
  await a.client.login(origin, login, password);
  await b.login(origin, login, password);
  const sessions = await devices(a.client);
  assert.equal(sessions.length, 2);
  await assert.rejects(revokeDevice(a.client, sessions.find(s => s.current)!), /denied/);
  await revokeDevice(a.client, sessions.find(s => !s.current)!);
  await assert.rejects(devices(b), /reauth/);
  assert.equal((await security(a.client)).enabled, false);
  const key = a.lib.insert(newMap('发布测试'));
  const settings: ShareSettings = { password: 'test-1234', allowDownload: false, showNotes: false, expiresInDays: 7 };
  await assert.rejects(createLink(a.client, a.sync, key, settings), /notSynced/);
  await a.sync.sync(key, true);
  for (const invalid of ['   ', '    ', ' 1234', '123']) {
    await assert.rejects(createLink(a.client, a.sync, key, { ...settings, password: invalid }), /shareInvalid/);
  }
  assert.deepEqual(await links(a.client, a.sync, key), []);
  const created = await createLink(a.client, a.sync, key, settings);
  assert.match(created.url, /^https:\/\/wmind\.example\.test\/s\/[A-Za-z0-9_-]{22}$/);
  assert.equal(created.hasPassword, true);
  assert.equal(created.allowDownload, false);
  assert.equal(created.showNotes, false);
  assert.ok(created.expires);
  assert.ok(!JSON.stringify(created).includes(settings.password));
  assert.equal((await links(a.client, a.sync, key))[0].uid, created.uid);
  a.rename(key, 'draft');
  await assert.rejects(createLink(a.client, a.sync, key, settings), /notSynced/);
  await revokeLink(a.client, a.sync, key, created);
  assert.deepEqual(await links(a.client, a.sync, key), []);
  await a.client.request('/api/v1/maps/' + created.mapUid, 'DELETE');
  assert.equal((await trash(a.client))[0].uid, created.mapUid);
  await restoreMap(a.client, created.mapUid);
  assert.deepEqual(await trash(a.client), []);
  assert.equal(a.read(key).title, 'draft');
  await assert.rejects(generate(a.client, 'sample'), /aiUnavailable/);
});

test('AI is prompt-only, bounded and entirely separate from map uploads, cancellation keeps the account', async t => {
  let count = 0;
  const client = await fake(async (_url, init) => {
    assert.deepEqual(JSON.parse(init.body!), { prompt: 'Test' });
    count++;
    if (count === 1) return Response.json({ data: { title: 'AI', children: [{ title: 'part', children: [] }] } });
    if (count === 2) return Response.json({ data: { title: 'AI', children: Array(500).fill({ title: 'too many' }) } });
    return new Promise((_, fail) => init.signal.addEventListener('abort', () => fail(Error('cancel'))));
  });
  const a = device(t, client);
  const result = await generate(client, ' Test ');
  assert.equal(result.sheets[0].rootTopic.children.attached[0].title, 'part');
  assert.equal(a.lib.list().length, 0);
  await assert.rejects(generate(client, 'Test'), /aiFailed/);
  const pending = generate(client, 'Test');
  client.cancelRequests();
  await assert.rejects(pending, /cancelled/);
  assert.ok(client.identity());
});
