/** 真实编辑器加载、保存、重开；仅模拟内存中的地图接口，不接入真实账户。 */
import assert from 'node:assert/strict';
import { BASE, check, launchBrowser, newPage, run } from './lib/harness.mjs';

run(async () => {
  const browser = await launchBrowser({ width: 1280, height: 840 });
  const { page, errors } = await newPage(browser);
  try {
    page.setDefaultTimeout(6000);
    const uid = 'diagram-fixture';
    let version = 1;
    let document = { format: 'wmind', formatVersion: '1.0', id: uid, title: '演示',
      sheets: [{ id: 'first', title: '画布', structure: 'mindmap', rootTopic: {
        id: 'root', title: '演示', children: { attached: [], detached: [] },
      } }] };
    await page.route('**/*', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== new URL(BASE).origin) return route.abort();
      if (!url.pathname.startsWith('/api/v1/')) return route.continue();
      const user = { uid: 'editor-test', username: 'fixture', email: '', nickname: '', avatarUrl: '', role: 'user', status: 'active', settings: {} };
      let data = url.pathname.endsWith('/auth/refresh') ? { accessToken: 'fixture', expiresIn: 900, user }
        : url.pathname.endsWith('/auth/me') ? user : { siteName: 'wmind', brand: 'wmind', exportEnabled: true };
      if (url.pathname.endsWith('/maps/' + uid)) {
        if (request.method() === 'PUT') {
          const body = request.postDataJSON();
          document = body.document;
          version++;
        }
        data = { uid, title: document.title, document, version, thumbnailUrl: '', updatedAt: new Date().toISOString() };
      }
      return route.fulfill({ json: { data } });
    });
    await page.goto(BASE + '/maps/' + uid);
    const canvas = page.getByRole('tree');
    const topic = title => page.locator('g.wmind-topic[aria-label="' + title + '"]');
    const button = name => page.getByRole('button', { name, exact: true });
    const tab = name => page.getByRole('tab', { name, exact: true });
    const edges = canvas.locator('[data-relationship-id]');
    const edit = page.locator('textarea[data-topic-inline-editor]');
    const label = page.getByRole('textbox', { name: '联系文字', exact: true });
    const drag = async (target, dx, dy) => {
      const box = await target.boundingBox();
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dx, y + dy, { steps: 10 });
      await page.mouse.up();
    };
    const saved = async predicate => {
      for (let i = 0; i < 50; i++) {
        if (predicate(document)) return;
        await page.waitForTimeout(150);
      }
      throw new Error('未收到预期保存内容');
    };
    await topic('演示').waitFor({ timeout: 30000 });
    await button('新建流程图画布').click();
    await topic('审核通过？').waitFor();
    assert.equal(await edges.count(), 5);
    assert.equal(await edges.locator('[data-relationship-end="end"]').count(), 5);
    assert.deepEqual(await edges.locator('text').allTextContents(), ['是', '否']);
    check('创建流程、判断分支标注、回路与方向箭头', true);
    if (process.env.DIAGRAM_OUTPUT) await page.screenshot({path: process.env.DIAGRAM_OUTPUT + '/flow.png'});
    const processBefore = await topic('提交申请').locator('text').boundingBox();
    const before = await topic('开始').locator('text').boundingBox();
    await drag(topic('开始'), 98, 8);
    const after = await topic('开始').locator('text').boundingBox();
    assert.ok(Math.abs(after.x - before.x - 98) < 3);
    assert.ok(Math.abs((await topic('提交申请').locator('text').boundingBox()).x - processBefore.x) < 3);
    await button('撤销').click();
    const path = edges.nth(3).locator('[data-relationship-path]');
    const old = await path.getAttribute('d');
    await drag(topic('补充材料'), 35, 62);
    assert.notEqual(await path.getAttribute('d'), old);
    check('起点与普通节点可分别拖动，连线跟随', true);
    await edges.nth(2).locator('text').dblclick();
    await label.fill('已批准');
    await label.press('Enter');
    await edges.nth(2).getByText('已批准').waitFor();
    await tab('样式').click();
    await topic('补充材料').click();
    await button('添加判断节点').click();
    await edit.fill('重试？');
    await edit.press('Enter');
    await topic('重试？').waitFor();
    assert.equal(await edges.count(), 6);
    await button('撤销').click();
    await button('撤销').click();
    assert.equal(await edges.count(), 5);
    await button('重做').click();
    await button('重做').click();
    await topic('重试？').waitFor();
    check('双击改分支标注、新增判断及有向连线、撤销重做', true);
    await topic('重试？').click();
    await topic('结束').click({ modifiers: ['Shift'] });
    await button('连接选中节点').click();
    assert.equal(await edges.count(), 7);
    const newEdge = edges.last();
    const midpoint = await newEdge.locator('[data-relationship-path]').evaluate(path => {
      const p = path.getPointAtLength(path.getTotalLength() / 2);
      const screen = new DOMPoint(p.x, p.y).matrixTransform(path.getScreenCTM());
      return { x: screen.x, y: screen.y };
    });
    await page.mouse.dblclick(midpoint.x, midpoint.y);
    await label.fill('终止');
    await label.press('Enter');
    await newEdge.locator('text').click();
    await page.getByRole('combobox', { name: '箭头方向', exact: true }).click();
    await page.getByRole('option', { name: '反向 ←', exact: true }).click();
    assert.equal(await newEdge.locator('[data-relationship-end="start"]').count(), 1);
    await newEdge.focus();
    await page.keyboard.press('Delete');
    assert.equal(await edges.count(), 6);
    await button('撤销').click();
    assert.equal(await edges.count(), 7);
    check('手动连线、补文字、反向、删除与撤销', true);
    await saved(doc => doc.sheets[1]?.relationships.at(-1)?.style?.lineStart === 'arrow');
    const first = document.sheets[0];
    assert.equal(first.rootTopic.title, '演示');
    assert.equal(first.relationships.length, 0);
    assert.equal(first.floatingTopics.length, 0);
    await page.reload();
    await topic('重试？').waitFor({ timeout: 15000 });
    assert.equal(await edges.count(), 7);
    assert.equal(await newEdge.locator('[data-relationship-end="start"]').count(), 1);
    assert.equal(await edges.nth(2).locator('text').textContent(), '已批准');
    await topic('重试？').click();
    await page.keyboard.press('Delete');
    assert.equal(await edges.count(), 5);
    check('保存重开保留编辑、方向与画布隔离，删除节点自动清理入边和出边', true);
    await topic('结束').click();
    await page.keyboard.press('Tab');
    await edit.fill('追踪');
    await edit.press('Enter');
    assert.equal(await edges.count(), 6);
    await topic('追踪').click();
    await page.keyboard.press('Enter');
    await edit.fill('归档');
    await edit.press('Enter');
    assert.equal(await edges.count(), 6);
    await tab('样式').click();
    await topic('归档').click();
    await page.getByRole('combobox', { name: '节点类型', exact: true }).click();
    await page.getByRole('option', { name: '输入 / 输出', exact: true }).click();
    await saved(doc => doc.sheets[1]?.floatingTopics.at(-1)?.style?.shape === 'parallelogram');
    check('Tab 添加后继、Enter 添加独立节点，修改图形类型并保存', true);
    await topic('归档').click();
    await page.keyboard.press('Control+c');
    await page.keyboard.press('Control+v');
    assert.equal(await topic('归档').count(), 2);
    await button('撤销').click();
    assert.equal(await topic('归档').count(), 1);
    check('复制粘贴独立节点后可撤销', true);
    await button('新建气泡图画布').click();
    await topic('咖啡').waitFor();
    assert.equal(await canvas.locator('g.wmind-topic > circle').count(), 7);
    assert.notEqual(await topic('咖啡').locator(':scope > circle').getAttribute('stroke'), 'none');
    assert.equal(await canvas.locator('[data-edge-id]').count(), 6);
    if (process.env.DIAGRAM_OUTPUT) await page.screenshot({path: process.env.DIAGRAM_OUTPUT + '/bubble.png'});
    await topic('微苦').click();
    await button('添加气泡').click();
    await edit.fill('黑巧');
    await edit.press('Enter');
    await topic('黑巧').waitFor();
    assert.equal(await canvas.locator('g.wmind-topic > circle').count(), 8);
    await saved(doc => doc.sheets[2]?.rootTopic.children.attached[1]?.children.attached[0]?.title === '黑巧');
    await page.reload();
    await topic('黑巧').waitFor({ timeout: 15000 });
    assert.equal(await canvas.locator('[data-edge-id]').count(), 7);
    await tab('流程图').click();
    await topic('归档').waitFor();
    assert.equal(await edges.count(), 6);
    check('气泡环形排布、追加子层、保存刷新及跨画布切换', true);
    await page.setViewportSize({ width: 375, height: 840 });
    const footer = page.locator('footer');
    const list = footer.getByRole('tablist');
    assert.ok(await list.evaluate(el => el.clientWidth >= 120));
    assert.ok(await footer.evaluate(el => el.scrollWidth <= el.clientWidth));
    await tab('画布').click();
    await topic('演示').waitFor();
    await tab('气泡图').click();
    await topic('黑巧').waitFor();
    await button('新建流程图画布').click();
    await topic('审核通过？').waitFor();
    assert.equal(await list.getByRole('tab').count(), 4);
    assert.ok(await list.getByRole('tab', { selected: true }).evaluate(el => {
      const r = el.getBoundingClientRect();
      return el === document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    }));
    check('375px 窗口可切换多种画布，新建画布后活动标签不被遮挡', true);
    assert.deepEqual(errors, []);
  } catch (error) {
    if (process.env.DIAGRAM_OUTPUT) await page.screenshot({path: process.env.DIAGRAM_OUTPUT + '/fail.png'});
    throw error;
  } finally { await browser.close(); }
});
