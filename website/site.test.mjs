// No external packages or network access. Test the same HTML and classic
// script that ship to Pages, including the no-JavaScript download fallback.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

const page = new URL('./public/index.html', import.meta.url)
const html = readFileSync(page, 'utf8')
const css = readFileSync(new URL('./style.css', page), 'utf8')
const script = readFileSync(new URL('./downloads.js', page), 'utf8')
const repo = 'https://github.com/woliubang256/wmind'
const links = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(match => match[1])
const packages = links.filter(href => href.includes('/releases/download/'))
const tag = links.find(href => href.includes('/releases/tag/desktop-v'))
const pinned = tag.split('desktop-v')[1]

test('所有锚点、资源和文档存在，项目子路径不会退到站点根目录', () => {
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1])
  assert.equal(ids.length, new Set(ids).size)
  const images = [...css.matchAll(/url\("([^"]+)"\)/g)].map(match => match[1])
  for (const href of [...links, ...images]) {
    if (href.startsWith('#')) assert.ok(ids.includes(href.slice(1)), href)
    else if (href.startsWith(repo + '/blob/main/')) {
      // Standalone website archives do not carry the parent repository's documentation.
      if (existsSync(new URL('../../.git', page))) {
        assert.ok(existsSync(new URL('../../' + href.split('/blob/main/')[1], page)), href)
      }
    } else if (href !== repo && !href.startsWith(repo + '/')) {
      assert.ok(href.startsWith('./') && existsSync(new URL(href, page)), href)
    }
  }
})

function urls(version) {
  return ['arm64', 'amd64'].flatMap(arch => [
    `Wmind-${version}-${arch}.dmg`,
    `wmind-setup-${version}-${arch}.exe`,
    `Wmind-${version}-windows-${arch}.zip`,
    `wmind_${version}_${arch}.deb`,
    `wmind-${version}-linux-${arch}.tar.gz`
  ]).map(file => `${repo}/releases/download/desktop-v${version}/${file}`)
}

function release(version) {
  return {
    tag_name: 'desktop-v' + version,
    draft: false,
    prerelease: false,
    assets: urls(version).map(url => ({ state: 'uploaded', size: 200, browser_download_url: url }))
  }
}

async function simulate(fetch, protocol = 'https:') {
  const label = { href: tag, textContent: '桌面版 v' + pinned }
  const anchors = packages.map(href => ({ href }))
  const document = {
    querySelector(selector) { assert.equal(selector, '#release'); return label },
    querySelectorAll(selector) { assert.equal(selector, '.platforms a'); return anchors }
  }
  await runInNewContext(script, { location: { protocol }, fetch, AbortSignal, document })
  return { label, urls: anchors.map(a => a.href).sort() }
}

const snapshot = version => ({
  label: { href: repo + '/releases/tag/desktop-v' + version, textContent: '桌面版 v' + version },
  urls: urls(version).sort()
})

test('直接打开文件不访问 API，十个真实安装包与版本号一致', async () => {
  let requests = 0
  assert.match(pinned, /^\d+\.\d+\.\d+$/)
  assert.ok(html.includes('桌面版 v' + pinned + '</a>'))
  assert.deepEqual(await simulate(() => requests++, 'file:'), snapshot(pinned))
  assert.equal(requests, 0)
})

const next = Number(pinned.split('.')[0]) + 1
const withList = list => simulate(() => ({ ok: true, json: () => list }))

test('按版本数字排序，只整组升级到已上传且完整的正式桌面版', async () => {
  const incomplete = release(next + '.11.0')
  incomplete.assets.pop()
  const result = await withList([
    { ...release(next + '.13.0'), draft: true },
    { ...release(next + '.12.0'), prerelease: true },
    { ...release(next + '.15.0'), tag_name: 'v' + next + '.15.0' },
    release(next + '.9.0'), incomplete, release(next + '.10.0')
  ])
  assert.deepEqual(result, snapshot(next + '.10.0'))
})

test('外部地址、空文件、未完成上传、旧版本与异常响应均保留静态链接', async () => {
  for (const patch of [{ browser_download_url: 'https://example.com/bad' }, { state: 'open' }, { size: 0 }]) {
    const bad = release(next + '.1.0')
    Object.assign(bad.assets[0], patch)
    assert.deepEqual(await withList([bad, release('0.0.1')]), snapshot(pinned))
  }
  assert.deepEqual(await withList(null), snapshot(pinned))
  assert.deepEqual(await simulate(() => ({ ok: false })), snapshot(pinned))
  assert.deepEqual(await simulate(() => Promise.reject(new Error('offline'))), snapshot(pinned))
})
