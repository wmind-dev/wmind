/** Real local backend only: two isolated browsers, one same-account device revocation. */
import assert from 'node:assert/strict';
import { API, BASE, api, check, ensureUser, launchBrowser, makeUser, newPage, run, summary, uiLogin } from './lib/harness.mjs';

run(async () => {
  for (const endpoint of [BASE, API]) {
    assert.match(new URL(endpoint).hostname, /^(localhost|127\.0\.0\.1|\[::1\])$/,
      'This suite requires disposable loopback test servers.');
  }
  const fixture = makeUser('devicee2e');
  const setupToken = await ensureUser(fixture);
  const baseline = (await api('/auth/sessions', { token: setupToken })).data.sessions.length;
  const browser = await launchBrowser();
  try {
    const firefoxUA = 'Mozilla/5.0 (X11; Linux x86_64; rv:139.0) Gecko/20100101 Firefox/139.0';
    const remoteContext = await browser.newContext({ locale: 'zh-CN', userAgent: firefoxUA });
    const current = await newPage(browser);
    const other = await newPage(browser, { context: remoteContext });
    for (const context of [current.context, other.context]) {
      await context.route('**/*', route => new URL(route.request().url()).origin === new URL(BASE).origin
        ? route.continue() : route.abort());
    }
    const open = async (page) => {
      await uiLogin(page, fixture);
      await page.getByRole('button', { name: '用户菜单', exact: true }).click();
      // The account link also exposes the application version.
      const [response] = await Promise.all([
        page.waitForResponse(res => new URL(res.url()).pathname === '/api/v1/auth/sessions' && res.status() === 200),
        page.getByRole('menuitem', { name: /^个人设置/ }).click(),
      ]);
      const bearer = await response.request().headerValue('authorization');
      assert.ok(bearer?.startsWith('Bearer '), 'Settings must use the signed-in session');
      const sessions = (await response.json()).data.sessions;
      const self = sessions.find(entry => entry.current);
      assert.ok(self, 'The real API must identify the current session');
      return { sessions, self, token: bearer.slice(7) };
    };

    const target = await open(other.page);
    const owner = await open(current.page);
    assert.notEqual(owner.self.id, target.self.id);
    const selected = owner.sessions.find(entry => entry.id === target.self.id);
    assert.ok(selected?.device, 'The other browser has a display label');
    check('两个隔离浏览器登录同一账号，服务器区分两次会话',
      owner.sessions.length === baseline + 2 && selected.current === false && selected.platform === 'web');
    const section = current.page.locator('section').filter({ has: current.page.getByRole('heading', { name: '登录设备', exact: true }) });
    const row = section.getByRole('listitem').filter({ hasText: selected.device });
    await row.waitFor();
    const kick = row.getByRole('button', { name: '退出设备：' + selected.device, exact: true });
    const dialog = current.page.getByRole('dialog', { name: '退出此设备？', exact: true });
    await kick.click();
    await dialog.getByRole('button', { name: '取消', exact: true }).click();
    const stillSignedIn = await api('/auth/me', { token: target.token, raw: true });
    check('取消时另一设备仍可访问本人接口', stillSignedIn.status === 200);

    await kick.click();
    const removed = current.page.waitForResponse(res => res.request().method() === 'DELETE'
      && new URL(res.url()).pathname === '/api/v1/auth/sessions/' + selected.id);
    await dialog.getByRole('button', { name: '退出设备', exact: true }).click();
    const deletion = await removed;
    await row.waitFor({ state: 'hidden' });
    check('确认仅撤销对应设备，当前设备保留',
      deletion.status() === 204 && await section.getByText('当前设备', { exact: true }).isVisible()
      && (await api('/auth/me', { token: owner.token, raw: true })).status === 200);

    // Raw request deliberately bypasses the app's automatic 401 refresh so this
    // separately proves that the already-issued access token is revoked.
    const rejected = await api('/auth/me', { token: target.token, raw: true });
    check('未到期的访问令牌在踢出后立即 401', rejected.status === 401);
    // The second context alone retains the original Cookie. One refresh attempt
    // after revocation; do not reuse the response or launch overlapping requests.
    const refresh = await other.context.request.post(BASE + '/api/v1/auth/refresh', {
      data: {}, headers: { Origin: new URL(BASE).origin },
    });
    const remaining = await api('/auth/sessions', { token: owner.token });
    check('刷新 Cookie 也失效，当前会话及其他未选会话仍保留',
      refresh.status() === 401 && remaining.data.sessions.length === baseline + 1
      && remaining.data.sessions.some(entry => entry.id === owner.self.id && entry.current)
      && !remaining.data.sessions.some(entry => entry.id === selected.id));
    const logout = current.page.getByRole('button', { name: '退出登录', exact: true });
    const here = current.page.getByRole('dialog', { name: '退出当前浏览器登录？' });
    await logout.click();
    await here.getByRole('button', { name: '取消', exact: true }).click();
    assert.equal((await api('/auth/me', { token: owner.token, raw: true })).status, 200);
    await logout.click();
    await here.getByRole('button', { name: '退出登录', exact: true }).click();
    await current.page.waitForURL('**/login');
    check('确认后才退出当前浏览器，其他登录仍有效',
      (await api('/auth/me', { token: owner.token, raw: true })).status === 401
      && (await api('/auth/me', { token: setupToken, raw: true })).status === 200);
    check('浏览器没有未捕获异常', current.errors.length === 0 && other.errors.length === 0);
  } finally { await browser.close(); }
  return summary();
});
