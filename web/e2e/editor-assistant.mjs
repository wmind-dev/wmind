import { BASE, check, launchBrowser, newPage, run, summary, waitForCanvas } from './lib/harness.mjs';

run(async () => {
  const browser = await launchBrowser();
  try {
    const { page, errors } = await newPage(browser);
    const uid = '01JX0000000000000000000001';
    const sid = '1234567890abcdef1234567890abcdef';
    const initial = {
      format: 'wmind', formatVersion: 1, id: 'assistant-doc', title: 'AI browser fixture',
      sheets: [{ id: 'assistant-sheet', title: 'Canvas', structure: 'mindmap',
        rootTopic: { id: 'assistant-root', title: 'AI browser fixture', children: { attached: [] } } }],
    };
    let document = initial;
    let version = 1;
    let sequence = 0;
    const requests = [], statuses = [];
    const rest = () => ({ uid, title: document.title, document, version, sizeBytes: 100, nodeCount: 1, deleted: false,
      thumbnailUrl: '', updatedAt: '2026-12-15T00:00:00Z', createdAt: '2026-12-15T00:00:00Z' });
    const session = () => ({ uid: sid, kind: 'edit', mapUid: uid, sheetId: initial.sheets[0].id, title: initial.title,
      version: sequence, updatedAt: 1797330000 });
    const me = { uid: 'm', username: 'fixture', email: 'fixture@example.test', role: 'user', status: 'active' };
    await page.addInitScript(() => localStorage.setItem('wmind:locale', 'en-US'));
    await page.route('**/api/v1/**', async route => {
      const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
      const method = route.request().method();
      let data = [];
      if (path === '/auth/refresh') data = { accessToken: 'fixture', expiresIn: 900, user: me };
      if (path === '/auth/me') data = me;
      if (path === '/site/config') data = { siteName: 'Wmind', aiEnabled: true, importEnabled: true, exportEnabled: true, shareEnabled: true };
      if (path === '/maps/' + uid) {
        if (method === 'PUT') { const input = route.request().postDataJSON(); document = input.document; version++; }
        data = rest();
      }
      if (path === '/ai/sessions') data = method === 'POST' ? session() : [session()];
      if (path === '/ai/sessions/' + sid) data = { session: session(), messages: [], canContinue: true };
      if (path === '/ai/sessions/' + sid + '/messages') {
        const input = route.request().postDataJSON(); requests.push(input);
        const topic = input.context.nodes.find(n => n.title === 'Release branch');
        data = { requestId: input.requestId, sequence: ++sequence, mapVersion: input.expectedMapVersion, prompt: input.prompt,
          reasoningSummary: sequence === 1 ? 'Public summary from provider.' : undefined,
          status: topic ? 'pending_confirmation' : 'ready',
          result: { reply: topic ? 'Remove the branch after confirmation.' : input.allowEdits ? 'Added one branch.' : 'Read-only answer.',
            operations: topic ? [{ op: 'delete', id: topic.id }] : input.allowEdits
              ? [{ op: 'add', parent: input.context.nodes[0].id, title: 'Release branch' }] : [] } };
      }
      if (path.startsWith('/ai/sessions/' + sid + '/messages/') && method === 'PATCH') {
        statuses.push(route.request().postDataJSON().status); data = {};
      }
      await route.fulfill({ json: { data } }).catch(() => {});
    });
    await page.goto(BASE + '/maps/' + uid);
    await waitForCanvas(page);
    await page.getByRole('button', { name: 'AI assistant', exact: true }).click();
    const form = page.getByRole('complementary', { name: 'AI assistant' });
    await form.waitFor();
    check('the assistant is docked alongside the visible canvas, not a modal', await page.getByRole('dialog').count() === 0 &&
      (await page.locator('#editor-canvas-surface').boundingBox()).width + (await form.boundingBox()).width <= 1441);
    const text = form.getByRole('textbox', { name: 'Message for the assistant' });
    const send = async prompt => {
      await text.fill(prompt);
      await form.getByRole('button', { name: 'Send', exact: true }).click();
    };
    await send('Summarize this map');
    await form.getByText('Read-only answer.', { exact: true }).waitFor();
    check('defaults to read-only and only sends the current topic text', requests[0].allowEdits === false &&
      Object.keys(requests[0].context).sort().join(',') === 'nodes,selectedIds,sheetId,truncated' &&
      Object.keys(requests[0].context.nodes[0]).sort().join(',') === 'id,parent,title');
    await form.getByText('Reasoning summary', { exact: true }).click();
    check('only a provider summary appears on demand', await form.getByText('Public summary from provider.').isVisible());
    await form.getByRole('button', { name: 'Edit message' }).click();
    check('editing restores the prompt without sending', await text.inputValue() === 'Summarize this map' && requests.length === 1);
    await send('A shorter answer please');
    await form.getByText('Read-only answer.', { exact: true }).nth(1).waitFor();
    await form.getByRole('button', { name: 'Ask again' }).first().click();
    await form.getByText('Read-only answer.', { exact: true }).nth(2).waitFor();
    check('editing and replay append fresh read-only turns, never overwrite earlier history',
      requests.length === 3 && requests[1].prompt === 'A shorter answer please' && requests[2].prompt === requests[0].prompt &&
      !requests[2].allowEdits && new Set(requests.map(r => r.requestId)).size === 3);
    await form.getByRole('button', { name: 'Edit the map (off: read-only chat)' }).click();
    await Promise.all([
      page.waitForResponse(response => response.request().method() === 'PUT' && response.url().endsWith('/maps/' + uid)),
      page.waitForResponse(response => response.request().method() === 'PATCH' && response.url().includes('/messages/')),
      send('Add Release branch'),
    ]);
    await form.getByText('Map edited. Undo in the editor if needed.', { exact: true }).waitFor();
    check('the explicit edit was applied and recorded', requests.at(-1).allowEdits &&
      statuses.includes('applied') && document.sheets[0].rootTopic.children.attached.some(topic => topic.title === 'Release branch'));
    await send('Delete Release branch');
    await form.getByText('Confirm branch deletion', { exact: false }).waitFor();
    if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: process.env.ASSISTANT_SCREENSHOT });
    check('an unconfirmed delete did not update the document', document.sheets[0].rootTopic.children.attached.length === 1);
    await form.getByRole('button', { name: 'Cancel', exact: true }).click();
    await form.getByRole('button', { name: 'Send', exact: true }).waitFor();
    check('no browser page errors and cancelled branch still remains', errors.length === 0 &&
      document.sheets[0].rootTopic.children.attached.length === 1);
    if (!summary()) process.exitCode = 1;
  } finally { await browser.close(); }
});
