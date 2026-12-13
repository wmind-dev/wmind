/**
 * M5 验收：模板选择与模板管理（路线图判据 1）。
 *
 * 「从所有内置模板各创建一次导图，结构符合模板定义」——这条必须走真实界面：
 * 卡片预览是不是真的画出来了、点了之后落到的编辑器里结构下拉框是不是那个值，
 * 都只有渲染出来才知道。
 *
 * 数据准备走 REST，断言走 DOM。
 */

import {
  ADMIN,
  BASE,
  api,
  check,
  ensureUser,
  launchBrowser,
  login,
  makeUser,
  newPage,
  run,
  stamp,
  summary,
  uiLogin,
} from './lib/harness.mjs';

const USER = makeUser('tpl');

/** 期望：模板名 → 它应该落到编辑器里的结构值。 */
const EXPECTED = [
  ['思维导图', 'mindmap'],
  ['流程图', 'mindmap'],
  ['气泡图', 'mindmap'],
  ['逻辑图', 'logic-right'],
  ['括号图', 'brace'],
  ['组织架构图', 'org-chart'],
  ['树状图', 'tree-right'],
  ['时间轴', 'timeline'],
  ['鱼骨图', 'fishbone'],
  ['树型表格', 'tree-table'],
  ['左向逻辑图', 'logic-left'],
  ['外包项目管理', 'mindmap'],
  ['需求评审与报价', 'logic-right'],
  ['会议纪要', 'tree-right'],
  ['学习笔记', 'brace'],
  ['备考计划', 'timeline'],
  ['项目复盘', 'mindmap'],
  ['根因分析', 'fishbone'],
  ['知识梳理', 'tree-right'],
  ['读书笔记', 'logic-left'],
  ['旅行计划', 'mindmap'],
  ['月度预算', 'tree-table'],
];

/** 打开模板选择对话框。 */
async function openPicker(page) {
  await page.goto(`${BASE}/`);
  await page.getByRole('button', { name: '新建', exact: true }).first().waitFor({ timeout: 30000 });
  await page.getByRole('button', { name: '新建', exact: true }).first().click();
  const dialog = page.locator('dialog[open]').filter({ hasText: '选择模板' });
  await dialog.waitFor({ timeout: 30000 });
  return dialog;
}

async function main() {
  const token = await ensureUser(USER);
  const adminToken = await login(ADMIN.email, ADMIN.password);

  const browser = await launchBrowser();
  const { page, errors } = await newPage(browser);

  try {
    await uiLogin(page, USER);

    const cards = (parent) => parent.getByRole('button', { name: /^用「.*」创建$/ });
    const text = (parent) => parent.locator('g.wmind-topic').evaluateAll((nodes) => nodes.map((node) => node.textContent).sort());
    const posts = [];
    page.on('request', (req) => {
      if (req.method() === 'POST' && new URL(req.url()).pathname === '/api/v1/maps') posts.push(req.postDataJSON());
    });

    let dialog = await openPicker(page);
    const titles = await cards(dialog).evaluateAll((list) => list.map((button) => button.getAttribute('aria-label')));
    check('IE-TPL-01 新建列出所有内置模板', titles.length === EXPECTED.length &&
      EXPECTED.every(([name]) => titles.includes(`用「${name}」创建`)));

    await dialog.getByRole('button', { name: '预览「思维导图」' }).click();
    const preview = page.getByRole('dialog', { name: '思维导图', exact: true });
    await preview.locator('svg text').first().waitFor();
    await preview.getByRole('button', { name: '原始大小' }).click();
    check('IE-TPL-02 预览可按原始大小查看', (await preview.locator('svg g.viewport').getAttribute('transform')).endsWith('scale(1)'));
    await page.keyboard.press('Escape');
    await preview.waitFor({ state: 'hidden' });
    await dialog.getByRole('tab', { name: '我的模板' }).click();
    await dialog.getByText('还没有自己的模板').waitFor();
    check('IE-TPL-03 Esc 只关预览，不创建导图，可继续切换我的模板', posts.length === 0);

    for (const [name, size] of [['工作', 3], ['教育', 2], ['分析', 2], ['知识', 2], ['生活', 2], ['基础', 11]]) {
      await dialog.getByRole('tab', { name }).click();
      check(`IE-TPL-04 「${name}」筛选`, await cards(dialog).count() === size);
    }
    const search = dialog.getByRole('textbox', { name: '搜索模板' });
    await search.fill('鱼骨');
    check('IE-TPL-05 搜索能过滤到单个模板', await cards(dialog).count() === 1 &&
      (await cards(dialog).first().getAttribute('aria-label')) === '用「鱼骨图」创建');
    await search.fill('不存在的名字');
    check('IE-TPL-06 搜索无结果时显示空态', await dialog.getByText('没有匹配的模板').isVisible());

    const created = [];
    for (const [name, structure] of EXPECTED) {
      dialog = await openPicker(page);
      const card = dialog.getByRole('button', { name: `用「${name}」创建`, exact: true });
      await card.scrollIntoViewIfNeeded();
      await card.locator('svg text').first().waitFor();
      const expected = await text(card);
      const arrows = '[data-relationship-end="end"]';
      const previewArrows = await card.locator(arrows).count();
      const rootId = await card.locator('g.wmind-topic').first().getAttribute('data-topic-id');
      if (created.length === 0) {
        await card.evaluate((el) => { el.click(); el.click(); });
      } else {
        await card.click();
      }
      await page.waitForURL((url) => url.pathname.startsWith('/maps/'), { timeout: 30000 });
      await page.locator('main g.wmind-topic[aria-level]').first().waitFor();
      const uid = page.url().split('/maps/')[1].split(/[?#]/)[0];
      const sheet = (await api(`/maps/${uid}`, { token })).data.document.sheets[0];
      const actual = sheet.structure;
      if (name === '流程图') {
        check('流程图预览和画布都有五条有向连线，保存后仍是流程图', previewArrows === 5
          && await page.locator('main').locator(arrows).count() === 5 && sheet.relationships.length === 5
          && sheet.extensions.some((ext) => ext.type === 'wmind.flowchart' && ext.version === 1));
      }
      if (name === '气泡图') {
        check('气泡图带有六个分支，保存后仍是气泡图', sheet.rootTopic.children.attached.length === 6
          && sheet.extensions.some((ext) => ext.type === 'wmind.bubble' && ext.version === 1));
      }
      const content = await text(page.locator('main'));
      created.push({ name, structure, actual, uid });
      check(`IE-TPL-07 「${name}」预览与编辑器一致，只创建一次，结构为 ${structure}`,
        actual === structure && expected.length > 1 && JSON.stringify(expected) === JSON.stringify(content)
        && posts.length === created.length && !JSON.stringify(posts.at(-1)).includes(rootId));
    }

    // 请求失败时不能让原生对话框挡住错误或排队等联网后偷偷新建。
    await page.goto(`${BASE}/templates`);
    await page.getByRole('button', { name: '预览「会议纪要」' }).click();
    const meeting = page.getByRole('dialog', { name: '会议纪要', exact: true });
    await page.route('**/api/v1/maps', (route) => route.fulfill({
      status: 503, json: { error: { code: 'INTERNAL', message: 'Fixture unavailable' } },
    }), { times: 1 });
    const confirmCreate = meeting.getByRole('button', { name: '创建', exact: true });
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await confirmCreate.click();
    await meeting.getByRole('alert').waitFor({ timeout: 5000 });
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    check('失败提示在预览中可见，恢复网络不自动重试', await confirmCreate.isEnabled() && posts.length === created.length + 1);
    await confirmCreate.click();
    await page.locator('main g.wmind-topic[aria-level]').first().waitFor();
    check('预览内手动重试只发送一次，并重新分配 ID', posts.length === created.length + 2 &&
      posts.at(-1).document.id !== posts.at(-2).document.id);

    // ── 4. 另存为模板 ────────────────────────────────────────────────────
    const source = created[0];
    await page.goto(`${BASE}/maps/${source.uid}`);
    const saveButton = page.getByRole('button', { name: '另存为模板' });
    await saveButton.waitFor({ timeout: 30000 });
    check('IE-TPL-08 编辑器顶部有「另存为模板」', await saveButton.isVisible());

    await saveButton.click();
    const saveDialog = page.locator('dialog[open]').filter({ hasText: '另存为模板' });
    await saveDialog.waitFor({ timeout: 30000 });
    const nameField = saveDialog.getByLabel('模板名称');
    await nameField.fill(`我的起点 ${stamp}`);
    await saveDialog.getByRole('button', { name: '保存' }).click();
    await page.getByText('已存为模板').waitFor({ timeout: 30000 });
    check('IE-TPL-09 另存为模板成功并有提示', true);

    // ── 5. 模板页 ────────────────────────────────────────────────────────
    await page.goto(`${BASE}/templates`);
    await page.getByRole('heading', { name: '模板', exact: true }).waitFor({ timeout: 30000 });
    const builtin = page.getByRole('button', { name: /^预览「/ });
    check('IE-TPL-10 模板页显示所有可预览的内置模板', await builtin.count() === EXPECTED.length);
    await page.getByRole('tab', { name: '工作' }).click();
    await page.getByRole('textbox', { name: '搜索模板' }).fill('报价  接口');
    check('模板页按名称与正文组合搜索', await cards(page).count() === 1 &&
      (await cards(page).first().getAttribute('aria-label')) === '用「需求评审与报价」创建');
    await page.getByRole('textbox', { name: '搜索模板' }).fill('');
    await page.getByRole('tab', { name: '我的模板' }).click();

    const mineCard = page.locator('div.rounded-2xl').filter({ hasText: `我的起点 ${stamp}` }).first();
    await mineCard.waitFor({ timeout: 30000 });
    check('IE-TPL-11 模板页下半出现刚存的模板', true);

    // 改名
    await mineCard.getByRole('button', { name: '重命名' }).click();
    const renameDialog = page.locator('dialog[open]').filter({ hasText: '重命名模板' });
    await renameDialog.waitFor({ timeout: 30000 });
    await renameDialog.getByLabel('模板名称').fill(`改名后的模板 ${stamp}`);
    await renameDialog.getByRole('button', { name: '保存' }).click();
    await page.getByText('已重命名').waitFor({ timeout: 30000 });
    const renamed = page.locator('div.rounded-2xl').filter({ hasText: `改名后的模板 ${stamp}` }).first();
    check('IE-TPL-12 我的模板可重命名', await renamed.isVisible());

    // 用我的模板建图，结构应与源导图一致
    await renamed.locator('button').first().click();
    await page.waitForURL((url) => url.pathname.startsWith('/maps/'), { timeout: 30000 });
    const mineMap = new URL(page.url()).pathname;
    const mineStructure = (await api(mineMap, { token })).data.document.sheets[0].structure;
    check(
      'IE-TPL-13 用「我的模板」建图，结构沿用源导图',
      mineStructure === source.structure,
      `期望 ${source.structure}，实际 ${mineStructure}`,
    );

    // 删除
    await page.goto(`${BASE}/templates`);
    const toDelete = page.locator('div.rounded-2xl').filter({ hasText: `改名后的模板 ${stamp}` }).first();
    await toDelete.waitFor({ timeout: 30000 });
    await toDelete.getByRole('button', { name: '删除' }).click();
    const confirm = page.locator('dialog[open]').filter({ hasText: '删除这个模板？' });
    await confirm.getByRole('button', { name: '删除' }).click();
    await page.getByText('已删除').waitFor({ timeout: 30000 });
    await page.waitForTimeout(500);
    const gone = await page.locator('div.rounded-2xl').filter({ hasText: `改名后的模板 ${stamp}` }).count();
    check('IE-TPL-14 我的模板可删除', gone === 0);

    // ── 6. 站点开关 ──────────────────────────────────────────────────────
    await api('/admin/settings', {
      method: 'PUT',
      token: adminToken,
      body: { 'feature.user_template_enabled': false },
    });
    const siteOff = await api('/site/config');
    check('IE-TPL-15 关闭后站点配置 userTemplateEnabled=false', siteOff.data.userTemplateEnabled === false);

    await page.goto(`${BASE}/templates`);
    await page.getByText('站点已关闭用户模板').first().waitFor({ timeout: 30000 });
    check('IE-TPL-16 关闭后模板页给出「已关闭」提示而不是报错', true);

    await page.goto(`${BASE}/maps/${source.uid}`);
    await page.locator('main g.wmind-topic[aria-level]').first().waitFor({ timeout: 30000 });
    const saveHidden = await page.getByRole('button', { name: '另存为模板' }).count();
    check('IE-TPL-17 关闭后编辑器不再显示「另存为模板」', saveHidden === 0);

    const blocked = await api('/templates', {
      method: 'POST',
      token,
      body: { name: '关闭后', mapUid: source.uid },
      raw: true,
    });
    check(
      'IE-TPL-18 关闭后另存接口返回 403 TEMPLATE_DISABLED',
      blocked.status === 403 && blocked.payload?.error?.code === 'TEMPLATE_DISABLED',
      `${blocked.status} ${blocked.payload?.error?.code}`,
    );

    // 内置模板不受影响：关闭后仍能新建
    dialog = await openPicker(page);
    const stillThere = await cards(dialog).count();
    check('IE-TPL-19 关闭用户模板后内置模板仍然可用', stillThere === EXPECTED.length, `count=${stillThere}`);

    await api('/admin/settings', {
      method: 'PUT',
      token: adminToken,
      body: { 'feature.user_template_enabled': true },
    });

    check('IE-TPL-20 全程没有页面级 JS 异常', errors.length === 0, errors.slice(0, 2).join(' | '));
  } finally {
    await browser.close();
  }

  return summary();
}

run(main);
