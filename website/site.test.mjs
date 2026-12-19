// No external packages or network access. Test the same HTML and classic
// script that ship to Pages, including the no-JavaScript download fallback.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'

const page = new URL('./public/index.html', import.meta.url)
const html = readFileSync(page, 'utf8')
const css = readFileSync(new URL('./style.css', page), 'utf8')
const script = readFileSync(new URL('./downloads.js', page), 'utf8')
const repo = 'https://github.com/wmind-dev/wmind'
const links = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(match => match[1])
const packages = links.filter(href => href.includes('/releases/download/desktop-v'))
const guide = readFileSync(new URL('./guide.html', page), 'utf8')
const deploy = readFileSync(new URL('./deploy.html', page), 'utf8')
const apkLink = links.find(href => href.endsWith('.apk'))
const androidTag = links.find(href => href.includes('/releases/tag/mobile-v'))
const androidPinned = androidTag?.split('mobile-v')[1]
const tag = links.find(href => href.includes('/releases/tag/desktop-v'))
const pinned = tag.split('desktop-v')[1]

test('新根域不带旧站的 Google 验证标识', () => {
  assert.doesNotMatch(html, /google-site-verification/)
})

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

const base = 'https://wmind-dev.github.io/'
const pages = ['', 'en/'].flatMap(prefix => ['index.html', 'guide.html', 'deploy.html'].map(name => ({
  name, prefix,
  source: readFileSync(new URL(prefix + name, page), 'utf8'),
  path: prefix + name,
  url: base + prefix + (name === 'index.html' ? '' : name)
})))

test('所有锚点、资源和文档在根域与离线路径均可正常解析', () => {
  const images = [...css.matchAll(/url\("([^"]+)"\)/g)].map(match => match[1])
  for (const { path, source } of pages) {
    const ids = [...source.matchAll(/\bid="([^"]+)"/g)].map(match => match[1])
    assert.equal(ids.length, new Set(ids).size)
    const hrefs = [...source.matchAll(/(?:src|href)="([^"]+)"/g)].map(match => match[1])
    for (const href of [...hrefs, ...images.map(image => path.startsWith('en/') ? '../' + image : image)]) {
      if (href.startsWith(repo + '/blob/main/')) {
        if (existsSync(new URL('../../.git', page))) {
          assert.ok(existsSync(new URL('../../' + href.split('/blob/main/')[1], page)), href)
        }
      } else if (href.startsWith(base)) {
        assert.ok(pages.some(p => p.url === href), href)
      } else if (href !== repo && !href.startsWith(repo + '/')) {
        if (/^https:\/\/(?:docs\.expo\.dev|developer\.apple\.com)\//.test(href)) continue
        assert.match(href, /^(?:\.\.?\/|#)/)
        const file = new URL(href, new URL(path, page))
        assert.ok(file.href.startsWith(new URL('.', page).href) && existsSync(file), path + ' → ' + href)
        if (file.hash) {
          const target = file.pathname.endsWith('/') ? new URL('index.html', file) : file
          assert.ok(readFileSync(target, 'utf8').includes('id="' + file.hash.slice(1) + '"'), href)
        }
      }
    }
  }
})

test('迁移完成前六页下载入口提示新附件尚未就绪', () => {
  for (const p of pages) {
    assert.match(p.source, p.prefix ? /downloads will be available once the new release assets are published/ : /新仓发布对应安装包后，下载链接才会可用/);
  }
});

test('双语页面互联且 canonical、语言变体、分享信息和 sitemap 都采用正式项目地址', () => {
  execFileSync(process.execPath, [fileURLToPath(new URL('../refresh-pages.mjs', page)), '--check'])
  const map = readFileSync(new URL('sitemap.xml', page), 'utf8')
  const robots = readFileSync(new URL('robots.txt', page), 'utf8')
  assert.equal(robots, 'User-agent: *\nSitemap: ' + base + 'sitemap.xml\n')
  assert.equal(base, 'https://wmind-dev.github.io/')
  for (const value of [map, robots, script, ...pages.map(item => item.source)]) {
    assert.doesNotMatch(value, /https:\/\/(?:woliubang256\.github\.io|(?:api\.)?github\.com\/(?:repos\/)?(?:woliubang256|getwmind)\/wmind|(?:getwmind\.github\.io|wmind-dev\.github\.io\/wmind\/))/)
  }
  assert.deepEqual([...map.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]).sort(), pages.map(p => p.url).sort())
  const titles = new Set()
  for (const { name, source, prefix, url } of pages) {
    const en = Boolean(prefix)
    const suffix = name === 'index.html' ? '' : name
    const title = source.match(/<title>([^<]+)<\/title>/)[1]
    titles.add(title)
    const description = source.match(/name="description" content="([^"]+)"/)[1]
    assert.ok(source.includes('<html lang="' + (en ? 'en' : 'zh-CN') + '">'))
    assert.ok(source.includes('rel="canonical" href="' + url + '"'))
    assert.ok(source.includes('property="og:url" content="' + url + '"'))
    for (const lang of ['zh-CN', 'en', 'x-default']) {
      const target = base + (lang === 'en' ? 'en/' : '') + suffix
      assert.ok(source.includes('rel="alternate" hreflang="' + lang + '" href="' + target + '"'), url)
    }
    assert.ok(source.includes('hreflang="' + (en ? 'zh-CN' : 'en') + '" href="' + (en ? '../' : './en/') + suffix + '"'))
    for (const network of ['og', 'twitter']) {
      for (const [key, value] of Object.entries({ title, description, image: base + 'assets/editor.webp' })) {
        assert.ok(source.includes('"' + network + ':' + key + '" content="' + value + '"'))
      }
    }
    if (en) assert.doesNotMatch(source.match(/<main\b[\s\S]*?<\/main>/)[0].replace(/<[^>]+>/g, ''), /[\u4e00-\u9fff]/)
    if (suffix) {
      const scripts = [...source.matchAll(/<script[^>]*>/g)].map(m => m[0])
      assert.deepEqual(scripts, ['<script defer src="' + (en ? '../' : './') + 'manual.js">'])
    } else {
      const app = JSON.parse(source.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])
      assert.equal(app['@type'], 'SoftwareApplication')
      assert.equal(app.url, url)
      assert.equal(app.offers.price, 0)
      assert.equal(app.isAccessibleForFree, true)
      assert.equal(app.license, repo + '/blob/main/LICENSE')
      assert.ok(!('aggregateRating' in app) && !('review' in app))
    }
  }
  assert.equal(titles.size, 6)
})

test('两种语言保持相同下载、锚点和可复制命令；自签不等同于官方 iOS 下载', () => {
  for (const { name, source } of pages.filter(p => !p.prefix)) {
    const english = pages.find(p => p.path === 'en/' + name).source
    for (const pattern of [/\bid="([^"]+)"/g, /href="(https:\/\/github\.com\/wmind-dev\/wmind\/releases[^"]*)"/g, /<pre><code>([\s\S]+?)<\/code><\/pre>/g]) {
      const fields = html => [...html.matchAll(pattern)].map(m => m[1])
      assert.deepEqual(fields(english), fields(source), name)
    }
    assert.doesNotMatch(english, /href="[^"]*\.ipa\b/)
  }
  for (const token of ['id="ios"', 'npm ci', 'npx expo prebuild --platform ios', 'pod install', 'Wmind.xcworkspace', 'Signing &amp; Capabilities', 'iPad']) assert.ok(guide.includes(token), token)
  for (const token of ['docker run -d', '--network-alias api', '127.0.0.1:8080:80', 'docker compose up -d --no-build', 'EnvironmentFile=', 'ExecStart=', 'WantedBy=multi-user.target', 'systemd-analyze verify', '0007']) assert.ok(deploy.includes(token), token)
})

test('首屏三入口、两份离线文档与已发布服务端配套，iOS 无安装链接', () => {
  const hero = html.split('class="actions"')[1].split('</div>')[0]
  for (const target of ['./deploy.html', '#download', '#mobile']) assert.ok(hero.includes('href="' + target + '"'))
  assert.ok(html.includes('iOS 暂未提供安装包'))
  assert.doesNotMatch(html + guide + deploy, /\.ipa\b/)
  assert.doesNotMatch(guide + deploy, /<script(?! defer src="\.\/manual\.js"><\/script>)/)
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

async function simulate(fetch, protocol = 'https:', name = '桌面版') {
  const label = { href: tag, textContent: name + ' v' + pinned }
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
    assert.equal(url, 'https://api.github.com/repos/wmind-dev/wmind/releases?per_page=20')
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

test('六页主导航的功能介绍直达当前语言的首页顶部，仅当前菜单项高亮', () => {
  for (const { name, prefix, source, url } of pages) {
    const nav = source.match(/<header\b[^>]*>[\s\S]*?<nav\b[^>]*>([\s\S]*?)<\/nav>/)[1]
    const items = [...nav.matchAll(/<a href="([^"]+)"([^>]*)>([^<]+)<\/a>/g)]
    assert.deepEqual(items.map(m => m[3]), prefix ? ['Features', 'Guide', 'Self-host'] : ['功能介绍', '使用说明', '部署说明'])
    assert.equal(new URL(items[0][1], url).href, base + prefix, url)
    const active = items.filter(m => m[2].includes('aria-current="page"'))
    assert.deepEqual(active.map(m => new URL(m[1], url).href), [url], name)
  }
})

test('中英文首页的静态常见问题可直接展开并链接本语言的使用和部署说明', () => {
  for (const { prefix, source } of pages.filter(p => p.name === 'index.html')) {
    const faq = source.match(/<section\b[^>]*id="faq"[^>]*>([\s\S]*?)<\/section>/)?.[1]
    assert.ok(faq, prefix + 'index.html')
    assert.ok(faq.includes(prefix ? 'Frequently asked questions' : '常见问题'))
    const answers = [...faq.matchAll(/<details>\s*<summary>([^<]+)<\/summary>\s*<p>([\s\S]*?)<\/p>\s*<\/details>/g)]
    assert.ok(answers.length >= 7)
    assert.equal(new Set(answers.map(m => m[1])).size, answers.length)
    for (const [, question, answer] of answers) {
      assert.match(question, prefix ? /\?$/ : /？$/)
      assert.ok(answer.trim())
    }
    for (const token of ['GitHub', 'MIT', 'Android', 'iOS', 'XMind', 'AI', './guide.html#ios', './guide.html#files', './deploy.html#upgrade']) {
      assert.ok(faq.includes(token), token)
    }
    assert.doesNotMatch(faq, /<script\b|\bonclick=|\bhidden=/)
  }
})

test('两种语言都介绍登录安全、备份策略、平台差异和同步边界', () => {
  for (const { prefix, source } of pages.filter(p => p.name === 'index.html')) {
    const main = source.match(/<main\b[\s\S]*?<\/main>/)[0]
    const features = main.split('id="faq"')[0]
    const values = features.match(/<section class="wrap values"[^>]*>([\s\S]*?)<\/section>/)[1]
    assert.equal(values.match(/<article>/g)?.length, 3)
    for (const token of prefix ? ['offline', 'Privacy', 'No ads', 'memberships'] : ['离线', '隐私', '无广告', '无需会员']) {
      assert.ok(values.includes(token), token)
    }
    for (const token of ['2FA', 'S3', 'WebDAV', '30', '22', 'Android', 'MCP', 'PDF', 'XMind', 'id="security"']) {
      assert.ok(features.includes(token), token)
    }
    for (const token of prefix
      ? ['recovery code', 'devices', 'backups', 'server version', 'off by default', 'encryption key']
      : ['恢复码', '登录设备', '自动备份', '云端版本', '默认关闭', '加密密钥']) {
      assert.ok(main.includes(token), token)
    }
  }
})

test('阅读指南和部署页时保留全部导航，下载和功能始终指向本语言首页', () => {
  for (const prefix of ['', 'en/']) {
    const pages = ['index.html', 'guide.html', 'deploy.html'].map(name => readFileSync(new URL(prefix + name, page), 'utf8'))
    const headers = pages.map(source => source.match(/<header\b[^>]*>([\s\S]*?)<\/header>/)[1])
    for (const header of headers) {
      assert.equal(header.match(/aria-current="page"/g)?.length, 1)
      assert.ok(header.includes('href="./#download"'))
      assert.ok(header.includes('href="./guide.html"'))
      assert.ok(header.includes('href="./deploy.html"'))
      assert.ok(header.includes('href="' + repo + '"'))
    }
    const normal = headers.map(h => h.replace(' aria-current="page"', '').replace(/(class="language"[^>]+href=")[^"]+"/, '$1"'))
    assert.equal(new Set(normal).size, 1)
  }
})

test('英文首页刷新桌面版本不会切回中文', async () => {
  const result = await simulate(() => ({ ok: true, json: () => [release('90.0.0')] }), 'https:', 'Desktop')
  assert.equal(result.label.textContent, 'Desktop v90.0.0')
})

test('双语指南中的自编译标签和部署镜像与相应的固定下载版本一致', () => {
  const server = links.find(href => href.startsWith(repo + '/releases/tag/v')).split('/').at(-1)
  for (const prefix of ['./', './en/']) {
    const setup = readFileSync(new URL(prefix + 'deploy.html', page), 'utf8')
    const manual = readFileSync(new URL(prefix + 'guide.html', page), 'utf8')
    assert.ok(setup.includes('WMIND_VERSION=' + server + '</code>'))
    assert.ok(setup.includes('<code>WMIND_IMAGE_OWNER=wmind-dev</code>'))
    assert.doesNotMatch(setup, /\/releases\/tag\/v1\.3\.3/)
    assert.ok(setup.includes('<code>ghcr.io/getwmind/</code>'))
    assert.ok(setup.includes('<code>ghcr.io/woliubang256/</code>'))
    assert.ok(setup.includes('<code>docker compose config --images</code>'))
    for (const image of ['api', 'web']) {
      assert.ok(setup.split('\n').some(line => line.trim() === image + '=ghcr.io/wmind-dev/wmind-' + image + ':' + server))
    }
    assert.ok(setup.includes('0007_login_sessions'))
    assert.ok(manual.includes('git clone --branch mobile-v' + androidPinned + ' ' + repo + '.git'))
    assert.ok(manual.includes(repo + '/releases/download/mobile-v' + androidPinned + '/SHA256SUMS'))
  }
})

test('三个原生单选示例各自配对完整的图、标题、说明和有效链接', () => {
  for (const { prefix, source } of pages.filter(p => p.name === 'index.html')) {
    const section = source.match(/<section\b[^>]*id="sync"[^>]*>([\s\S]*?)<\/section>/)?.[1]
    assert.ok(section)
    assert.match(section, /<fieldset class="share-carousel">\s*<legend class="sr">[^<]+<\/legend>/)
    const choices = [...section.matchAll(/<input type="radio" id="([^"]+)" name="share-example" aria-controls="([^"]+)"( checked)?><span class="sr">([^<]+)<\/span>/g)]
    assert.equal(choices.length, 3)
    assert.equal(choices.filter(m => m[3]).length, 1)
    assert.equal(choices[0][1], 'share-editing')
    assert.ok(choices[0][3], '首帧解释本机编辑与同步')
    assert.equal(new Set(choices.map(m => m[4])).size, 3)
    const expected = { 'share-editing': ['editor.webp', '#sync'], 'share-visitor': ['share.webp', '#read-only'],
      'share-permissions': ['share-permissions', '#share-permissions'] }
    for (const [, radio, targets] of choices) {
      const [imageId, copyId] = targets.split(' ')
      assert.deepEqual([imageId, copyId], [radio + '-example', radio + '-copy'])
      const figure = section.split('<figure class="share-slide" id="' + imageId + '">')[1]?.split('</figure>')[0]
      const copy = section.split('<div class="copy share-slide" id="' + copyId + '">')[1]?.split('</div>')[0]
      assert.ok(figure?.includes(expected[radio][0]), imageId)
      assert.ok(copy?.includes('<h2 id="' + radio + '-title">'), copyId)
      assert.match(copy, /<p>[^<]+<\/p>/)
      assert.ok(copy.includes('href="./guide.html' + expected[radio][1] + '"'))
      assert.ok(css.includes(`:has(#${radio}:checked) :is(#${imageId}, #${copyId})`))
    }
    const framed = section.match(/<div class="share-frame">\s*<div class="share-choices">([\s\S]*?)<\/div>/)?.[1]
    assert.equal(framed?.match(/type="radio"/g)?.length, 3)
    for (const target of ['share.webp', 'editor.webp']) {
      assert.match(section, new RegExp(`<img src="\\.\\.?/assets/${target.replace('.', '\\.')}[^>]+alt="[^"]+"`))
    }
    for (const token of prefix
      ? ['automatically downloads','Unlinked maps stay local','read-only','password and expiry','topic notes','revoke','Example settings']
      : ['前台下载云端导图','纯本机图仍须你确认','只读','访问密码和有效期','主题备注','撤销','权限设置示意']) {
      assert.ok(section.includes(token), token)
    }
    assert.doesNotMatch(section, /<button|share-rotation|<script|\bonclick=|aria-hidden="false"/)
  }
  assert.match(css, /prefers-reduced-motion: reduce\) \{\s+\.share-carousel \.share-slide \{ animation: none/)
  assert.doesNotMatch(css, /share-reveal[^;{}]*infinite/)
})

function carouselHarness(reduce = false) {
  const listeners = {}
  const bind = key => (type, handler) => { listeners[key + ':' + type] = handler }
  let current = 0
  let focused = false
  let pending
  let inView
  const choices = [0, 1, 2].map(i => ({
    get checked() { return current === i }, set checked(value) { if (value) current = i }
  }))
  const motion = { matches: reduce, addEventListener: bind('motion') }
  const carousel = {
    matches: sel => sel === ':has(:focus-visible)' && focused, querySelectorAll: () => choices,
    addEventListener: bind('carousel')
  }
  const document = { hidden: false, querySelector: () => carousel, addEventListener: bind('document') }
  const ClassicObserver = class {
    constructor(callback, options) { inView = callback; assert.equal(options.threshold, 0.2) }
    observe(target) { assert.equal(target, carousel) }
  }
  runInNewContext(readFileSync(new URL('./share-carousel.js', page), 'utf8'), {
    document, CSS: { supports: () => true }, matchMedia: query => query.includes('reduced-motion') ? motion : { matches: false }, window: { IntersectionObserver: ClassicObserver },
    IntersectionObserver: ClassicObserver, queueMicrotask: fn => fn(),
    clearTimeout: () => { pending = undefined },
    setTimeout: (fn, interval) => { pending = fn; assert.equal(interval, 6000) }
  })
  return {
    current: () => current,
    tick: () => { const callback = pending; pending = undefined; callback?.() },
    onScreen: ratio => inView([{ intersectionRatio: ratio }]),
    hover: value => listeners['carousel:pointer' + (value ? 'enter' : 'leave')]({ pointerType: 'mouse' }),
    focus: value => { focused = value; listeners['carousel:focus' + (value ? 'in' : 'out')]() },
    touch: index => {
      listeners['carousel:pointerenter']({ pointerType: 'touch' })
      choices[index].checked = true
      listeners['carousel:focusin']()
      listeners['carousel:change']()
      listeners['carousel:pointerleave']({ pointerType: 'touch' })
    },
    visible: value => { document.hidden = !value; listeners['document:visibilitychange']() },
    reduce: value => { motion.matches = value; listeners['motion:change']() },
    manual: index => { choices[index].checked = true; listeners['carousel:change']() }
  }
}

test('轮播计时、手动选择、悬停、键盘焦点和页面不可见不会竞争', () => {
  const view = carouselHarness()
  const at = index => assert.equal(view.current(), index)
  view.tick(); at(0)
  view.onScreen(0.1); view.tick(); at(0)
  view.onScreen(0.7); view.tick(); at(1)
  view.hover(true); view.tick(); at(1)
  view.manual(2); view.tick(); at(2)
  view.focus(true); view.hover(false); view.tick(); at(2)
  view.focus(false); view.tick(); at(0)
  view.visible(false); view.tick(); at(0)
  view.visible(true); view.tick(); at(1)
  view.touch(2); at(2)
  view.tick(); at(0) // touch selection must not strand auto-play on a focused radio
  view.onScreen(0); view.tick(); at(0)
})

test('系统减少动态效果时保持内容可操作，但不会启动轮播', () => {
  const view = carouselHarness(true)
  view.onScreen(1)
  view.manual(1); view.tick()
  assert.equal(view.current(), 1)
  view.reduce(false); view.tick()
  assert.equal(view.current(), 2)
  view.reduce(true); view.tick()
  assert.equal(view.current(), 2)
})

test('手机版折叠目录默认收起、沿用桌面章节和锚点，不复制正文', () => {
  for (const { name, source, prefix } of pages.filter(p => p.name !== 'index.html')) {
    const main = source.match(/<main\b[\s\S]*?<\/main>/)[0]
    const desktop = main.match(/<nav aria-label="([^"]+)">([\s\S]*?)<\/nav>/)
    const mobile = main.match(/<details class="manual-contents">\s*<summary>([^<]+)<\/summary>\s*<nav aria-label="([^"]+)">([\s\S]*?)<\/nav>\s*<\/details>/)
    assert.ok(desktop && mobile, name)
    assert.equal(mobile[1], prefix ? 'On this page' : '本页目录')
    assert.equal(mobile[2], desktop[1])
    const links = node => [...node.matchAll(/<a href="#([^"]+)">([^<]+)<\/a>/g)].map(([, id,label]) => [id,label])
    assert.deepEqual(links(mobile[3]), links(desktop[2]))
    for (const [id] of links(mobile[3])) assert.ok(main.includes('<section id="' + id + '">'), id)
    assert.ok(main.indexOf('<h1>') < main.indexOf('<details class="manual-contents">'))
    assert.doesNotMatch(mobile[0], /<script|onclick=|aria-expanded|position:fixed/)
  }
  const manualCss = readFileSync(new URL('./manual.css', page), 'utf8')
  assert.match(manualCss, /\.manual-contents \{ display: none; \}/)
  assert.match(manualCss, /@media \(max-width: 54rem\) \{[\s\S]+?\.manual > nav \{ display: none; \}/)
})

test('选章后收起目录并把焦点交给标题，不拦截原生锚点或特殊操作', () => {
  const source = readFileSync(new URL('./manual.js', page), 'utf8')
  let callback, frame, focusCount = 0
  const contents = { open: true, addEventListener(type, listener) { assert.equal(type,'click'); callback = listener } }
  const heading = { focus(options) { assert.equal(options.preventScroll,true); focusCount++ } }
  const document = {
    querySelector: selector => selector === '.manual-contents' && contents,
    getElementById: id => id === 'sync' && { querySelector: tag => tag === 'h2' && heading } || null
  }
  runInNewContext(source, { document, requestAnimationFrame: fn => { frame = fn } })
  const link = { hash: '#sync' }
  const click = { target: { closest: selector => selector === 'a[href^="#"]' && link }, button: 0,
    preventDefault() { throw Error('native navigation must stay enabled') } }
  callback({ ...click, ctrlKey: true }); assert.equal(contents.open, true)
  callback({ ...click, button: 1 }); assert.equal(contents.open, true)
  callback({ ...click, defaultPrevented: true }); assert.equal(contents.open, true)
  callback(click); assert.equal(contents.open, false)
  frame(); assert.equal(heading.tabIndex, -1); assert.equal(focusCount,1)
  contents.open = true; link.hash = '#missing'
  callback(click); assert.equal(contents.open,true)
})
