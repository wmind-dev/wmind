/** Browser UI fixture: no real credentials or remote server. */
import assert from 'node:assert/strict';
import { BASE, check, launchBrowser, newPage, run, summary } from './lib/harness.mjs';

const at = '2026-12-13T10:00:00Z';
const profile = { uid: 'user', username: 'fixture', nickname: '本地用户', email: 'user@example.test', avatarUrl: '', role: 'user', status: 'active', settings: {} };
const key = '/auth/sessions';
const make = (id, platform, device, current = false) => ({ id, platform, device, current, createdAt: at, lastActiveAt: at });
const button = (where, name) => where.getByRole('button', { name, exact: true });

async function fixture(page, desktop) {
  const state = {
    sessions: [make('desktop', 'desktop', 'Wmind Desktop · Windows', desktop),
      make('web', 'web', 'Chrome · Linux', !desktop), make('mobile', 'mobile', '')],
    connected: true, server: 'https://example.test', email: 'test@example.test', requests: [], behavior: '',
  };
  await page.addInitScript((desktop) => {
    localStorage.setItem('wmind:locale', 'zh-CN');
    if (desktop) window.__WMIND__ = { mode: 'local', authToken: 'local-fixture' };
  }, desktop);
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== new URL(BASE).origin) return route.abort();
    const path = url.pathname;
    const fail = (status) => route.fulfill({ status, json: { error: { code: 'RESOURCE_NOT_FOUND', message: 'Fixture response' } } });
    const ok = (data) => route.fulfill({ json: { data } });
    const base = desktop ? '/desktop/remote-api' : '/api/v1';
    if (path.startsWith(base + key)) {
      state.requests.push({ method: request.method(), path, authorization: request.headers().authorization });
      if (path === base + key) {
        if (state.behavior === 'old') return fail(404);
        if (state.behavior === 'offline') return route.abort();
        return ok({ sessions: state.sessions });
      }
      if (state.behavior === 'delete-failure') return fail(503);
      const id = path.split('/').at(-1);
      const removed = state.sessions.find(item => item.id === id);
      state.sessions = state.sessions.filter(item => item.id !== id);
      if (!removed || state.behavior === 'already-revoked') return fail(404);
      assert.equal(request.method(), 'DELETE');
      return route.fulfill({ status: 204 });
    }
    if (desktop && path.startsWith('/api/v1/auth/sessions')) {
      throw new Error('A desktop session request must not reach the local account API');
    }
    if (desktop && path === '/desktop/status') {
      return ok({ mode: 'local', cloud: { connected: state.connected, serverUrl: state.server, email: state.email }, conflictMaps: [] });
    }
    if (desktop && path === '/desktop/cloud/disconnect') {
      state.connected = false;
      return ok({});
    }
    if (path === '/api/v1/auth/refresh') return ok({ accessToken: 'web-fixture', user: profile, expiresIn: 900 });
    if (path === '/api/v1/auth/me') return ok(profile);
    if (path === '/api/v1/auth/2fa/status') return ok({ enabled: false, recoveryCodesRemaining: 0 });
    if (path === '/api/v1/site/config') return ok({ siteName: 'Wmind', brand: 'Wmind' });
    if (path.startsWith('/api/v1/') || path.startsWith('/desktop/')) return ok([]);
    return route.continue();
  });
  return state;
}

run(async () => {
  const browser = await launchBrowser({ width: 360, height: 800 });
  try {
    const { page, errors } = await newPage(browser);
    page.setDefaultTimeout(8000);
    const state = await fixture(page, false);
    await page.goto(BASE + '/account');
    const section = page.locator('section').filter({ has: page.getByRole('heading', { name: '登录设备', exact: true }) });
    const row = (name) => section.getByRole('listitem').filter({ hasText: name });
    await row('Chrome · Linux').getByText('当前设备').waitFor();
    check('网页在 360px 显示当前浏览器、桌面、移动端及时间，当前设备不可踢出',
      await row('Chrome · Linux').getByRole('button').count() === 0 && await row('Chrome · Linux').locator('time').count() === 2
      && await row('Wmind Desktop · Windows').isVisible() && await row('移动端').isVisible()
      && await section.evaluate(node => node.scrollWidth <= node.clientWidth));
    await button(section, '退出设备：Wmind Desktop · Windows').click();
    const confirm = page.getByRole('dialog', { name: '退出此设备？', exact: true });
    await button(confirm, '取消').click();
    check('取消不发送撤销请求', !state.requests.some(r => r.method === 'DELETE'));
    await button(section, '退出设备：Wmind Desktop · Windows').click();
    state.behavior = 'delete-failure';
    await button(confirm, '退出设备').click();
    await confirm.getByRole('alert').waitFor();
    state.behavior = '';
    await button(confirm, '退出设备').click();
    await section.getByText('已退出该设备。').waitFor();
    await row('Wmind Desktop · Windows').waitFor({ state: 'hidden' });
    check('撤销失败不假报成功，重试仅撤销所选设备且其余行不变',
      state.requests.filter(r => r.method === 'DELETE').every(r => r.path.endsWith('/desktop') && r.authorization === 'Bearer web-fixture')
      && await row('Chrome · Linux').isVisible() && await row('移动端').isVisible());
    state.behavior = 'already-revoked';
    await button(section, '退出设备：移动端').click();
    await button(confirm, '退出设备').click();
    await section.getByText('该会话已不存在。').waitFor();
    check('已失效设备刷新列表，不误报服务器不支持', !await confirm.isVisible());
    state.behavior = 'old';
    await button(section, '刷新').click();
    await section.getByText(/此服务器版本不支持/).waitFor();
    state.behavior = 'offline';
    await button(section, '刷新').click();
    await section.getByText(/未能读取设备列表/).waitFor();
    state.behavior = '';
    state.sessions = [];
    await button(section, '刷新').click();
    await section.getByText('没有活跃的登录设备。').waitFor();
    check('旧服务器、网络失败和空列表是三种状态，均可手动刷新', await button(section, '刷新').isEnabled());
    await page.getByRole('combobox', { name: '界面语言', exact: true }).click();
    await page.getByRole('option', { name: 'English', exact: true }).click();
    await page.getByText('No active sessions.').waitFor();
    check('切换英语实时更新标题和空状态', await page.getByRole('heading', { name: 'Signed-in devices' }).isVisible());

    const { page: desktop, errors: desktopErrors } = await newPage(browser);
    desktop.setDefaultTimeout(8000);
    const cloud = await fixture(desktop, true);
    await desktop.goto(BASE);
    const openDesktopAccount = async () => {
      await button(desktop, '用户菜单').click();
      await desktop.getByRole('menuitem').filter({ hasText: 'test@example.test' }).click();
    };
    await openDesktopAccount();
    const account = desktop.getByRole('dialog', { name: '云端账户', exact: true });
    await account.getByText('当前设备').waitFor();
    await button(account, '退出设备：Chrome · Linux').click();
    const desktopConfirm = desktop.getByRole('dialog', { name: '退出此设备？' });
    await desktop.keyboard.press('Escape');
    await desktopConfirm.waitFor({ state: 'hidden' });
    check('桌面账户中 Esc 只关确认窗口', await account.isVisible() && !cloud.requests.some(r => r.method === 'DELETE'));
    await button(account, '退出设备：Chrome · Linux').click();
    await button(desktopConfirm, '退出设备').click();
    await account.getByText('已退出该设备。').waitFor();
    check('桌面通过本机云代理管理设备，不携带本地访问令牌',
      cloud.requests.every(r => r.path.startsWith('/desktop/remote-api/') && r.authorization === undefined));
    await button(account, '关闭').click();
    cloud.sessions = [make('new', 'desktop', 'Wmind Desktop · macOS', true)];
    await openDesktopAccount();
    await account.getByText('Wmind Desktop · macOS').waitFor();
    check('重开账户刷新列表，没有旧连接的记录', await account.getByText('Wmind Desktop · Windows').count() === 0);
    await button(account, '退出登录').click();
    const signOut = desktop.getByRole('dialog', { name: '退出登录？', exact: true });
    await button(signOut, '退出登录').click();
    await account.getByText('密码', { exact: true }).waitFor();
    const calls = cloud.requests.length;
    await button(account, '关闭').click();
    await button(desktop, '用户菜单').click();
    await desktop.getByRole('menuitem', { name: '登录', exact: true }).click();
    await account.getByText('密码', { exact: true }).waitFor();
    check('断开连接后不再显示或请求云端会话', await account.getByRole('heading', { name: '登录设备' }).count() === 0
      && cloud.requests.length === calls);
    check('两端无页面级 JS 异常', errors.length === 0 && desktopErrors.length === 0);
  } finally { await browser.close(); }
  summary();
});
