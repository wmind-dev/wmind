import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const base = process.env.BASE ?? 'http://127.0.0.1:5173';
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM, args: ['--no-sandbox'] });
try {
  for (const mode of ['cloud', 'web', 'local', 'win']) {
    const desktop = mode !== 'web';
    const cloud = mode === 'cloud' || mode === 'win';
    const win = mode === 'win';
    const locale = win ? 'en-US' : 'zh-CN';
    const context = await browser.newContext({ locale, hasTouch: true, viewport: { width: 1280, height: 800 } });
    await context.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== base) return route.abort();
      const path = url.pathname.replace(/^\/api\/v1/, '');
      if (!url.pathname.startsWith('/api/v1/') && !path.startsWith('/desktop/')) return route.continue();
      let data = [];
      const user = { uid: 'header-test', username: 'header', nickname: '测试', email: '', role: 'admin', status: 'active' };
      if (path === '/auth/me') data = user;
      if (path === '/auth/refresh') data = { accessToken: 'fixture', expiresIn: 900, user };
      if (path === '/site/config') data = { siteName: 'Wmind', version: '1.3.1' };
      if (path === '/desktop/status') data = { cloud: { connected: cloud, role: 'admin', email: 'example@example.test', nickname: 'Example account name' } };
      if (path.includes('/update')) data = { enabled: true, available: true, newVersion: '1.3.2', currentVersion: '1.3.1' };
      return route.fulfill({ json: { data, pagination: { page: 1, pageSize: 20, total: 0, totalPages: 1 } } });
    });
    if (desktop) {
      await context.addInitScript(({ win }) => {
        window.__WMIND__ = { mode: 'local', version: '1.3.1', authToken: 'fixture' };
        window.mygo = { platform: win ? 'windows' : 'darwin' };
        const setInsets = () => {
          document.documentElement.style.setProperty('--mygo-titlebar-inset-left', win ? '0px' : '78px');
          document.documentElement.style.setProperty('--mygo-titlebar-inset-right', win ? '138px' : '0px');
        };
        if (document.documentElement) setInsets();
        else document.addEventListener('DOMContentLoaded', setInsets, { once: true });
      }, { win });
    }
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    const status = desktop ? page.waitForResponse('**/desktop/status') : Promise.resolve();
    await page.goto(base + '/templates');
    await status;
    const header = page.locator('header').first();
    if (desktop) await header.locator('button[aria-haspopup="dialog"]').waitFor();
    const trigger = page.getByRole('button', { name: win ? 'User menu' : '用户菜单', exact: true });
    const menu = page.getByRole('menu', { name: win ? 'User menu' : '用户菜单', exact: true });
    for (const width of [1280, 768, 320]) {
      await page.setViewportSize({ width, height: 800 });
      await trigger.tap();
      await menu.waitFor();
      if (cloud) await menu.getByText('example@example.test', { exact: true }).waitFor();
      const { clientHeight, scrollHeight } = await menu.evaluate(node => ({ clientHeight: node.clientHeight, scrollHeight: node.scrollHeight }));
      assert.equal(scrollHeight, clientHeight, `${mode}, ${width}px: the complete menu should fit, got ${scrollHeight}px in ${clientHeight}px`);
      const b = await menu.boundingBox();
      assert.ok(b.x >= 0 && b.x + b.width <= width);
      const geometry = await header.evaluate(node => {
        const { left, right } = node.getBoundingClientRect();
        const controls = [...node.querySelectorAll('a, button')].filter(n => n.getClientRects().length && !n.hidden);
        const insetSizes = [...node.querySelectorAll('[aria-hidden="true"][style*="--mygo-titlebar-inset"]')].map(n => n.getBoundingClientRect().width);
        return {
          height: node.getBoundingClientRect().height,
          drag: getComputedStyle(node).getPropertyValue('--app-region'),
          insetSizes,
          controlsFit: controls.every(n => {const b = n.getBoundingClientRect(); return b.left >= left && b.right <= right;}),
        };
      });
      assert.ok(geometry.controlsFit, `${mode}, ${width}px: all existing header controls should fit`);
      assert.ok(geometry.height <= 51, 'compressed top toolbar');
      assert.equal(geometry.drag, desktop ? 'drag' : '');
      assert.deepEqual(geometry.insetSizes, desktop ? (win ? [0, 138] : [78, 0]) : []);
      await page.keyboard.press('Escape');
      assert.ok(await trigger.evaluate(node => node === document.activeElement));
    }
    await page.setViewportSize({ width: 320, height: 170 });
    await trigger.press('ArrowUp');
    await menu.waitFor();
    const b = await menu.boundingBox();
    assert.ok(b.y >= 0 && b.y + b.height <= 170);
    const last = menu.getByRole('menuitem').last();
    assert.ok(await last.evaluate(node => node === document.activeElement));
    assert.ok(await menu.evaluate(node => node.scrollHeight > node.clientHeight && node.scrollTop > 0));
    await page.keyboard.press('Home');
    assert.ok(await menu.evaluate(node => node.scrollTop === 0));
    await page.keyboard.press('End');
    assert.ok(await last.evaluate(node => node === document.activeElement));
    await page.keyboard.press('Tab');
    assert.equal(await menu.count(), 0);
    assert.ok(await header.evaluate(node => node.contains(document.activeElement) && document.activeElement.tagName === 'BUTTON'));
    await trigger.tap();
    await menu.waitFor();
    await page.setViewportSize({ width: 320, height: 800 });
    await menu.evaluate(node => new Promise((resolve, reject) => {
      const verify = () => node.clientHeight === node.scrollHeight;
      if (verify()) return resolve();
      const cleanup = () => { observer.disconnect(); clearTimeout(timer); };
      const observer = new ResizeObserver(() => { if (verify()) { cleanup(); resolve(); } });
      const timer = setTimeout(() => { cleanup(); reject(new Error('Menu did not expand with the viewport')); }, 1500);
      observer.observe(node);
    }));
    await page.keyboard.press('Escape');
    assert.deepEqual(errors, []);
    console.log(`[PASS] ${mode}: 320/768/1280 header and menu, short-height scroll, touch, keyboard and Escape`);
    await context.close();
  }
} finally {
  await browser.close();
}
