/** 只用本地演示图和模拟认证；不访问真实账号、导图或云服务。 */
import assert from 'node:assert/strict';
import { BASE, check, launchBrowser, newPage, run } from './lib/harness.mjs';

run(async () => {
  const browser = await launchBrowser({ width: 1100, height: 760 });
  try {
    const { page, errors } = await newPage(browser);
    page.setDefaultTimeout(6000);
    await page.route('**/api/v1/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      const user = { uid: 'editor-test', username: 'fixture', email: '', nickname: '', avatarUrl: '', role: 'user', status: 'active', settings: {} };
      const data = path.endsWith('/auth/refresh') ? { accessToken: 'fixture', expiresIn: 900, user }
        : path.endsWith('/auth/me') ? user : { siteName: 'wmind', brand: 'wmind', exportEnabled: true };
      return route.fulfill({ json: { data } });
    });
    await page.goto(BASE + '/maps/demo');
    const canvas = page.getByRole('tree');
    const topic = (title) => page.locator('g.wmind-topic[aria-label="' + title + '"]');
    const title = page.locator('textarea[data-topic-inline-editor]');
    const root = topic('产品规划');
    const press = (key) => page.keyboard.press(key);
    await root.waitFor({ timeout: 30000 });
    const shortcuts = page.getByRole('button', { name: '快捷键速查', exact: true });
    await shortcuts.click();
    const dialog = page.getByRole('dialog', { name: '快捷键速查' });
    await dialog.getByText('Ctrl + Enter', { exact: true }).waitFor();
    await dialog.getByText('Ctrl + 滚轮', { exact: true }).waitFor();
    await press('Escape');
    await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'tree');
    check('快捷键速查展示连续录入与正确的缩放手势，Esc 交还画布焦点', true);

    const panel = page.locator('#editor-canvas-panel');
    const textGroup = panel.getByRole('button', { name: '文本', exact: true });
    const fonts = panel.getByRole('combobox', { name: '字体', exact: true });
    await textGroup.focus();
    await press('Space');
    assert.equal(await textGroup.getAttribute('aria-expanded'), 'false');
    assert.equal(await fonts.isVisible(), false);
    await press('Enter');
    assert.equal(await fonts.isVisible(), true);
    await panel.getByRole('tab', { name: '样式' }).focus();
    await press('End');
    assert.equal(await panel.getByRole('tab', { name: '结构' }).getAttribute('aria-selected'), 'true');
    await press('Home');
    assert.equal(await panel.getByRole('tab', { name: '样式' }).getAttribute('aria-selected'), 'true');
    check('面板可用空格、回车独立折叠；Home / End 切换首尾分组', true);

    await page.getByRole('combobox', { name: '结构', exact: true }).click();
    await page.getByRole('option', { name: '逻辑图（向右）', exact: true }).click();
    await root.click();
    await press('Tab');
    await title.fill('任务一');
    await title.evaluate((el) => el.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Enter', ctrlKey: true, isComposing: true, bubbles: true, cancelable: true,
    })));
    assert.equal(await title.inputValue(), '任务一');
    await press('Control+Enter');
    await topic('任务一').waitFor();
    assert.equal(await title.inputValue(), '');
    assert.ok(await title.evaluate((el) => el === document.activeElement));
    await title.fill('任务二');
    await press('Meta+Enter');
    await title.fill('任务三');
    await press('Enter');
    assert.equal(await title.count(), 0);
    for (const text of ['任务一', '任务二', '任务三']) assert.equal(await topic(text).getAttribute('aria-level'), '2');
    check('Tab 立即编辑，输入法确认不新增；Ctrl/⌘ + Enter 连续同级，Enter 提交', true);

    const fit = page.getByRole('button', { name: '缩放到适应', exact: true });
    await fit.click();
    const box = (text) => topic(text).locator(':scope > rect').first().boundingBox();
    const start = await box('任务一');
    const target = await box('任务三');
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
    await page.mouse.down();
    for (const [ratio, hint] of [[0.12, '插到前面'], [0.5, '设为子主题'], [0.9, '插到后面']]) {
      await page.mouse.move(target.x + target.width / 2, target.y + target.height * ratio, { steps: 4 });
      await page.locator('.wmind-drag-layer text').filter({ hasText: hint }).waitFor();
    }
    await page.mouse.up();
    await page.locator('.wmind-drag-layer').waitFor({ state: 'detached' });
    assert.ok((await box('任务一')).y > (await box('任务三')).y);
    await press('Control+z');
    assert.ok((await box('任务一')).y < (await box('任务二')).y);
    check('拖动区分插前、插后与子级，实际排序可撤销', true);

    await topic('任务二').click();
    await press('Control+0');
    for (let i = 0; i < 7; i++) {
      await press('Tab');
      await title.fill('第' + i + '层长分支');
    }
    await press('Enter');
    const zoom = page.getByRole('combobox', { name: '快捷缩放' });
    const before = await zoom.textContent();
    const bounds = await canvas.boundingBox();
    assert.ok((await root.boundingBox()).x < bounds.x);
    for (let i = 0; i < 8; i++) await press('Control+ArrowLeft');
    await page.locator('g.wmind-topic[aria-label="产品规划"][aria-selected="true"]').waitFor();
    const after = await root.boundingBox();
    assert.ok(after.x >= bounds.x && after.x + after.width <= bounds.x + bounds.width);
    assert.equal(await zoom.textContent(), before);
    check('键盘跨七层返回时中心主题重新可见且缩放不变', true);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
