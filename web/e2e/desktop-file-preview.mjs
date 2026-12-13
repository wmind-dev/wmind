/** 模拟离线桌面打开队列；解析、渲染、全屏和键鼠事件走真实前端。 */
import { strToU8, zipSync } from 'fflate';
import { BASE, check, launchBrowser, newPage, run } from './lib/harness.mjs';

function fixture(id, name, sheets) {
  const bytes = Buffer.from(zipSync({
    'content.json': strToU8(JSON.stringify(sheets)),
    'resources/logo.png': Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'),
  }));
  return { item: { id, name, path: '/test/' + name, ext: 'xmind', missing: false, size: bytes.length }, bytes };
}

run(async () => {
  const browser = await launchBrowser();
  try {
    const { page, errors } = await newPage(browser);
    page.setDefaultTimeout(8000);
    const first = fixture('a', '项目计划.xmind', [
      { title: '总览', rootTopic: { id: 'root', title: '计划', children: { attached: [
        { id: 'branch', title: '里程碑', children: { attached: [{ id: 'leaf', title: '发布' }] } },
        { id: 'img', title: '图标', image: { src: 'xap:resources/logo.png', width: 50, height: 50 } },
      ] } } },
      { title: '人员', rootTopic: { id: 'other', title: '开发团队' } },
    ]);
    const second = fixture('b', '另一个很长很长的文件名用于验证窄窗口标题省略.xmind', [
      { title: '第二份', rootTopic: { id: 'next', title: '后续安排' } },
    ]);
    const queue = [first, second];
    const done = [];
    const writes = [];
    await page.addInitScript(() => { window.__WMIND__ = { mode: 'local', authToken: 'fixture' }; });
    await page.route('**/desktop/**', async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.replace('/desktop', '');
      const reply = (data) => route.fulfill({ json: { data } });
      if (path === '/updates/check') return reply({});
      if (path === '/status') return reply({ cloud: { connected: false }, conflictMaps: [] });
      if (path === '/open-files') return reply(queue.map(({ item }) => item));
      if (path === '/maps/by-source') return reply({ exists: false });
      const current = queue[0];
      if (current && path === '/open-files/' + current.item.id + '/bytes') {
        return route.fulfill({ contentType: 'application/zip', body: current.bytes });
      }
      if (current && path === '/open-files/' + current.item.id + '/done') {
        done.push(current.item.id);
        if (request.postDataJSON().mapUid) writes.push(path);
        queue.shift();
        return reply({ done: true });
      }
      if (request.method() !== 'GET') writes.push(path);
      return reply([]);
    });
    await page.route('**/api/v1/**', async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.replace('/api/v1', '');
      if (request.method() !== 'GET') writes.push(path);
      let data = [];
      if (path === '/auth/me') data = { uid: 'test', username: 'fixture', nickname: '测试', email: '', avatarUrl: '', role: 'user', status: 'active' };
      if (path === '/site/config') data = { siteName: 'wmind', brand: 'wmind' };
      return route.fulfill({ json: { data, pagination: { page: 1, pageSize: 24, total: 0, totalPages: 1 } } });
    });

    await page.goto(BASE);
    const dialog = page.locator('dialog[open]');
    const surface = dialog.locator('svg[data-read-only="true"]');
    const button = (name) => dialog.getByRole('button', { name, exact: true });
    const select = (name) => dialog.getByRole('combobox', { name, exact: true });
    const pick = async (name, option) => {
      await select(name).click();
      await dialog.getByRole('option', { name: option, exact: true }).click();
    };
    const transform = () => surface.locator('g.viewport').getAttribute('transform');
    const zoom = async () => Number((await transform()).match(/scale\(([^)]+)/)[1]);
    const fillsWindow = () => dialog.evaluate((node) => node.offsetWidth === innerWidth && node.offsetHeight === innerHeight);
    await surface.locator('g.wmind-topic').first().waitFor();
    check('首次双击只读预览，未转换', await dialog.getByText(first.item.name).isVisible() && await button('转换成 Wmind 导图').isVisible() && !await fillsWindow());
    await surface.locator('[data-topic-image]').first().click();
    const lightbox = page.locator('[data-image-lightbox]');
    await lightbox.waitFor();
    check('图片浮层在原生对话框之上且可交互', await lightbox.evaluate((node) => node.contains(document.elementFromPoint(innerWidth / 2, innerHeight / 2))));
    await page.keyboard.press('Escape');
    await lightbox.waitFor({ state: 'detached' });
    await button('全屏').click();
    await button('退出全屏').waitFor();
    await page.waitForFunction(() => Boolean(document.fullscreenElement));
    check('进入原生全屏，隐藏转换操作', await fillsWindow() && !await button('转换成 Wmind 导图').count());
    check('全屏层包含画布，原生遮罩不会盖在 dialog 上方', await surface.evaluate((node) => document.fullscreenElement?.contains(node) && node.closest('dialog').contains(document.fullscreenElement)));
    const topic = await surface.getByText('里程碑').boundingBox();
    await page.mouse.dblclick(topic.x + topic.width / 2, topic.y + topic.height / 2);
    check('双击主题不会进入编辑态', !await dialog.locator('textarea, [contenteditable=true]').count());
    const fitted = await zoom();
    await surface.locator('[data-topic-image]').first().click();
    await lightbox.waitFor();
    check('全屏中图片仍在阅读区内', await lightbox.evaluate((node) => document.fullscreenElement.contains(node)));
    await lightbox.getByRole('button', { name: '关闭' }).click();
    await button('放大').click();
    check('放大', await zoom() > fitted);
    const before = await transform();
    const { x, y } = await surface.boundingBox();
    await page.mouse.move(x + 42, y + 42);
    await page.mouse.down();
    await page.mouse.move(x + 104, y + 62, { steps: 4 });
    await page.mouse.up();
    check('鼠标可直接拖动画布', before !== await transform());
    await button('缩放到适应').click();
    check('适屏恢复比例', await zoom() === fitted);
    await page.keyboard.press('-');
    check('键盘缩小', await zoom() < fitted);
    await page.keyboard.press('0');
    check('键盘适屏', await zoom() === fitted);
    await pick('快捷缩放', '150%');
    await button('定位中心主题').click();
    check('定位时不改变缩放', await zoom() === 1.5);
    await surface.locator('[data-collapse-toggle]').first().click();
    check('可临时折叠', await surface.locator('g.wmind-topic').count() < 4);
    await pick('画布列表', '人员');
    check('可切换另一画布', await surface.getByText('开发团队').isVisible());
    await pick('画布列表', '总览');
    check('返回保留本画布视角', await zoom() === 1.5);
    await page.keyboard.press('Escape');
    await button('全屏').waitFor();
    await page.waitForFunction(() => !document.fullscreenElement);
    check('Esc 只退出全屏，不关闭或转换，保留视角', !await fillsWindow() && await zoom() === 1.5 && !done.length);
    await button('全屏').click();
    await page.waitForFunction(() => Boolean(document.fullscreenElement));
    await page.evaluate(() => document.exitFullscreen());
    await button('全屏').waitFor();
    check('系统退出全屏后回到预览', !await fillsWindow() && !done.length);
    await page.keyboard.press('Escape');
    await dialog.getByText(second.item.name).waitFor();
    await surface.getByText('后续安排').waitFor();
    check('下一文件不串图、不沿用上一文件的倍率', done.join() === 'a' && !await select('画布列表').count() && await zoom() !== 1.5);

    await page.setViewportSize({ width: 360, height: 520 });
    await page.evaluate(() => {
      document.documentElement.classList.add('dark');
      Element.prototype.requestFullscreen = () => Promise.reject(new TypeError('unsupported'));
    });
    await button('全屏').click();
    await button('退出全屏').waitFor();
    check('不允许系统全屏时铺满深色窄窗口，无横向溢出', await fillsWindow() && await dialog.evaluate((node) => !document.fullscreenElement && node.scrollWidth <= node.clientWidth));
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((x, id) => ({ x, y: 120, id: id + 1 })) });
    const startView = await transform();
    await touch('touchStart', [50]);
    await touch('touchMove', [95]);
    await touch('touchEnd', []);
    check('单指可平移', await transform() !== startView);
    const oldZoom = await zoom();
    await touch('touchStart', [90, 180]);
    await touch('touchMove', [60, 220]);
    await touch('touchEnd', []);
    check('双指可缩放', await zoom() > oldZoom);
    await button('退出全屏').click();
    await button('全屏').click();
    await page.keyboard.press('Escape');
    await button('全屏').waitFor();
    const secondDone = page.waitForResponse('**/desktop/open-files/b/done');
    await button('关闭').click();
    await secondDone;
    await dialog.waitFor({ state: 'detached' });
    check('两个文件各确认一次，没有导入、上传或修改', done.join() === 'a,b' && !writes.length, writes.join());
    await page.evaluate(() => localStorage.setItem('wmind:locale', 'en-US'));
    queue.push(first);
    await page.reload();
    await surface.locator('g.wmind-topic').first().waitFor();
    await button('Full screen').click();
    await page.waitForFunction(() => Boolean(document.fullscreenElement));
    check('窄窗英文按钮可用', await button('Exit full screen').isVisible() && await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth));
    const lastDone = page.waitForResponse('**/desktop/open-files/a/done');
    await button('Close').click();
    await lastDone;
    await page.waitForFunction(() => !document.fullscreenElement);
    await dialog.waitFor({ state: 'detached' });
    check('在全屏中关闭会清理原生全屏，仍未转换', done.join() === 'a,b,a' && !writes.length);
    check('无前端异常', !errors.length, errors.join());
  } finally {
    await browser.close();
  }
});
