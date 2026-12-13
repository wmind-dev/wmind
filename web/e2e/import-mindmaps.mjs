/** 本地模拟服务端和原生队列；解析、拖放、画布渲染、只读转副本走真实前端。 */
import assert from 'node:assert/strict';
import { strToU8, zipSync } from 'fflate';
import { BASE, check, launchBrowser, newPage, run, waitForCanvas } from './lib/harness.mjs';

function file(name, contents) {
  return { name, mimeType: 'application/octet-stream', buffer: Buffer.from(contents) };
}

const files = [
  file('交付.mm', '<map version="freeplane 1.12.1"><node TEXT="交付"><node TEXT="复核"/></node></map>'),
  file('会议.mmap', zipSync({ 'Document.xml': strToU8('<Map><OneTopic><Topic><Text PlainText="会议"/><SubTopics><Topic><Text PlainText="纪要"/></Topic></SubTopics></Topic></OneTopic></Map>') })),
  file('日程.mup', JSON.stringify({ formatVersion: 3, id: 'root', ideas: { 1: { title: '日程', ideas: { 2: { title: '周会' } } } } })),
  file('任务.km', JSON.stringify({ root: { data: { text: '任务' }, children: [{ data: { text: '验收' } }] } })),
];
const broken = file('损坏.km', '{"root":{"data":{"text":"根"},"children":[null]}}');

async function mockApi(page, maps, slow = false) {
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace('/api/v1', '');
    let data = [];
    if (path === '/auth/me' || path === '/auth/refresh') {
      data = { uid: 'tester', username: 'fixture', nickname: '测试', avatarUrl: '', email: '', role: 'user', status: 'active' };
      if (path === '/auth/refresh') data = { accessToken: 'fixture', expiresIn: 900, user: data };
    }
    if (path === '/site/config') data = { siteName: 'wmind', importEnabled: true, exportEnabled: true, shareEnabled: true };
    if (path === '/maps' && request.method() === 'POST') {
      const uid = 'test-' + (maps.size + 1);
      const now = new Date().toISOString();
      data = { ...request.postDataJSON(), uid, version: 1, nodeCount: 2, sizeBytes: 256, deleted: false, createdAt: now, updatedAt: now, thumbnailUrl: '' };
      maps.set(uid, data);
      // 跨过下一次轮询，验证转换不会重开。
      if (slow) await new Promise((resolve) => setTimeout(resolve, 1200));
    }
    if (path.startsWith('/maps/test-')) data = maps.get(path.slice('/maps/'.length));
    return route.fulfill({ json: { data, pagination: { page: 1, pageSize: 24, total: 0, totalPages: 1 } } });
  });
}

run(async () => {
  const browser = await launchBrowser();
  try {
    const { page, errors } = await newPage(browser);
    page.setDefaultTimeout(10000);
    const maps = new Map();
    await mockApi(page, maps);
    await page.goto(BASE);
    const dialog = page.locator('dialog[open]');
    await page.getByRole('button', { name: '导入导图', exact: true }).click();
    const picker = dialog.locator('input[type=file]');
    const accept = (await picker.getAttribute('accept')).split(',');
    for (const ext of ['.mm', '.mmap', '.mup', '.km']) assert.ok(accept.includes(ext));
    const ready = () => dialog.getByRole('heading', { name: '导入完成' }).waitFor();
    await picker.setInputFiles(files);
    await ready();
    assert.equal(await dialog.locator('details').count(), files.length);
    await dialog.getByRole('button', { name: /创建导图/ }).click();
    await page.waitForURL('**/maps/test-4');
    await waitForCanvas(page);
    const roots = Array.from(maps.values(), ({ document }) => document.sheets[0].rootTopic);
    assert.deepEqual(roots.map((root) => root.children.attached[0].title), ['复核', '纪要', '周会', '验收']);
    check('Web 多选：四个格式均生成对应的可编辑导图', true);

    await page.goto(BASE);
    await page.locator('main > div.relative').waitFor();
    await page.evaluate((items) => {
      const dataTransfer = new DataTransfer();
      for (const item of items) dataTransfer.items.add(new File([Uint8Array.from(item.bytes)], item.name));
      document.querySelector('main > div.relative').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
    }, files.map((item) => ({ name: item.name, bytes: Array.from(item.buffer) })));
    await ready();
    assert.equal(await dialog.locator('details').count(), files.length);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(maps.size, 4);
    check('Web 页面拖放：四份文件全部解析，取消后不再建图', true);

    const desktop = (await newPage(browser, { errors })).page;
    desktop.setDefaultTimeout(10000);
    await desktop.addInitScript(() => { window.__WMIND__ = { mode: 'local', authToken: 'fixture' }; });
    const copies = new Map();
    await mockApi(desktop, copies, true);
    const queue = [broken, ...files].map(({ name, buffer }, index) => ({
      item: { id: String(index), name, path: '/test/' + name, ext: name.split('.').pop(), size: buffer.length, missing: false }, buffer,
    }));
    const reads = [];
    const done = [];
    await desktop.route('**/desktop/**', async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.slice('/desktop'.length);
      const reply = (data) => route.fulfill({ json: { data } });
      if (path === '/updates/check') return reply({});
      if (path === '/status') return reply({ cloud: { connected: false }, conflictMaps: [] });
      if (path === '/open-files') return reply(queue.map(({ item }) => item));
      if (path === '/maps/by-source') return reply({ exists: false });
      const first = queue[0];
      if (first && path === '/open-files/' + first.item.id + '/bytes') {
        reads.push(first.item.name);
        return route.fulfill({ contentType: 'application/octet-stream', body: first.buffer });
      }
      if (first && path === '/open-files/' + first.item.id + '/done') {
        done.push(request.postDataJSON().mapUid);
        queue.shift();
        return reply({ done: true });
      }
      return reply([]);
    });
    await desktop.goto(BASE);
    const preview = desktop.locator('dialog[open]');
    await preview.getByText(/解析 损坏.km 失败/).waitFor();
    await desktop.keyboard.press('Escape');
    for (const { name } of files) {
      await preview.getByText(name, { exact: true }).waitFor();
      await preview.locator('svg[data-read-only="true"] g.wmind-topic').first().waitFor();
      assert.equal(copies.size, 0);
      if (name !== files.at(-1).name) await desktop.keyboard.press('Escape');
    }
    check('桌面队列：损坏文件提示本地化错误；四类文件均只读打开，关闭不建图', true);
    await preview.getByRole('button', { name: '转换成 Wmind 导图' }).click();
    await desktop.waitForURL('**/maps/test-1');
    await waitForCanvas(desktop);
    assert.deepEqual(reads, [broken, ...files].map(({ name }) => name));
    assert.deepEqual(done, [undefined, undefined, undefined, undefined, 'test-1']);
    assert.equal(copies.size, 1);
    assert.equal(copies.get('test-1').document.sheets[0].rootTopic.title, '任务');
    assert.deepEqual(errors, []);
    check('明确转换才保存，保存期间跨轮询不重复打开和创建', true);
  } finally {
    await browser.close();
  }
});
