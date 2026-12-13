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
const packages = links.filter(href => href.includes('/releases/download/desktop-v'))
const guide = readFileSync(new URL('./guide.html', page), 'utf8')
const deploy = readFileSync(new URL('./deploy.html', page), 'utf8')
const apkLink = links.find(href => href.endsWith('.apk'))
const androidTag = links.find(href => href.includes('/releases/tag/mobile-v'))
const androidPinned = androidTag?.split('mobile-v')[1]
const tag = links.find(href => href.includes('/releases/tag/desktop-v'))
const pinned = tag.split('desktop-v')[1]

test('各平台独立固定到已核对的发布记录，部署说明和下载页使用同版服务端', () => {
  const readme = readFileSync(new URL('../README.md', page), 'utf8')
  const service = links.find(href => href.startsWith(repo + '/releases/tag/v'))
  const version = service.split('/').at(-1)
  for (const url of [service, tag, androidTag]) {
    assert.ok(readme.includes('[' + url.split('/').at(-1) + '](' + url + ')'), url)
  }
  assert.ok(html.includes('href="' + service + '">服务端 ' + version + '</a>'))
  assert.ok(deploy.includes('href="' + service + '">服务端 ' + version + '</a>'))
  assert.ok(deploy.includes('保留部署包指定的 <code>' + version + '</code>'))
  assert.ok(deploy.includes('<code>version</code> 应是 <code>' + version + '</code>'))
  for (const format of ['FreeMind', 'MindManager', 'MindMup', '百度脑图']) {
    assert.ok(guide.includes(format) && html.includes(format), format)
  }
})

test('所有锚点、资源和文档存在，项目子路径不会退到站点根目录', () => {
  const images = [...css.matchAll(/url\("([^"]+)"\)/g)].map(match => match[1])
  for (const [path, source] of [['index.html', html], ['guide.html', guide], ['deploy.html', deploy]]) {
    const ids = [...source.matchAll(/\bid="([^"]+)"/g)].map(match => match[1])
    assert.equal(ids.length, new Set(ids).size)
    const hrefs = [...source.matchAll(/(?:src|href)="([^"]+)"/g)].map(match => match[1])
    for (const href of [...hrefs, ...images]) {
      if (href.startsWith(repo + '/blob/main/')) {
        if (existsSync(new URL('../../.git', page))) {
          assert.ok(existsSync(new URL('../../' + href.split('/blob/main/')[1], page)), href)
        }
      } else if (href !== repo && !href.startsWith(repo + '/')) {
        assert.match(href, /^(?:\.\/|#)/)
        const file = new URL(href, new URL(path, page))
        assert.ok(file.href.startsWith(new URL('.', page).href) && existsSync(file), href)
        if (file.hash) assert.ok(readFileSync(file, 'utf8').includes('id="' + file.hash.slice(1) + '"'), href)
      }
    }
  }
})

test('首屏三入口、两份离线文档与已发布服务端配套，iOS 无安装链接', () => {
  const hero = html.split('class="actions"')[1].split('</div>')[0]
  for (const target of ['./deploy.html', '#download', '#mobile']) assert.ok(hero.includes('href="' + target + '"'))
  assert.ok(html.includes('iOS 暂未提供安装包'))
  assert.doesNotMatch(html + guide + deploy, /\.ipa\b/)
  assert.doesNotMatch(guide + deploy, /<script\b/)
  assert.doesNotMatch(html + guide, /没有账号登录、云同步|Android 只导出|暂不支持云同步|暂不支持多选/)
  assert.match(guide, /同步导图/)
  assert.match(guide, /6 小时/)
  const service = links.find(href => href.startsWith(repo + '/releases/tag/v'))
  const version = service.split('/').at(-1)
  assert.match(version, /^v\d+\.\d+\.\d+$/)
  assert.ok(deploy.includes(service))
  for (const file of ['SHA256SUMS', ...['amd64', 'arm64'].map(a => 'wmind-' + version + '-linux-' + a + '.tar.gz')]) {
    assert.ok(deploy.includes(repo + '/releases/download/' + version + '/' + file))
  }
  assert.ok(deploy.includes('pkg="wmind-' + version + '-linux-$arch"'))
  for (const key of ['WMIND_JWT_SECRET', 'WMIND_2FA_ENCRYPTION_KEY', 'POSTGRES_PASSWORD', 'WMIND_ADMIN_PASSWORD',
    'docker-compose.postgres.yml', 'HTTPS', '/api/v1/health/ready', '备份与恢复']) assert.ok(deploy.includes(key), key)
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
    assets: urls(version).map(url => ({ name: url.split('/').at(-1), state: 'uploaded', size: 200, browser_download_url: url }))
  }
}

function androidRelease(version) {
  const names = ['release', 'arm64-v8a', 'armeabi-v7a'].map(abi => 'Wmind-' + version + '-android-' + abi + '.apk')
  names.push('SHA256SUMS')
  return {
    tag_name: 'mobile-v' + version, draft: false, prerelease: false,
    assets: names.map(name => ({ name, size: 100, state: 'uploaded', browser_download_url: repo + '/releases/download/mobile-v' + version + '/' + name }))
  }
}

function androidSnapshot(version) {
  const [apk, arm64, armv7, sha] = androidRelease(version).assets.map(asset => ({ href: asset.browser_download_url }))
  return {
    apk, arm64, armv7, sha,
    mobile: { href: repo + '/releases/tag/mobile-v' + version, textContent: 'Android v' + version }
  }
}

async function simulate(fetch, protocol = 'https:') {
  const label = { href: tag, textContent: '桌面版 v' + pinned }
  const anchors = packages.map(href => ({ href }))
  const { apk, arm64, armv7, sha, mobile } = androidSnapshot(androidPinned)
  const document = {
    querySelector(selector) { return { '#release': label, '#android-apk': apk, '#android-arm64': arm64, '#android-armv7': armv7, '#android-sha': sha, '#android-version': mobile }[selector] },
    querySelectorAll(selector) { assert.equal(selector, '.platforms a'); return anchors }
  }
  await runInNewContext(script, { location: { protocol }, fetch, AbortSignal, document })
  return { label, apk, arm64, armv7, sha, mobile, urls: anchors.map(a => a.href).sort() }
}

const snapshot = (version, android = androidPinned) => ({
  ...androidSnapshot(android),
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

test('无脚本也提供已发布的正式 Android APK，校验文件与版本匹配', async () => {
  assert.match(androidPinned, /^\d+\.\d+\.\d+$/)
  assert.equal(apkLink, androidRelease(androidPinned).assets[0].browser_download_url)
  for (const [i, id] of ['apk', 'arm64', 'armv7', 'sha'].entries()) {
    const url = androidRelease(androidPinned).assets[i].browser_download_url
    assert.ok(html.includes('id="android-' + id + '" href="' + url + '"'), url)
  }
  assert.ok(html.includes('id="android-version" href="' + androidTag + '">Android v' + androidPinned + '</a>'))
  assert.ok(guide.includes(androidTag))
  assert.ok(guide.includes(repo + '/releases/download/mobile-v' + androidPinned + '/SHA256SUMS'))
  assert.doesNotMatch(html, /暂不可下载|actions\/runs|releases\/latest/)
  assert.deepEqual(await simulate(() => assert.fail('HTTP 不应访问 API'), 'http:'), snapshot(pinned))
})

test('一次 HTTPS 请求独立挑选正式 APK 与桌面全套安装包，跳过不完整版本', async () => {
  const incomplete = release('90.0.0')
  incomplete.assets.pop()
  let calls = 0
  const result = await simulate((url, options) => {
    calls++
    assert.equal(url, 'https://api.github.com/repos/woliubang256/wmind/releases?per_page=20')
    assert.equal(options.credentials, 'omit')
    assert.equal(options.referrerPolicy, 'no-referrer')
    return { ok: true, json: () => [
      null, androidRelease('89.9.0'), androidRelease('89.10.0'), incomplete,
      { ...androidRelease('92.0.0'), prerelease: true }, { ...androidRelease('91.0.0'), draft: true },
      { ...androidRelease('99.0.0'), tag_name: 'v99.0.0' }, release('88.0.0')
    ] }
  })
  assert.equal(calls, 1)
  assert.deepEqual(result, snapshot('88.0.0', '89.10.0'))
})

test('Android 不接受跨版本、异常、外站、非正式或未完成的附件', async () => {
  const other = androidRelease('90.0.1').assets[0]
  const bad = [
    androidRelease('90.0.0-rc.1'), androidRelease('090.0.0'), androidRelease('0.0.0'),
    { ...androidRelease('90.0.0'), prerelease: undefined }, { ...androidRelease('90.0.0'), assets: [null] },
    { ...androidRelease('90.0.0'), tag_name: 'desktop-v90.0.0' }
  ]
  for (const patch of [{ name: other.name }, { browser_download_url: other.browser_download_url },
    { browser_download_url: 'https://example.com/wrong.apk' }, { state: 'open' }, { size: 0 }, { size: '1' }]) {
    const item = androidRelease('90.0.0')
    Object.assign(item.assets[0], patch)
    bad.push(item)
  }
  assert.deepEqual(await withList(bad), snapshot(pinned))
})

test('三种 Android 安装包与 SHA256SUMS 必须同版齐全才切换下载入口', async () => {
  for (let i = 0; i < 4; i++) {
    const partial = androidRelease('90.0.0')
    partial.assets.splice(i, 1)
    assert.deepEqual(await withList([partial]), snapshot(pinned))
  }
})
