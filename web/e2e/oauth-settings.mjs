import { BASE, check, launchBrowser, newPage, run, summary } from './lib/harness.mjs';
run(async () => {
  const browser = await launchBrowser();
  try {
    const { page, errors } = await newPage(browser);
    await page.route('https://www.gravatar.com/**', route => route.fulfill({ status: 404 }));
    page.on('pageerror', e => console.log(e.message));
    page.setDefaultTimeout(5000);
    const me = { uid: 'admin', username: 'fixture', email: 'fixture@example.test', role: 'admin', status: 'active' };
    const writes = [];
    await page.route('**/api/v1/**', async route => {
      const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
      if (['PUT', 'POST'].includes(route.request().method()) && path !== '/auth/refresh') writes.push(path);
      let data = [];
      if (path === '/auth/refresh') data = { accessToken: 'fixture', expiresIn: 900, user: me };
      if (path === '/auth/me') data = me;
      if (path === '/site/config') data = { siteName: 'Wmind', aiEnabled: true };
      if (path === '/admin/settings') data = { 'site.name': 'Wmind', 'site.base_url': '' };
      if (path === '/admin/backups') data = { configuration: { enabled: false, retainCount: 30, skipUnchanged: false, cron: '0 3 * * *', timezone: 'Asia/Shanghai', target: 's3', webdav: { url: '', username: '' }, s3: { endpoint: '', region: 'us-east-1', bucket: '', prefix: '', pathStyle: true } }, busy: false, history: [], nextRuns: [], maxUploadBytes: 1000 };
      if (path === '/admin/backups/schedule') data = { nextRuns: [] };
      if (path.startsWith('/admin/oauth/')) data = { enabled: false, configuredSecret: true, clientId: 'original',
        callback: '/api/v1/auth/oauth/' + path.split('/').at(-1) + '/callback' };
      await route.fulfill({ json: { data } }).catch(() => {});
    });
    await page.goto(BASE + '/admin/settings');
    await page.locator('#settings-tab-oauth').click();
    const panel = page.locator('#settings-panel-oauth');
    const switches = panel.getByRole('switch');
    await switches.nth(1).waitFor();
    check('two provider switches and no credential form while disabled', await switches.count() === 2 && await panel.locator('input').count() === 0);
    for (const [index, provider] of ['google', 'linuxdo'].entries()) {
      await switches.nth(index).click();
      const callback = panel.locator('input[readonly]');
      check(provider + ' renders the full current origin and port', await callback.inputValue() === new URL(BASE).origin + '/api/v1/auth/oauth/' + provider + '/callback');
      check(provider + ' blocks sending credentials on an untrusted origin', await panel.locator('input[type="password"]').isDisabled());
      await switches.nth(index).click();
      check(provider + ' collapses without a server write', await panel.locator('input').count() === 0 && !writes.length);
    }
    check('page is free of uncaught errors', errors.length === 0);
    if (!summary()) process.exitCode = 1;
  } finally { await browser.close(); }
});
