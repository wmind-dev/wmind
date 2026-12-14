// Real admin page with local API fixtures. No production accounts are used.
import { BASE, check, launchBrowser, newContext, run, summary } from './lib/harness.mjs';

run(async () => {
  const browser = await launchBrowser();
  try {
    for (const [locale, heading, web, access, refresh, unit, minutes, save, error] of [
      ['en-US', 'Session lifetimes', 'Web', 'Access token', 'Refresh token', 'Access token unit', 'Minutes', 'Save settings', /shorter/],
      ['zh-CN', '会话有效期', '网页', '访问令牌', '刷新令牌', '访问令牌单位', '分钟', '保存设置', /短于/],
    ]) {
      const context = await newContext(browser);
      await context.addInitScript((value) => localStorage.setItem('wmind:locale', value), locale);
      const page = await context.newPage();
      page.on("pageerror", (error) => console.error(error));
      const user = { uid: 'fixture', username: 'admin', nickname: '', email: '', role: 'admin', status: 'active' };
      const saved = [];
      let supported = false;
      const base = { 'site.name': 'wmind', 'auth.registration_enabled': true, 'auth.default_role': 'user' };
      let policy = {
        'auth.web_access_seconds': 900, 'auth.web_refresh_seconds': 604800,
        'auth.desktop_access_seconds': 1800, 'auth.desktop_refresh_seconds': 2592000,
        'auth.mobile_access_seconds': 901, 'auth.mobile_refresh_seconds': 9000000,
      };
      await page.route('**/api/v1/**', async (route) => {
        const path = new URL(route.request().url()).pathname;
        let data = {};
        if (path.endsWith('/admin/backups')) data = { configuration: { enabled: false, retainCount: 30, skipUnchanged: false, cron: '0 3 * * *', timezone: 'Asia/Shanghai', target: 's3', webdav: { url: '', username: '', passwordSet: false }, s3: { endpoint: '', region: 'us-east-1', bucket: '', prefix: 'wmind', pathStyle: true } }, nextRuns: [], history: [], busy: false, maxUploadBytes: 2 ** 31 };
        if (path.endsWith('/admin/backups/schedule')) data = { nextRuns: [] };
        if (path.endsWith('/auth/refresh')) data = { user, accessToken: 'fixture', expiresIn: 900 };
        if (path.endsWith('/auth/me')) data = user;
        if (path.endsWith('/admin/settings')) {
          if (route.request().method() === 'PUT') {
            const patch = route.request().postDataJSON();
            saved.push(patch);
            policy = { ...policy, ...patch };
          }
          data = { ...base, ...(supported ? policy : {}) };
        }
        await route.fulfill({ json: { data } });
      });
      await page.goto(`${BASE}/admin/settings`);
      const saveButton = page.getByRole('button', { name: save, exact: true });
      await saveButton.waitFor();
      check(`${locale} legacy server hides panel`, await page.getByText(heading, { exact: true }).count() === 0);
      supported = true;
      await page.reload();
      const group = page.getByRole('group', { name: web, exact: true });
      const accessInput = group.getByRole('spinbutton', { name: access, exact: true });
      const refreshInput = group.getByRole('spinbutton', { name: refresh, exact: true });
      await accessInput.waitFor();
      check(`${locale} all three platforms preserve exact values`, (await page.getByRole('spinbutton', { name: access, exact: true }).all()).length === 3 &&
        await accessInput.inputValue() === '15' && await refreshInput.inputValue() === '7' &&
        await page.getByRole('spinbutton', { name: access, exact: true }).last().inputValue() === '901');
      const selector = group.getByRole('combobox', { name: unit, exact: true });
      await selector.click();
      await page.getByRole('option', { name: locale === 'en-US' ? 'Seconds' : '秒', exact: true }).click();
      check(`${locale} unit change is not a setting edit`, await accessInput.inputValue() === '900' && await saveButton.isDisabled());
      await selector.click();
      await page.getByRole('option', { name: minutes, exact: true }).click();
      await accessInput.fill('90');
      const refreshUnit = group.getByRole('combobox').last();
      await refreshUnit.click();
      await page.getByRole('option', { name: locale === 'en-US' ? 'Hours' : '小时', exact: true }).click();
      await refreshInput.fill('1');
      await saveButton.click();
      check(`${locale} invalid order blocks update`, await group.getByRole('alert').filter({ hasText: error }).isVisible() && saved.length === 0);
      await accessInput.fill('25');
      await page.mouse.move(10, 10);
      await Promise.all([page.waitForResponse((response) => response.url().endsWith('/admin/settings') && response.request().method() === 'PUT'), saveButton.click()]);
      check(`${locale} saves changed seconds only`, saved.length === 1 && saved[0]['auth.web_access_seconds'] === 1500 &&
        saved[0]['auth.web_refresh_seconds'] === 3600 && Object.keys(saved[0]).length === 2);
      await context.close();
    }
  } finally { await browser.close(); }
  summary();
});
