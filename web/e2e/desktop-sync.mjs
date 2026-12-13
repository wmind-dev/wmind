/** 只使用模拟本机与云端数据，覆盖真实列表、详情路由、弹窗和刷新。 */
import { BASE, check, launchBrowser, newPage, run, waitForCanvas } from './lib/harness.mjs';

const uid = 'sync-map';
const at = '2026-11-10T10:00:00Z';
const version = (title, n) => ({ title, version: n, updatedAt: at, nodeCount: 1 });
const document = (title) => ({
  format: 'wmind', formatVersion: '1.0', id: uid, title,
  sheets: [{ id: 'first', title: '画布', structure: 'mindmap', rootTopic: {
    id: 'root', title, children: { attached: [], detached: [] },
  } }],
});

run(async () => {
  const browser = await launchBrowser();
  try {
    const { page, errors } = await newPage(browser);
    page.setDefaultTimeout(8000);
    let state = 'local-dirty';
    let local = version('本地内容', 3);
    let remote = version('云端内容', 5);
    let offline = true;
    let conflict = false;
    let copyFailure = false;
    let resolveFailure = false;
    let copies = 0;
    const writes = [];
    const token = () => String(local.version) + ':' + String(remote.version);
    await page.addInitScript(() => { window.__WMIND__ = { mode: 'local', authToken: 'fixture' }; });
    await page.route('**/desktop/**', async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.replace('/desktop', '');
      const reply = (data) => route.fulfill({ json: { data } });
      const fail = (error) => route.fulfill({ status: 409, json: { error } });
      if (request.method() === 'POST') writes.push(path);
      if (path === '/status') return reply({ cloud: { connected: true }, conflictMaps: [] });
      if (path === '/maps/sources') return reply([{ mapUid: uid, remoteUid: uid, state, deleted: false }]);
      if (path === '/maps/' + uid + '/upload') {
        if (offline) return fail('无法连接云端，请检查网络后重试');
        state = conflict ? 'conflict' : 'synced';
        if (!conflict) remote = version(local.title, remote.version + 1);
        return reply({ mapUid: uid, remoteUid: uid, state });
      }
      if (path === '/maps/' + uid + '/conflict') {
        if (offline) return fail('无法连接云端，请检查网络后重试');
        return reply({ local, remote, token: token() });
      }
      if (path === '/maps/' + uid + '/resolve') {
        const choice = request.postDataJSON();
        if (resolveFailure || choice.token !== token()) return fail('版本已变化');
        if (choice.keepLocal === true) remote = version(local.title, remote.version + 1);
        else if (choice.keepLocal === false) local = version(remote.title, local.version + 1);
        else return fail('缺少选择');
        state = 'synced';
        return reply({ mapUid: uid, resolved: true });
      }
      if (path.endsWith('/touch')) state = 'local-dirty';
      return reply([]);
    });
    await page.route('**/api/v1/**', async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.replace('/api/v1', '');
      const map = { ...local, uid, sizeBytes: 120, thumbnailUrl: '', createdAt: at };
      let data = [];
      if (path === '/auth/me') data = { uid: 'test', username: 'user', role: 'user', nickname: '测试', avatarUrl: '', email: '', status: 'active' };
      if (path === '/site/config') data = { siteName: 'wmind', brand: 'wmind' };
      if (path === '/maps') data = [map];
      if (path === '/maps/' + uid) {
        if (request.method() === 'PUT') local = version(request.postDataJSON().title, local.version + 1);
        data = { ...map, ...local, document: document(local.title) };
      }
      if (path.endsWith('/duplicate')) {
        if (copyFailure) return route.fulfill({ status: 500, json: { error: { code: 'FAILED', message: '复制失败' } } });
        copies++;
        data = { ...map, uid: 'copy', title: '副本', document: document(local.title) };
      }
      return route.fulfill({ json: { data, pagination: { page: 1, pageSize: 24, total: 1, totalPages: 1 } } });
    });

    await page.goto(BASE);
    const card = page.locator('article').first();
    const button = (where, name) => where.getByRole('button', { name });
    const dialog = page.getByRole('dialog');
    const resolve = button(card, /处理冲突/);
    const sync = button(card, /立即同步/);
    await card.getByText('本地内容').waitFor();
    await sync.click();
    await page.getByText(/无法连接云端/).first().waitFor();
    check('离线不误报成功、保留重试，徽标不会打开导图', await sync.isEnabled() && new URL(page.url()).pathname === '/');
    offline = false;
    await sync.click();
    await card.getByText('已同步').waitFor();
    check('单图同步不触发整库', writes.length === 2 && writes.every((p) => p.endsWith('/sync-map/upload')));
    state = 'local-dirty';
    conflict = true;
    remote = version('云端内容', 5);
    await page.reload();
    await sync.click();
    await dialog.getByText('云端内容').waitFor();
    await dialog.getByRole('radio', { name: /用本地版本覆盖云端/ }).check();
    await button(dialog, '取消').click();
    check('碰到冲突立即展示，取消不写入', state === 'conflict' && !writes.some((p) => p.endsWith('/resolve')));
    await page.reload();
    offline = true;
    await resolve.click();
    await dialog.getByText(/无法连接云端/).waitFor();
    offline = false;
    await button(dialog, '重试').click();
    await dialog.getByRole('radio', { name: /用本地版本覆盖云端/ }).check();
    await button(dialog, '确认覆盖云端').click();
    await card.getByText('已同步').waitFor();
    check('刷新后可重新处理、预览断网可重试，保留本地', remote.title === '本地内容');

    state = 'conflict';
    remote = version('新版云端', 7);
    await page.reload();
    await resolve.click();
    const chooseCopy = () => dialog.getByRole('radio', { name: /另存为本地副本/ }).check();
    await chooseCopy();
    copyFailure = true;
    const confirmCopy = button(dialog, '确认另存并采用云端');
    await confirmCopy.click();
    await dialog.getByRole('alert').waitFor();
    check('复制未成功前不丢弃本机版本', copies === 0 && state === 'conflict' && writes.filter((p) => p.endsWith('/resolve')).length === 1);
    copyFailure = false;
    resolveFailure = true;
    await confirmCopy.click();
    await dialog.getByText(/版本已变化/).waitFor();
    check('部分失败仍保留副本与冲突', copies === 1 && state === 'conflict');
    resolveFailure = false;
    await confirmCopy.click();
    await card.getByText('新版云端').waitFor();
    check('重试不重复复制，原图采用云端', copies === 1 && local.title === remote.title);

    state = 'conflict';
    remote = version('编辑器采用云端', 8);
    await page.goto(BASE + '/maps/' + uid);
    await waitForCanvas(page);
    const footer = page.locator('footer');
    await button(footer, /处理冲突/).click();
    await dialog.getByRole('radio', { name: /放弃本地修改/ }).check();
    await button(dialog, '确认放弃本地修改').click();
    await page.locator('g.wmind-topic').filter({ hasText: '编辑器采用云端' }).first().waitFor();
    await footer.getByText('已同步').waitFor();
    check('编辑器采用云端后画布与状态同步刷新', state === 'synced');
    conflict = false;
    await page.getByRole('textbox', { name: '未命名导图' }).fill('再次本机编辑');
    await button(footer, /立即同步/).waitFor();
    check('编辑器本机保存后直接出现同步入口', local.title === '再次本机编辑' && state === 'local-dirty');
    await button(footer, /立即同步/).click();
    await footer.getByText('已同步').waitFor();
    await page.getByRole('link', { name: '返回', exact: true }).click();
    await card.getByText('再次本机编辑').waitFor();
    await card.getByText('已同步').waitFor();
    check('编辑器推送最新修改，返回列表仍正确', remote.title === local.title && state === 'synced');
    check('页面无未处理异常', errors.length === 0, errors.join('\n'));
  } finally {
    await browser.close();
  }
});
