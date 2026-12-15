/** Chromium with local synthetic maps; all API writes are intercepted. */
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const port = 5188;
const base = 'http://127.0.0.1:' + port;
const server = await createServer({ server: { host: '127.0.0.1', port, strictPort: true } });
await server.listen();
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM,
  args: process.env.CI ? ['--no-sandbox'] : [] });
try {
  const page = await browser.newPage({ locale: 'en-US' });
  page.setDefaultTimeout(10000);
  const desktop = process.env.WMIND_HISTORY_DESKTOP === '1';
  if (desktop) await page.addInitScript(() => { window.__WMIND__ = { mode: 'local', apiBase: '/api/v1', authToken: 'fixture' }; });
  const uid = 'history-fixture';
  let liveVersion = 8, rejected = true, restored = 0, writes = 0;
  const doc = title => ({ format: 'wmind', formatVersion: '1.0', id: uid, title,
    sheets: [{ id: 'first', title: 'Synthetic canvas', structure: 'mindmap', rootTopic: {
      id: 'root', title, children: { attached: [], detached: [] },
    } }] });
  const term = { version: 7, title: 'Archived topic', createdAt: '2026-12-01T01:00:00Z', sizeBytes: 200 };
  const user = { uid: 'fixture-user', username: 'fixture', email: '', nickname: '', avatarUrl: '', role: 'user', status: 'active',
    settings: {} };
  await page.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== base) return route.abort();
    if (desktop && url.pathname.startsWith("/desktop/")) return route.fulfill({status: 503, json:{error:"offline fixture"}});
    if (!url.pathname.startsWith('/api/v1/')) return route.continue();
    const p = url.pathname.slice('/api/v1/'.length);
    let data = p === 'auth/refresh' ? { accessToken: 'fixture', expiresIn: 900, user }
      : p === 'auth/me' ? user : { siteName: 'wmind', brand: 'wmind', exportEnabled: true };
    if (p === 'maps/' + uid) {
      if (req.method() === 'PUT') writes++;
      data = { uid, title: restored ? term.title : 'Current topic', document: doc(restored ? term.title : 'Current topic'),
        version: liveVersion, thumbnailUrl: '', updatedAt: '2026-12-02T01:00:00Z' };
    }
    if (p.endsWith('/revisions')) data = { items: [term], retention: 10, currentVersion: liveVersion, hasMore: false };
    if (p.endsWith('/revisions/7')) data = { ...term, document: doc(term.title) };
    if (p.endsWith('/revisions/7/restore')) {
      assert.equal(req.method(), 'POST');
      assert.deepEqual(req.postDataJSON(), { expectedVersion: 8 });
      if (rejected) return route.fulfill({ status: 409, json: { error: { code: 'MAP_VERSION_CONFLICT', message: 'stale' } } });
      restored++;
      data = { uid, version: ++liveVersion };
    }
    return route.fulfill({ json: { data } });
  });
  const button = name => page.getByRole('button', { name, exact: true });
  const topic = title => page.locator('g.wmind-topic[aria-label="' + title + '"]');
  await page.goto(base + '/maps/' + uid);
  await topic('Current topic').waitFor();
  await button(/Version history|版本历史/).click();
  if (desktop) {
    await page.getByText(/Local history works offline|本地历史可离线使用/).waitFor();
    assert.equal(await button(/Show cloud history|查看云端历史/).count(), 0);
  }
  await button(/View|查看/).click();
  await page.locator('dialog g.wmind-topic').filter({ hasText: term.title }).waitFor();
  assert.equal(restored, 0);
  assert.equal(writes, 0);
  await page.keyboard.press('Escape');
  await button(/Restore|恢复/).click();
  assert.equal(restored, 0);
  await button(/Confirm restore|确认恢复/).click();
  await page.getByText(/current version changed|当前版本已变化/i).waitFor();
  assert.equal(restored, 0);
  rejected = false;
  await button(/Confirm restore|确认恢复/).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  await topic(term.title).waitFor().catch(async error => { console.error({ restored, writes, url: page.url(), body: (await page.locator('body').innerText()).slice(-1000) }); throw error; });
  assert.equal(restored, 1);
  assert.equal(writes, 0);
  console.log('PASS read-only modal, explicit confirmation, stale conflict, CAS restore and reload without duplicate save');
} finally {
  await browser.close();
  await server.close();
}
