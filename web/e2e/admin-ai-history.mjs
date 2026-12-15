import { BASE, check, launchBrowser, newContext, run, summary } from './lib/harness.mjs';

run(async () => {
  const browser = await launchBrowser();
  try {
    for (const [locale, heading, search, go, open, result] of [
      ['en-US', 'AI conversation history', 'Search conversation titles', 'Filter', 'View conversation', 'View result'],
      ['zh-CN', 'AI 会话历史', '按会话标题搜索', '筛选', '查看对话', '查看结果'],
    ]) {
      const context = await newContext(browser);
      await context.addInitScript(value => localStorage.setItem('wmind:locale', value), locale);
      const page = await context.newPage();
      await page.setViewportSize({ width: 390, height: 720 });
      const user = { uid: 'fixture', username: 'admin', email:'admin@example.test', nickname:'', avatarUrl:'', role: 'admin', status: 'active' };
      const row = { uid: 'history-fixture', ownerId: 10, kind: 'edit', title: 'Fixture map', mapUid: 'map-fixture', updatedAt: 1700000000 };
      const detailRequests = [];
      const searches = [];
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url());
        let data = {};
        if (url.pathname.endsWith('/auth/refresh')) data = { user, accessToken: 'test-fixture', expiresIn: 900 };
        if (url.pathname.endsWith('/auth/me')) data = user;
        if (url.pathname.endsWith('/admin/backups')) data = { configuration: { enabled: false, retainCount: 30, skipUnchanged: false, cron: '0 3 * * *', timezone: 'Asia/Shanghai', target: 's3', webdav: { url: '', username: '', passwordSet: false }, s3: { endpoint: '', region: 'us-east-1', bucket: '', prefix: 'wmind', pathStyle: true } }, nextRuns: [], history: [], busy: false, maxUploadBytes: 2 ** 31 };
        if (url.pathname.endsWith('/admin/backups/schedule')) data = { nextRuns: [] };
        if (url.pathname.endsWith('/admin/ai')) data = { enabled: false, baseUrl: '', model: '', apiKeySet: false, systemPrompt: '' };
        if (url.pathname.endsWith('/admin/ai/sessions')) {
          searches.push(url.searchParams.get('q'));
          data = [row];
        }
        if (url.pathname.endsWith('/admin/ai/sessions/history-fixture')) {
          detailRequests.push(url.pathname);
          data = { session: row, messages: [{ requestId: 'fixture-1', sequence: 1, prompt: 'Synthetic prompt',
            result: { reply: '<img src=x onerror=alert(1)>', operations: [] }, status: 'ready', createdAt: 1700000000 }] };
        }
        await route.fulfill({ json: { data } });
      });
      await page.goto(BASE + '/admin/settings');
      page.on("pageerror", e => console.error(e.message));
      await page.locator('#settings-tab-ai').click();
      await page.getByText(heading, { exact: true }).waitFor();
      await page.getByText('Fixture map', { exact: true }).waitFor();
      check(locale + ' list never implicitly loads messages', detailRequests.length === 0);
      await page.getByRole('textbox', { name: search, exact: true }).fill('fixture');
      await Promise.all([page.waitForResponse(res => new URL(res.url()).searchParams.get('q') === 'fixture'),
        page.getByRole('button', { name: go, exact: true }).click()]);
      check(locale + ' filtered requests', searches.includes('fixture'));
      await page.getByRole('button', { name: open, exact: true }).click();
      await page.getByText('Synthetic prompt', { exact: true }).waitFor();
      await page.getByText(result, { exact: true }).click();
      check(locale + ' explicit audited detail and inert result', detailRequests.length === 1 &&
        await page.getByText('<img src=x onerror=alert(1)>', { exact: false }).isVisible() &&
        await page.locator('img[src="x"]').count() === 0);
      await context.close();
    }
    if (!summary()) process.exitCode = 1;
  } finally { await browser.close(); }
});
