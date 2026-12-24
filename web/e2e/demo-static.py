"""End-to-end against the built static demo. No API mocks, backend or account."""
import base64
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
import re
import shutil
import sys
import threading
import time
import zipfile
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

dist = Path(sys.argv[1] if len(sys.argv) > 1 else 'dist-demo').resolve()
redirects = [line.split()[0] for line in (dist / '_redirects').read_text().splitlines()]
headers = dict(line.strip().split(': ', 1) for line in (dist / '_headers').read_text().splitlines() if line.startswith('  '))


class StaticPages(SimpleHTTPRequestHandler):
    def log_message(self, *_): pass
    def end_headers(self):
        for key, value in headers.items():
            self.send_header(key, value)
        super().end_headers()
    def do_GET(self):
        path = urlsplit(self.path).path
        if any(path == route or (route.endswith('/*') and path.startswith(route[:-1])) for route in redirects):
            self.path = '/index.html'
        super().do_GET()
    def copyfile(self, source, outputfile):
        try: super().copyfile(source, outputfile)
        except (BrokenPipeError, ConnectionResetError): pass


# Genuine small PNG; the browser must decode it, not a simulated uploader.
PNG = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==')
read_map = """uid => new Promise((resolve, reject) => {
  const open = indexedDB.open('wmind-static-demo-v1', 1);
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const db = open.result;
    const tx = db.transaction('maps');
    const req = tx.objectStore('maps').get(uid);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    tx.oncomplete = () => db.close();
  };
})"""
with ThreadingHTTPServer(('127.0.0.1', 0), partial(StaticPages, directory=dist)) as server:
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    origin = f'http://127.0.0.1:{server.server_port}'
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('PLAYWRIGHT_CHROMIUM') or shutil.which('chromium'))
        context = browser.new_context(locale='zh-CN', viewport={'width': 1320, 'height': 900}, accept_downloads=True)
        page = context.new_page()
        page.set_default_timeout(20000)
        errors, blocked, violations = [], [], []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('console', lambda message: violations.append(message.text) if ('Content Security Policy' in message.text and message.type == 'error') else None)
        def check_request(route):
            url = urlsplit(route.request.url)
            if route.request.url.startswith(origin + '/') and not re.match(r'^/(api|uploads|desktop|mcp)(/|$)', url.path):
                route.continue_()
            elif url.scheme in ('data', 'blob'):
                route.continue_()
            else:
                blocked.append(url.path)
                route.abort()
        context.route('**/*', check_request)
        def saved(uid, field, value=''):
            until = time.monotonic() + 30
            while time.monotonic() < until:
                item = page.evaluate(read_map, uid)
                matched = item and (item['thumbnailUrl'].startswith('data:image/png;base64,') if field == 'thumbnail'
                                    else value in str(item['document']))
                if matched:
                    return
                page.wait_for_timeout(100)
            raise AssertionError(f'No committed IndexedDB value for {field}: {value}')
        def topic(title):
            return page.locator(f'g.wmind-topic[aria-label="{title}"]')
        def new_blank():
            page.get_by_role('button', name='新建', exact=True).first.click()
            page.get_by_role('button', name='直接建空白导图', exact=True).click()
            page.wait_for_url('**/maps/demo-*')
            page.get_by_role('tree').wait_for()
            return page.url.rsplit('/',1)[-1]
        def insert(label, file):
            page.get_by_role('button',name='插入',exact=True).click()
            page.get_by_role('menuitem',name=label,exact=True).click()
            dialog = page.locator('dialog[open]')
            dialog.locator('input[type=file]').set_input_files(file)
            dialog.get_by_role('button',name='保存',exact=True).click()
            dialog.wait_for(state='hidden')

        page.goto(origin)
        page.get_by_text('演示模式 · 数据只存在本浏览器', exact=True).wait_for()
        page.get_by_role('heading',name='我的第一张思维导图',exact=True).wait_for()
        expect(page.locator('article[data-map-uid]')).to_have_count(1)
        page.reload()
        expect(page.locator('article[data-map-uid]')).to_have_count(1)
        assert page.get_by_role('link',name='我的分享',exact=True).count() == 0
        assert page.get_by_role('button',name='退出登录',exact=True).is_hidden()
        print('PASS first visit, deterministic seed, demo badge and hidden account/share controls', flush=True)

        uid = new_blank()
        root = page.locator('g.wmind-topic[aria-level="1"]').first
        root.dblclick()
        inline = page.locator('textarea[data-topic-inline-editor]')
        inline.fill('离线实测根节点')
        page.keyboard.press('Enter')
        topic('离线实测根节点').wait_for()
        context.set_offline(True)
        topic('离线实测根节点').click()
        page.keyboard.press('Tab')
        inline.fill('本地保存测试子节点')
        page.keyboard.press('Enter')
        saved(uid, 'node', '本地保存测试子节点')
        context.set_offline(False)
        page.reload()
        topic('离线实测根节点').wait_for()
        topic('本地保存测试子节点').wait_for()
        assert page.get_by_role('button', name='AI 助手', exact=True).count() == 0
        assert page.get_by_role('button', name='分享', exact=True).count() == 0
        print('PASS real new/edit, offline auto-save to IndexedDB and hard refresh', flush=True)

        topic('本地保存测试子节点').click()
        insert('本地图片', {'name':'local.png','mimeType':'image/png','buffer':PNG})
        saved(uid, 'node', 'data:image/png;base64,')
        topic('本地保存测试子节点').click()
        insert('附件', {'name':'hello.txt','mimeType':'text/plain','buffer':b'wmind local attachment'})
        saved(uid, 'attachment', 'hello.txt')
        saved(uid, 'thumbnail')
        page.reload()
        topic('本地保存测试子节点').wait_for()
        item = page.evaluate(read_map, uid)
        assert item['thumbnailUrl'].startswith('data:image/png;base64,')
        assert 'hello.txt' in str(item['document'])
        assert 'data:image/png;base64,' in str(item['document'])
        print('PASS image decoding, attachment bytes and generated thumbnail survive reload', flush=True)

        page.get_by_role('tab',name='配色',exact=True).click()
        page.get_by_role('textbox',name='主题名称',exact=True).fill('自定义演示配色')
        page.get_by_role('button',name='保存当前',exact=True).click()
        page.get_by_role('button',name='自定义演示配色',exact=True).wait_for()
        page.reload()
        topic('本地保存测试子节点').wait_for()
        page.get_by_role('tab',name='配色',exact=True).click()
        page.get_by_role('button',name='自定义演示配色',exact=True).wait_for()
        print('PASS custom theme is saved and listed after reload',flush=True)

        # The graphic and editable archive exporters must work under the real Pages CSP.
        page.get_by_role('button',name='导出',exact=True).click()
        dialog = page.locator('dialog[open]')
        dialog.get_by_role('radio',name='PNG（透明）').click()
        with page.expect_download(timeout=60000) as downloaded_png:
            dialog.get_by_role('button',name=re.compile('下载 PNG')).click()
        assert Path(downloaded_png.value.path()).read_bytes().startswith(b'\x89PNG\r\n\x1a\n')
        dialog.wait_for(state='hidden')
        page.get_by_role('button',name='导出',exact=True).click()
        dialog = page.locator('dialog[open]')
        dialog.get_by_role('radio',name='XMind（可再编辑）').click()
        with page.expect_download(timeout=60000) as downloaded_xmind:
            dialog.get_by_role('button',name=re.compile('下载 XMind')).click()
        with zipfile.ZipFile(downloaded_xmind.value.path()) as archive:
            assert 'content.json' in archive.namelist()
            assert any('resources/' in f for f in archive.namelist())
        dialog.wait_for(state='hidden')
        print('PASS PNG and XMind with embedded images download correctly',flush=True)

        # Save template through the real editor operation and visit its own persisted library.
        page.get_by_role('button',name='另存为模板',exact=True).click()
        dialog = page.locator('dialog[open]')
        dialog.get_by_label('模板名称').fill('本地模板回归')
        dialog.get_by_role('button',name='保存',exact=True).click()
        dialog.wait_for(state='hidden')
        page.goto(origin+'/templates')
        page.get_by_role('tab', name='我的模板').click()
        page.get_by_text('本地模板回归',exact=True).first.wait_for()
        print('PASS save as template, then direct reload of template library', flush=True)

        # Markdown import includes a remote image; it must not be requested.
        page.goto(origin)
        page.get_by_role('button',name='导入',exact=True).click()
        dialog = page.locator('dialog[open]')
        md = '# 静态导入\n\n## 导入后节点\n\n![远程图片](https://example.invalid/remote.png)\n'
        dialog.locator('input[type=file]').set_input_files({'name':'static.md','mimeType':'text/markdown','buffer':md.encode()})
        dialog.get_by_role('heading',name='导入完成').wait_for()
        dialog.get_by_role('button',name=re.compile('创建导图')).click()
        page.wait_for_url('**/maps/demo-*')
        topic('导入后节点').wait_for()
        page.get_by_role('button',name='导出',exact=True).click()
        dialog = page.locator('dialog[open]')
        dialog.get_by_role('radio', name='Markdown（大纲）').click()
        with page.expect_download(timeout=60000) as download:
            dialog.get_by_role('button',name=re.compile('下载 Markdown')).click()
        text = Path(download.value.path()).read_text()
        assert '导入后节点' in text
        print('PASS actual Markdown import and downloaded export, with remote image not fetched', flush=True)

        # Trash is app-local: remove/restore through the actual UI on independent pages.
        page.goto(origin)
        card = page.locator(f'article[data-map-uid="{uid}"]')
        card.hover()
        card.get_by_role('button',name='删除',exact=True).click()
        page.locator('dialog[open]').get_by_role('button',name='移到回收站',exact=True).click()
        expect(card).to_have_count(0)
        page.goto(origin+'/trash')
        card.wait_for()
        expect(card).to_contain_text('保留至手动彻底删除')
        card.hover()
        card.get_by_role('button',name='恢复',exact=True).click()
        expect(card).to_have_count(0)
        page.goto(origin)
        card.wait_for()
        print('PASS local trash and restore through UI, with no server retention claim',flush=True)

        for path in ['/account','/admin/settings','/admin/mcp','/shares','/s/secret','/login','/maps/demo']:
            page.goto(origin+path)
            page.wait_for_url(origin+'/')
        assert page.request.get(origin+'/assets/missing-example.js').status == 404
        assert not errors, errors
        assert not violations, violations
        assert not blocked, blocked
        print('PASS server-only deep links disabled, true asset 404, no API/external network requests or CSP/page errors', flush=True)
        context.close()
        browser.close()
    server.shutdown()
