import { test, type TestContext } from 'node:test';
import { devices, security, revokeDevice, trash, restoreMap, generate, links, createLink, revokeLink, type ShareSettings } from '../src/cloud/actions';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { listOwnedLinks, updateOwnedLink, revokeOwnedLink } from '../src/cloud/ownedLinks';
import { DatabaseSync } from 'node:sqlite';
import { ulid } from '@/editor/model/ids';
import { changeTitleCommand } from '@/editor/commands/document';
import { newMap } from '../src/documents';
import { openLibrary, type Storage } from '../src/library';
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
    lib.rename(lib.list().find(row => row.key === key)!, title);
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

const runAuto = (phone: ReturnType<typeof device>) => phone.sync.auto(new AbortController().signal);

test('automatic sync downloads only cloud maps, defers open editors and does not revive removed local copies', async t => {
  const remote = cloudMap();
  let detail = 0;
  const a = device(t, await fake(async (url, init) => {
    assert.equal(init.method, 'GET', 'an unbound or excluded file must not be written');
    if (url.includes('updated_since=')) return Response.json({ data: [remote] });
    detail++;
    return Response.json({ data: remote });
  }));
  const privateKey = a.lib.insert(newMap('私人草稿'));
  assert.equal((await runAuto(a)).pulled, 1);
  const key = a.sync.find(remote.uid)!;
  assert.equal(a.sync.status(a.lib.list().find(row => row.key === privateKey)!), 'unbound');
  assert.equal(a.sync.autoEligible(privateKey), false);
  assert.equal(a.sync.autoEligible(key), true);
  assert.equal((await runAuto(a)).pulled, 0);
  assert.equal(detail, 1);

  remote.title = '云端第二版'; remote.document.title = remote.title; remote.version++;
  const edit = a.lib.edit(key);
  const result = await runAuto(a);
  assert.equal(result.deferred, 1);
  assert.notEqual(edit.store.getState().doc.title, remote.title);
  assert.equal(edit.save(), true, 'the cached revision must not change beneath the editor');
  edit.close();
  assert.equal((await runAuto(a)).pulled, 1);
  assert.equal(a.read(key).title, remote.title);

  a.lib.remove(a.lib.list().find(row => row.key === key)!);
  assert.equal(a.sync.find(remote.uid), undefined);
  assert.equal((await runAuto(a)).pulled, 0);
  assert.equal(a.lib.list().length, 1);
  const downloaded = await a.sync.download(remote.uid);
  assert.notEqual(downloaded.key, key);
  assert.equal(a.lib.db.getFirstSync('SELECT 1 FROM cloud_excluded'), null);
  assert.equal(a.lib.list().length, 2);
});

test('auto defers only changed maps in the editor, never uploads an open draft or creates a false conflict', async t => {
  let remote = cloudMap('云端原图');
  let puts = 0, includeSummary = true;
  const phone = device(t, await fake(async (url, init) => {
    if (url.includes('updated_since=')) return Response.json({ data: includeSummary ? [remote] : [] });
    if (init.method === 'PUT') {
      const input = JSON.parse(init.body!);
      remote = { ...remote, title: input.title, document: input.document,
        version: remote.version + 1, documentHash: String(++puts).repeat(64) };
    }
    return Response.json({ data: remote });
  }));
  await runAuto(phone);
  const key = phone.sync.find(remote.uid)!;
  const editor = phone.lib.edit(key);
  // A fresh revision containing the exact same document is not pending work.
  assert.equal(editor.save(), true);
  assert.equal((await runAuto(phone)).deferred, 0);
  editor.store.getState().dispatch(changeTitleCommand('本机编辑中'));
  // Exercise both routes to the same guarded sync: changed feed, then dirty-only sweep.
  assert.equal((await runAuto(phone)).deferred, 1);
  includeSummary = false;
  assert.equal((await runAuto(phone)).deferred, 1);
  assert.equal(puts, 0);
  assert.equal(remote.title, '云端原图');
  editor.close();
  assert.equal((await runAuto(phone)).pushed, 1);
  assert.equal(puts, 1);
  assert.equal(remote.title, '本机编辑中');
  assert.equal((await runAuto(phone)).conflicts, 0);
  assert.equal(phone.sync.status(phone.lib.list()[0]), 'synced');
});

test('opening an editor during an already authorized auto upload keeps its new edit dirty without a false conflict', async t => {
  let remote = cloudMap('最初');
  let puts = 0;
  let release!: () => void;
  let requested!: () => void;
  const started = new Promise<void>(resolve => { requested = resolve; });
  const paused = new Promise<void>(resolve => { release = resolve; });
  const phone = device(t, await fake(async (url, init) => {
    if (url.includes('updated_since=')) return Response.json({ data: [remote] });
    if (init.method === 'PUT') {
      const input = JSON.parse(init.body!);
      if (puts === 0) { requested(); await paused; }
      remote = { ...remote, title: input.title, document: input.document,
        version: remote.version + 1, documentHash: String(++puts).repeat(64) };
    }
    return Response.json({ data: remote });
  }));
  await runAuto(phone);
  const key = phone.sync.find(remote.uid)!;
  phone.rename(key, '第一次');
  const running = runAuto(phone);
  await started;
  const edit = phone.lib.edit(key);
  edit.store.getState().dispatch(changeTitleCommand('第二次'));
  release();
  assert.equal((await running).pushed, 1);
  assert.equal(phone.sync.status(phone.lib.list()[0]), 'modified');
  assert.equal(edit.store.getState().doc.title, '第二次');
  assert.equal((await runAuto(phone)).deferred, 1);
  assert.equal(puts, 1);
  edit.close();
  const next = await runAuto(phone);
  assert.equal(next.pushed, 1);
  assert.equal(next.conflicts, 0);
  assert.equal(remote.title, '第二次');
});

test('incremental sync deduplicates inclusive rows and falls back to all active pages at a capped cursor', async t => {
  const origin = cloudMap('Original');
  const others = Array.from({ length: 26 }, (_, index) => cloudMap('Cloud map ' + index));
  const pages: number[] = [];
  let capped = false;
  const requested: string[] = [];
  const id = ulid();
  const phone = device(t, await fake(async (url, init) => {
    assert.equal(init.method, 'GET');
    const path = new URL(url);
    const cursor = path.searchParams.get('updated_since');
    if (cursor) {
      requested.push(cursor);
      return Response.json({ data: Array(capped ? 2000 : 2).fill(origin) });
    }
    const page = Number(path.searchParams.get('page'));
    if (page) {
      pages.push(page);
      return Response.json({ data: others.slice((page - 1) * 25, page * 25) });
    }
    return Response.json({ data: [origin, ...others].find(map => path.pathname.endsWith(map.uid)) });
  }, id));
  assert.equal((await runAuto(phone)).pulled, 1);
  capped = true;
  assert.equal((await runAuto(phone)).pulled, 26);
  assert.deepEqual(pages, [1, 2]);
  assert.equal(phone.lib.list().length, 27);
  assert.notEqual(requested[1], requested[0]);
  assert.equal((await runAuto(phone)).pulled, 0);
  assert.equal(requested[2], requested[1]);
});

test('failure leaves the cursor unchanged; later successes remain safely cached and retries do not duplicate them', async t => {
  const bad = cloudMap('Temporarily unreadable'), good = cloudMap('Cached despite the failure');
  let badDetail = true;
  const cursors: string[] = [];
  const phone = device(t, await fake(async url => {
    const cursor = new URL(url).searchParams.get('updated_since');
    if (cursor) { cursors.push(cursor); return Response.json({ data: [bad, good] }); }
    if (url.endsWith(bad.uid)) return Response.json({ data: badDetail ? { ...bad, document: {} } : bad });
    return Response.json({ data: good });
  }));
  const one = await runAuto(phone);
  assert.equal(one.failed, 1);
  assert.equal(one.pulled, 1);
  badDetail = false;
  const two = await runAuto(phone);
  assert.equal(two.pulled, 1);
  assert.equal(phone.lib.list().length, 2);
  assert.deepEqual(cursors, ['1970-01-01T00:00:00Z', '1970-01-01T00:00:00Z']);
});

test('logout or session replacement prevents a late cloud body from creating a local binding', async t => {
  const remote = cloudMap();
  let released!: () => void;
  let started!: () => void;
  const wait = new Promise<void>(resolve => { released = resolve; });
  const called = new Promise<void>(resolve => { started = resolve; });
  const phone = device(t, await fake(async url => {
    if (url.endsWith('/logout')) return new Response(null, { status: 204 });
    if (url.includes('updated_since=')) return Response.json({ data: [remote] });
    started();
    await wait;
    return Response.json({ data: remote });
  }));
  const running = runAuto(phone);
  await called;
  await phone.client.logout();
  released();
  await assert.rejects(running, /reauth/);
  assert.deepEqual(phone.lib.list(), []);
  assert.equal(phone.lib.db.getFirstSync('SELECT 1 FROM cloud_cursors'), null);

  const next = await fake(async url => url.includes('updated_since=')
    ? Response.json({ data: [{ ...remote }] }) : Response.json({ data: remote }));
  const sync = openSync(phone.lib, next);
  assert.equal((await sync.auto(new AbortController().signal)).pulled, 1);
  assert.equal(phone.lib.list().length, 1);
});

test('Go + SQLite: after 2FA, cache cloud maps automatically, sync bound edits, preserve conflicts and local deletions', { skip: !serverBinary }, async t => {
  const { phone, login, password } = await disposable(t);
  const a = device(t, phone());
  await a.client.login(origin, login, password);
  const key = a.lib.insert(newMap('云端待同步'));
  await a.sync.sync(key, true);
  const uid = a.sync.owned(key).remote;
  const setup = await a.client.request('/api/v1/auth/2fa/setup', 'POST', { password }) as { secret: string };
  const { totp } = await import('./cloud/server');
  const enabled = await a.client.request('/api/v1/auth/2fa/enable', 'POST',
    { password, code: totp(setup.secret) }) as { recoveryCodes: string[] };
  const b = device(t, phone());
  await b.client.login(origin, login, password);
  assert.equal(b.client.verifying, true);
  await assert.rejects(runAuto(b), /reauth/);
  await b.client.verify(enabled.recoveryCodes[0]);
  // Enabling 2FA revokes older device sessions. Reconnect the first
  // device without touching its offline map or its sync bindings.
  await assert.rejects(runAuto(a), /reauth/);
  await a.client.login(origin, login, password);
  await a.client.verify(enabled.recoveryCodes[1]);
  assert.equal((await runAuto(b)).pulled, 1);
  const local = b.sync.find(uid)!;
  assert.equal(b.read(local).title, '云端待同步');

  b.lib.insert(newMap('不上传的手机本机图'));
  b.rename(local, '手机单边修改');
  assert.equal((await runAuto(b)).pushed, 1);
  await runAuto(a);
  assert.equal(a.read(key).title, '手机单边修改');
  assert.equal((await a.sync.list()).length, 1);

  a.rename(key, '桌面冲突');
  b.rename(local, '手机冲突');
  await runAuto(a);
  assert.equal((await runAuto(b)).conflicts, 1);
  assert.equal(b.read(local).title, '手机冲突');
  assert.equal(a.read(key).title, '桌面冲突');
  assert.equal((await runAuto(b)).pushed, 0);
  const conflict = await b.sync.sync(local);
  assert.ok(conflict.kind === 'conflict');
  await b.sync.resolve(conflict, 'copy', '冲突保留副本');
  assert.equal(b.read(local).title, '桌面冲突');

  await a.client.request('/api/v1/maps/' + uid, 'DELETE');
  await runAuto(b);
  assert.equal(b.sync.status(b.lib.list().find(row => row.key === local)!), 'removedRemote');
  assert.equal(b.sync.autoEligible(local), false);
  assert.equal(b.read(local).title, '桌面冲突');
  b.lib.remove(b.lib.list().find(row => row.key === local)!);
  await restoreMap(a.client, uid);
  await runAuto(b);
  assert.equal(b.sync.find(uid), undefined);
  assert.equal((await b.sync.download(uid)).kind, 'downloaded');
  assert.ok(b.lib.list().some(row => row.title === '冲突保留副本'));
});

test('Go + SQLite: own-link pagination, legacy password protection, updates and revocation', { skip: !serverBinary }, async t => {
  const { phone, login, password, sqlitePath } = await disposable(t);
  const a = device(t, phone());
  const outsider = phone();
  await a.client.login(origin, login, password);
  const otherPassword = randomBytes(20).toString('hex') + 'B3!';
  await a.client.request('/api/v1/admin/users', 'POST', {
    username: 'other', email: 'other@example.test', password: otherPassword, nickname: 'Other', role: 'user',
  });
  await outsider.login(origin, 'other', otherPassword);
  const key = a.lib.insert(newMap('Test ownership'));
  await a.sync.sync(key, true);
  const settings: ShareSettings = { password: 'fixture-1234', allowDownload: false, showNotes: false, expiresInDays: 7 };
  const legacy = await createLink(a.client, a.sync, key, settings);
  const fresh = await createLink(a.client, a.sync, key, settings);
  const db = new DatabaseSync(sqlitePath);
  try { db.prepare('UPDATE share_links SET password_ciphertext = ? WHERE uid = ?').run('', legacy.uid); }
  finally { db.close(); }
  const page1 = await listOwnedLinks(a.client, { page: 1, pageSize: 1, mapUid: legacy.mapUid });
  const page2 = await listOwnedLinks(a.client, { page: 2, pageSize: 1, mapUid: legacy.mapUid });
  assert.deepEqual(page1.pagination, { page: 1, pageSize: 1, total: 2, totalPages: 2 });
  assert.deepEqual(page2.pagination, { page: 2, pageSize: 1, total: 2, totalPages: 2 });
  const listed = [...page1.items, ...page2.items];
  assert.equal(listed.find(link => link.uid === fresh.uid)?.password, settings.password);
  const old = listed.find(link => link.uid === legacy.uid)!;
  assert.equal(old.url, legacy.url);
  assert.equal(old.hasPassword, true);
  assert.equal(old.password, null);
  assert.equal(old.mapTitle, 'Test ownership');
  assert.equal((await listOwnedLinks(a.client, { mapUid: ulid() })).pagination.total, 0);
  assert.deepEqual((await listOwnedLinks(outsider)).items, []);
  await assert.rejects(updateOwnedLink(outsider, fresh.uid, { showNotes: true }), /missing|denied/);
  await assert.rejects(revokeOwnedLink(outsider, fresh.uid), /missing|denied/);
  const changed = await updateOwnedLink(a.client, legacy.uid, { allowDownload: true, showNotes: true, expiresInDays: 0 });
  assert.equal(changed.hasPassword, true);
  assert.equal(changed.password, null);
  assert.equal(changed.allowDownload, true);
  assert.equal(changed.showNotes, true);
  assert.equal(changed.expiresAt, null);
  const replacement = await updateOwnedLink(a.client, legacy.uid, { password: 'new-fixture', expiresInDays: 30 });
  assert.equal(replacement.password, 'new-fixture');
  assert.ok(replacement.expiresAt);
  const cleared = await updateOwnedLink(a.client, legacy.uid, { password: null });
  assert.equal(cleared.hasPassword, false);
  assert.equal(cleared.password, null);
  await revokeOwnedLink(a.client, fresh.uid);
  assert.ok((await listOwnedLinks(a.client)).items.find(link => link.uid === fresh.uid)?.revokedAt);
  assert.deepEqual((await links(a.client, a.sync, key)).map(link => link.uid), [legacy.uid]);
});

test('owned-link API rejects inconsistent pages and cannot copy untrusted URLs or password fields', async () => {
  const row = { uid: ulid(), mapUid: ulid(), mapTitle: 'Sample', token: 'a'.repeat(22),
    url: 'https://external.invalid/path', hasPassword: false, password: 'unexpected!',
    allowDownload: true, showNotes: false, createdAt: '2026-01-01T00:00:00Z',
    expiresAt: null, revokedAt: null, lastViewedAt: null, viewCount: 0 };
  let malformed = false;
  const client = await fake(async () => Response.json({ data: [row], pagination: {
    page: 1, pageSize: 20, total: 1, totalPages: malformed ? 9 : 1,
  } }));
  const result = await listOwnedLinks(client);
  assert.equal(result.items[0].url, origin + '/s/' + row.token);
  assert.equal(result.items[0].password, null);
  malformed = true;
  await assert.rejects(listOwnedLinks(client), /protocol/);
  await assert.rejects(updateOwnedLink(client, row.uid, { expiresInDays: 3651 }), /shareInvalid/);
});
