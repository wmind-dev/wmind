/** Offline fixture with real router, infinite query, portal menus and native dialogs. */
import { BASE, check, launchBrowser, newPage, run } from './lib/harness.mjs';

const at = '2026-11-10T10:00:00Z';
const items = Array.from({ length: 49 }, (_, i) => ({
  uid: 'map-' + i, title: 'Plan ' + (i + 1), updatedAt: at, createdAt: at,
  nodeCount: i + 1, sizeBytes: 2048, thumbnailUrl: '', version: 1,
}));
const requests = [];
async function fixture(page) {
  await page.addInitScript(() => { window.__WMIND__ = { mode: 'local', authToken: 'fixture' }; });
  await page.route('**/desktop/**', route => {
    const { pathname } = new URL(route.request().url());
    if (route.request().method() !== 'GET') requests.push(pathname);
    let data = [];
    if (pathname === '/desktop/status') data = { cloud: { connected: true }, conflictMaps: [] };
    if (pathname === '/desktop/maps/sources') data = [
      { mapUid: 'map-0', remoteUid: 'map-0', state: 'local-dirty', deleted: false },
      { mapUid: 'map-48', remoteUid: 'map-48', state: 'conflict', deleted: false },
      { mapUid: 'absent', remoteUid: 'absent', state: 'synced', deleted: true },
    ];
    return route.fulfill({ json: { data } });
  });
  await page.route('**/api/v1/**', route => {
    const { pathname, searchParams } = new URL(route.request().url());
    const path = pathname.replace('/api/v1', '');
    // A short server-side page forces source filtering to intersect three pages.
    const pageSize = Math.min(24, Number(searchParams.get('page_size')) || 24);
    const number = Number(searchParams.get('page')) || 1;
    const matches = items.filter(item => item.title.includes(searchParams.get('q') ?? ''));
    const start = (number - 1) * pageSize;
    let data = [];
    if (path === '/auth/me') data = { uid: 'demo', username: 'demo', role: 'user', email: '', status: 'active' };
    if (path === '/site/config') data = { siteName: 'Wmind', brand: 'Wmind', aiEnabled: true, importEnabled: true, exportEnabled: true, shareEnabled: true };
    if (path === '/maps') data = matches.slice(start, start + pageSize);
    if (path === '/maps/map-0') data = { ...items[0], document: { format: 'wmind', formatVersion: '1.0', id: 'map-0', title: 'Plan 1', sheets: [
      { id: 'first', title: 'Sheet', structure: 'mindmap', rootTopic: { id: 'root', title: 'Plan 1', children: { attached: [], detached: [] } } },
    ] } };
    if (route.request().method() !== 'GET') requests.push(path);
    return route.fulfill({ json: { data, pagination: { page: number, pageSize, total: matches.length, totalPages: Math.ceil(matches.length / pageSize) } } });
  });
  await page.goto(BASE);
  await page.locator('article').first().waitFor();
}
run(async () => {
  const browser = await launchBrowser({ width: 1280, height: 800, locale: 'en-US' });
  try {
    const { page, errors } = await newPage(browser);
    page.setDefaultTimeout(20000);
    await fixture(page);
    const heading = page.locator('main h1');
    const first = page.locator('main article').first();
    const menu = page.getByRole('menu');
    const button = name => page.getByRole('button', { name, exact: true }).first();
    const action = name => menu.getByRole('menuitem', { name, exact: true });
    check('首屏真实总数而不是已取条数', (await heading.innerText()).replace(/\s+/g, ' ') === 'Recent maps (49)');
    const controls = await page.locator('[data-recent-toolbar]').first().evaluate(node => [...node.querySelectorAll('h1,input,button')].map(el => {
      const r = el.getBoundingClientRect(); return r.y + r.height / 2;
    }));
    check('宽屏标题、搜索、排序、来源、操作和布局同一行', controls.length >= 9 && Math.max(...controls) - Math.min(...controls) < 3);
    check('短按钮文案', await button('Import').isVisible() && await button('New').isVisible());
    await first.locator('a').click({ button: 'right' });
    await menu.waitFor();
    check('卡片菜单复用同步和分享操作', await action('Sync now').isVisible() && await action('Share').isVisible() && requests.length === 0);
    await page.keyboard.press('End');
    check('键盘 End · 不直接执行删除', await action('Delete').evaluate(n => n === document.activeElement) && requests.length === 0);
    await page.keyboard.press('Escape');
    check('Esc 恢复焦点', await first.locator('a').evaluate(n => n === document.activeElement));
    await button('List view').click();
    await page.reload();
    await first.waitFor();
    check('刷新后仍为列表，保留状态和元信息', await button('List view').getAttribute('aria-pressed') === 'true'
      && (await first.innerText()).includes('Local changes') && (await first.innerText()).includes('2.0 KB'));
    await first.locator('a').focus();
    await page.keyboard.press('Shift+F10');
    await action('Rename').click();
    await page.getByRole('dialog').getByRole('textbox').waitFor();
    await page.keyboard.press('Escape');
    await first.getByRole('button', { name: /More/ }).click();
    await action('Delete').click();
    await page.getByRole('dialog').waitFor();
    await page.keyboard.press('Escape');
    check('键盘重命名和删除都需确认', requests.length === 0);
    await page.getByRole('combobox', { name: 'Source' }).click();
    await page.getByRole('option', { name: 'Cloud only' }).click();
    await page.getByRole('heading', { name: 'Recent maps (2)' }).waitFor();
    const last = page.locator('article').filter({ hasText: 'Plan 49' });
    await last.locator('a').click({ button: 'right' });
    check('跨页来源筛选与冲突操作', await action('Resolve conflict').isVisible() && !await action('Sync now').count());
    await page.keyboard.press('Escape');
    const search = page.getByRole('textbox', { name: 'Search maps' });
    await search.fill('Plan 49');
    await page.getByRole('heading', { name: 'Recent maps (1)' }).waitFor();
    check('按搜索条件重算，打开时保留高亮关键词', (await first.locator('a').getAttribute('href')).includes('?find=Plan%2049'));
    await search.fill('Plan 22');
    await page.getByRole('heading', { name: 'Recent maps (0)' }).waitFor();
    check('来源筛选为空不显示所有来源总数', !await page.locator('main article').count());
    await search.fill('');
    await page.getByRole('heading', { name: 'Recent maps (2)' }).waitFor();
    await first.locator('a').click({ button: 'right' });
    await action('Export').click();
    await page.getByRole('dialog').waitFor();
    const dialog = page.getByRole('dialog', { name: 'Export map' });
    await dialog.getByText('Markdown (outline)', { exact: true }).click();
    const waiting = page.waitForEvent('download');
    await dialog.getByRole('button', { name: /Download Markdown/ }).click();
    const file = await waiting;
    const output = [];
    for await (const chunk of await file.createReadStream()) output.push(chunk);
    check('复用导出对话框并下载真实文档', file.suggestedFilename().endsWith('.md') && Buffer.concat(output).toString().includes('Plan 1'));
    await page.keyboard.press('Escape');
    await page.locator('main h1').click({ button: 'right' });
    check('空白菜单不绑定其他导图', await action('Import').isVisible() && !await action('Delete').count());
    await page.keyboard.press('Escape');
    for (const width of [320, 768, 1280]) {
      await page.setViewportSize({ width, height: 520 });
      for (const mode of ['Grid view', 'List view']) {
        await button(mode).click();
        await first.locator('a').click({ button: 'right' });
        const b = await menu.boundingBox({ timeout: 3000 });
        if (process.env.SCREENSHOT_DIR) await page.screenshot({ path: process.env.SCREENSHOT_DIR + '/' + mode.split(' ')[0] + width + '.png' });
        check(mode + ' @ ' + width + ' 无溢出', b && b.x >= 0 && b.y >= 0 && b.x + b.width <= width && b.y + b.height <= 520
          && await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await page.keyboard.press('Escape');
      }
    }
    await page.getByRole('combobox', { name: 'Source' }).click();
    await page.getByRole('option', { name: 'Local only' }).click();
    await page.getByRole('heading', { name: 'Recent maps (47)' }).waitFor();
    await first.locator('a').click({ button: 'right' });
    check('未上传的本机图不显示云端分享', !await action('Share').count() && !await action('Sync now').count());
    await page.keyboard.press('Escape');

    const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 375, height: 667 }, locale: 'en-US' });
    const { page: touchPage } = await newPage(browser, { context, errors });
    await fixture(touchPage);
    const touchMenu = touchPage.getByRole('menu');
    const link = touchPage.locator('article a').first();
    const box = await link.boundingBox();
    const x = Math.round(box.x + box.width / 2);
    const y = Math.round(box.y + box.height / 2);
    const cdp = await context.newCDPSession(touchPage);
    const touch = (type, delta = 0) => cdp.send('Input.dispatchTouchEvent', {
      type, touchPoints: type === 'touchEnd' ? [] : [{ x, y: y + delta }],
    });
    await touch('touchStart');
    await touchPage.waitForTimeout(710);
    await touch('touchEnd');
    await touchPage.waitForTimeout(150);
    check('真触控事件长按弹出菜单且不打开链接', await touchMenu.isVisible() && new URL(touchPage.url()).pathname === '/');
    await touchPage.locator('main h1').tap();
    check('点菜单外部关闭', !await touchMenu.isVisible());
    await touch('touchStart');
    await touch('touchMove', -75);
    await touch('touchMove', -110);
    await touchPage.waitForTimeout(710);
    await touch('touchEnd');
    check('滚动不触发长按菜单和导图跳转', !await touchMenu.isVisible() && new URL(touchPage.url()).pathname === '/'
      && await touchPage.evaluate(() => window.scrollY > 0 || [...document.querySelectorAll('*')].some(element => element.scrollTop > 0)));
    await touchPage.getByRole('button', { name: 'List view', exact: true }).tap();
    await link.tap();
    await touchPage.waitForURL('**/maps/map-0', { timeout: 5000 });
    check('下次单击仍可打开列表导图', !await touchMenu.isVisible());
    check('无脚本异常', !errors.length, errors.join('\n'));
  } finally { await browser.close(); }
});
