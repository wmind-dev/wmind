import { BASE, check, launchBrowser, newPage, run } from './lib/harness.mjs';

// Use the true web shell and only local HTTP fixtures. No real accounts or model key.
run(async () => {
  const browser = await launchBrowser();
  try {
    const { page, errors } = await newPage(browser);
    page.setDefaultTimeout(8000);
    const localUser = { uid: 'desktop-user', username: 'desktop-user', nickname: '测试', avatarUrl: '', email: 'desktop@example.test', role: 'admin', status: 'active' };
    const aiConfig = { enabled: true, baseUrl: 'https://provider.invalid/v1', model: 'fixture-model',
      reasoningEffort: '', apiKeySet: true, systemPrompt: 'fixed' };
    let cloud = { connected: false };
    let localEnabled = false;
    let remoteEnabled = false;
    let remoteUnavailable = false;
    let redirect = false;
    let redirectedCalls = 0;
    let localGenerations = 0, desktopStatusReads = 0;
    const remotePosts = [], remoteScopes = [], remoteSaves = [], creations = [];
    let created;
    await page.addInitScript(() => {
      if (sessionStorage.getItem('wmind-ai-fixture-mode') !== 'web') {
        window.__WMIND__ = { mode: 'local', authToken: 'local-fixture' };
      }
    });
    await page.route('**/unexpected-ai-redirect**', route => {
      redirectedCalls++;
      return route.fulfill({ status: 418, body: 'must not redirect' });
    });
    await page.route('**/desktop/**', route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      const method = request.method();
      const reply = data => route.fulfill({ json: { data } });
      if (path === '/desktop/status') { desktopStatusReads++; return reply({ mode: 'local', cloud, conflictMaps: [] }); }
      if (path === '/desktop/remote-api/site/config') {
        remoteScopes.push(request.headers()['x-wmind-ai-scope']);
        if (remoteUnavailable) return route.fulfill({ status: 502, json: { error: { code: 'REMOTE_UNAVAILABLE' } } });
        return reply({ aiEnabled: remoteEnabled });
      }
      if (path === '/desktop/remote-api/admin/settings') return reply({ 'site.name': 'wmind', 'auth.password_min_length': 8 });
      if (path === '/desktop/remote-api/admin/backups') return reply({
        configuration: { enabled: false, retainCount: 30, skipUnchanged: false, cron: '0 3 * * *', timezone: 'Asia/Shanghai',
          target: 's3', webdav: { url: '', username: '' }, s3: { endpoint: '', region: 'us-east-1', bucket: '', prefix: '', pathStyle: true } },
        busy: false, history: [], nextRuns: [], maxUploadBytes: 1000,
      });
      if (path === '/desktop/remote-api/admin/backups/schedule') return reply({ nextRuns: [] });
      if (path === '/desktop/remote-api/admin/ai') {
        if (method === 'PUT') {
          remoteSaves.push({ ...request.postDataJSON(), scope: request.headers()['x-wmind-ai-scope'] });
          aiConfig.model = remoteSaves.at(-1).model;
        }
        return reply(aiConfig);
      }
      if (path === '/desktop/remote-api/ai/generate') {
        remotePosts.push({ ...request.postDataJSON(), headers: request.headers() });
        if (redirect) return route.fulfill({ status: 307, headers: { Location: '/unexpected-ai-redirect' } });
        return reply({ title: '远程 AI 结果', children: [{ title: '计划', children: [] }] });
      }
      return reply([]);
    });
    await page.route('**/api/v1/**', route => {
      const r = route.request(), method = r.method(), path = new URL(r.url()).pathname;
      let data;
      if (path === '/api/v1/auth/me') data = localUser;
      if (path === '/api/v1/auth/refresh') data = { user: localUser, accessToken: 'web-fixture', expiresIn: 900 };
      if (path === '/api/v1/site/config') data = { siteName: 'Wmind', importEnabled: true, aiEnabled: localEnabled };
      if (path === '/api/v1/ai/generate') { localGenerations++; data = { title: '本机 AI 结果', children: [] }; }
      if (path === '/api/v1/maps' && method === 'POST') {
        creations.push(r.postDataJSON());
        created = { ...creations.at(-1), uid: 'ai-result', updatedAt: '2026-12-01T00:00:00Z', nodeCount: 2, version: 1 };
        data = created;
      }
      if (path === '/api/v1/maps/ai-result') data = created;
      return route.fulfill({ json: { data: data ?? [], pagination: { page: 1, pageSize: 24, total: 0, totalPages: 1 } } });
    });

    const aiButton = page.getByRole('button', { name: 'AI生成', exact: true });
    const generation = page.getByRole('button', { name: '生成导图', exact: true });
    const ready = async () => { await page.getByRole('button', { name: '导入', exact: true }).waitFor(); };
    async function go(local, connected, enabled, scope = 'session-a') {
      localEnabled = local;
      remoteEnabled = enabled;
      cloud = connected ? { connected: true, serverUrl: 'https://server.example.test', aiScope: scope, role: 'admin' } : { connected: false };
      const remote = connected ? page.waitForResponse(r => r.url().endsWith('/desktop/remote-api/site/config')) : null;
      await page.goto(BASE);
      await ready();
      await remote;
    }
    async function complete(text) {
      await aiButton.click();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('textbox', { name: '生成要求' }).fill(text);
      await generation.click();
      await page.waitForURL('**/maps/ai-result');
    }

    await go(false, false, false);
    check('桌面无连接且本机未配置时不显示 AI', await aiButton.count() === 0);
    await go(true, false, false);
    await complete('本机输入');
    check('桌面未连接沿用本机 AI，并保存本机导图', localGenerations === 1 && remotePosts.length === 0 && creations[0].title === '本机 AI 结果');

    await go(false, true, true);
    await complete('远端输入');
    check('已连接显示服务器 AI，生成只走带绑定的代理，保存只发生在本机', remotePosts.length === 1
      && remotePosts[0].headers['x-wmind-ai-scope'] === 'session-a' && !remotePosts[0].headers.authorization
      && remotePosts[0].prompt === '远端输入' && localGenerations === 1 && creations[1].title === '远程 AI 结果');

    await page.goto(BASE + '/site-settings');
    await page.getByRole('tab', { name: 'AI', exact: true }).click();
    await page.getByRole('textbox', { name: 'Model', exact: true }).fill('updated-remote-model');
    const saved = page.waitForResponse(r => r.url().endsWith('/desktop/remote-api/admin/ai') && r.request().method() === 'PUT');
    await page.getByRole('button', { name: '保存', exact: true }).click();
    await saved;
    check('网站设置 AI 的修改只提交到当前远端', remoteSaves.length === 1 && remoteSaves[0].scope === 'session-a'
      && remoteSaves[0].model === 'updated-remote-model' && remoteSaves[0].apiKey === '');

    await go(true, true, false, 'session-b');
    check('换账号读取新 scope，远端禁用时本机有效也不回退', remoteScopes.at(-1) === 'session-b' && await aiButton.count() === 0);
    remoteUnavailable = true;
    await go(true, true, true, 'session-c');
    check('远端接口不可用时不会自动使用本机 AI', await aiButton.count() === 0);
    remoteUnavailable = false;

    redirect = true;
    await go(true, true, true);
    await aiButton.click();
    await page.getByRole('textbox', { name: '生成要求' }).fill('禁止转发');
    await generation.click();
    await page.getByRole('dialog').getByRole('alert').waitFor();
    check('代理重定向不发送下一站也不保存空图', remotePosts.at(-1).prompt === "禁止转发" && redirectedCalls === 0 && creations.length === 2);
    const reads = desktopStatusReads;
    await page.evaluate(() => sessionStorage.setItem('wmind-ai-fixture-mode', 'web'));
    localEnabled = true;
    await page.goto(BASE);
    await ready();
    await complete('浏览器输入');
    check('浏览器继续使用同站点 AI 与保存接口，不查询桌面连接', localGenerations === 2 && remotePosts.length === 2
      && desktopStatusReads === reads && creations.length === 3);
    check('没有未捕获的页面异常', errors.length === 0, errors.join('; '));
  } finally { await browser.close(); }
});
