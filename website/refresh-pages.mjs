// Refresh static headers/footers only. The translated <main> sections stay editable HTML.
import { readFileSync, writeFileSync } from 'node:fs'

const root = new URL('./public/', import.meta.url)
const base = 'https://getwmind.github.io/'
const repo = 'https://github.com/getwmind/wmind'
const pages = {
  'index.html': {
    zh: ['Wmind · 免费开源思维导图，离线编辑与自托管同步', '在 Windows、macOS、Linux 和 Android 上用 Wmind 离线绘制思维导图与流程图。导入 XMind 文件，选择 22 套模板，或连接自己的服务器同步与分享。'],
    en: ['Wmind · Free, open-source mind mapping for desktop and Android', 'Create mind maps and flowcharts offline on Windows, macOS, Linux and Android. Import XMind files, start with one of 22 templates or sync through your own server.']
  },
  'guide.html': {
    zh: ['Wmind 使用说明 · 安装、导入导出与多端同步', '从第一张思维导图开始，学习桌面与 Android 操作、XMind 文件迁移、云端同步和冲突处理。附在 Mac 上自行编译 iPhone 与 iPad 应用的步骤。'],
    en: ['Wmind user guide · Installation, import, export and sync', 'Learn to edit maps on desktop and Android, import XMind files, share links and resolve sync conflicts. Build Wmind for your own iPhone or iPad on a Mac.']
  },
  'deploy.html': {
    zh: ['Wmind 自托管部署指南 · Docker、Compose 与 systemd', '在 Linux 上用 Docker Compose、独立 Docker 容器或二进制文件部署 Wmind。配置 SQLite 或 PostgreSQL、HTTPS 反向代理、数据备份和升级。'],
    en: ['Self-host Wmind on Linux · Docker, Compose and systemd', 'Run Wmind with Docker Compose, standalone Docker containers or Linux binaries. Set up SQLite or PostgreSQL, configure HTTPS, back up your data and upgrade safely.']
  }
}

function address(file, en) {
  return base + (en ? 'en/' : '') + (file === 'index.html' ? '' : file)
}

function product(description, url) {
  return JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    '@id': base + '#software',
    name: 'Wmind',
    description,
    url,
    applicationCategory: 'DesignApplication',
    operatingSystem: ['Windows', 'macOS', 'Linux', 'Android'],
    inLanguage: ['zh-CN', 'en'],
    isAccessibleForFree: true,
    license: repo + '/blob/main/LICENSE',
    sameAs: repo,
    screenshot: base + 'assets/editor.webp',
    downloadUrl: url + '#download',
    offers: { '@type': 'Offer', price: 0, priceCurrency: 'USD' }
  }, null, 2)
}

function render(file, en, source) {
  const main = source.match(/<main\b[\s\S]*?<\/main>/g)
  if (main?.length !== 1) throw Error('Expected a single <main> in ' + file)
  const home = file === 'index.html'
  const [title, description] = pages[file][en ? 'en' : 'zh']
  const [guide, deploy] = en ? ['Guide', 'Self-host'] : ['使用说明', '部署说明']
  const active = name => file === name ? ' aria-current="page"' : ''
  const path = en ? '../' : './'
  const url = address(file, en)
  const alt = en ? 'Wmind editor showing a project plan with six branches' : 'Wmind 编辑器中的产品发布计划导图与六个分支'
  const other = en ? 'zh-CN' : 'en'
  const img = base + 'assets/editor.webp'
  return `<!doctype html>
<html lang="${en ? 'en' : 'zh-CN'}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <meta name="description" content="${description}">
  <meta name="theme-color" content="#ffffff">
  ${home && !en ? '<meta name="google-site-verification" content="x_ScVjMpB7UkGDMsQWVylaCLxHcGj8Fzo8N1l3iIIhc" />\n  ' : ''}<link rel="canonical" href="${url}">
  <link rel="alternate" hreflang="zh-CN" href="${address(file, false)}">
  <link rel="alternate" hreflang="en" href="${address(file, true)}">
  <link rel="alternate" hreflang="x-default" href="${address(file, false)}">
  <meta property="og:type" content="${home ? 'website' : 'article'}">
  <meta property="og:site_name" content="Wmind">
  <meta property="og:locale" content="${en ? 'en_US' : 'zh_CN'}">
  <meta property="og:locale:alternate" content="${en ? 'zh_CN' : 'en_US'}">
  <meta property="og:url" content="${url}">
  <meta property="og:title" content="${title}">
  <meta property="og:description" content="${description}">
  <meta property="og:image" content="${img}">
  <meta property="og:image:width" content="1600">
  <meta property="og:image:height" content="1000">
  <meta property="og:image:alt" content="${alt}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${title}">
  <meta name="twitter:description" content="${description}">
  <meta name="twitter:image" content="${img}">
  <meta name="twitter:image:alt" content="${alt}">
  <link rel="icon" type="image/webp" href="${path}assets/wmind.webp">
  <link rel="stylesheet" href="${path}style.css">
  ${home ? `<script type="application/ld+json">
${product(description, url)}
  </script>
  <script defer src="${path}downloads.js"></script>
  <script defer src="${path}share-carousel.js"></script>` : `<link rel="stylesheet" href="${path}manual.css">
  <script defer src="${path}manual.js"></script>`}
</head>
<body id="top">
  <a class="skip" href="#main">${en ? 'Skip to content' : '跳到正文'}</a>
  <header class="wrap">
    <a class="brand" href="./"><img src="${path}assets/wmind.webp" alt="" width="40" height="40">Wmind</a>
    <nav aria-label="${en ? 'Main navigation' : '主导航'}">
      <a href="./"${active('index.html')}>${en ? 'Features' : '功能介绍'}</a>
      <a href="./guide.html"${active('guide.html')}>${guide}</a>
      <a href="./deploy.html"${active('deploy.html')}>${deploy}</a>
    </nav>
    <a class="github" href="${repo}" aria-label="${en ? 'Source on GitHub' : 'GitHub 源码'}">
      <svg viewBox="0 0 24 24" width="21" height="21" fill="currentColor" aria-hidden="true">
        <path d="M12 .5A11.8 11.8 0 0 0 8.3 23.5c.6.1.8-.3.8-.6v-2.2c-3.3.7-4-1.4-4-1.4-.5-1.4-1.3-1.8-1.3-1.8-1.1-.7 0-.7 0-.7 1.2.1 1.8 1.2 1.8 1.2 1 1.9 2.8 1.3 3.5 1a2.6 2.6 0 0 1 .8-1.6c-2.6-.3-5.4-1.3-5.4-5.8 0-1.3.5-2.4 1.3-3.2-.1-.3-.6-1.5.1-3.2 0 0 1-.3 3.3 1.2a11.8 11.8 0 0 1 6 0c2.2-1.5 3.2-1.2 3.2-1.2.7 1.7.3 2.9.1 3.2.8.8 1.3 1.9 1.3 3.2 0 4.5-2.8 5.5-5.4 5.8.4.4.8 1.1.8 2.2v3.3c0 .3.2.7.8.6A11.8 11.8 0 0 0 12 .5Z"/>
      </svg>
      <span>GitHub</span>
    </a>
    <a class="language" lang="${other}" hreflang="${other}" href="${en ? '../' : './en/'}${home ? '' : file}">${en ? '中文' : 'English'}</a>
    <a class="get" href="./#download">${en ? 'Download' : '下载'}</a>
  </header>

  ${main[0]}

  <footer class="wrap">
    <a class="brand" href="./"><img src="${path}assets/wmind.webp" alt="" width="30" height="30">Wmind</a>
    <a href="${repo}/blob/main/LICENSE">${en ? 'MIT license' : 'MIT 许可证'}</a>
    <a href="./guide.html">${guide}</a>
    <a href="./deploy.html">${deploy}</a>
    <a href="${repo}/issues">${en ? 'Report an issue' : '反馈问题'}</a>
    <a href="#top">${en ? 'Back to top' : '回到顶部'} ↑</a>
  </footer>
</body>
</html>
`
}

const check = process.argv.includes('--check')
function update(file, result) {
  const target = new URL(file, root)
  if (check) {
    if (readFileSync(target, 'utf8') !== result) throw Error('Refresh ' + file + ' with node website/refresh-pages.mjs')
  } else writeFileSync(target, result)
}

const urls = []
for (const en of [false, true]) {
  for (const file of Object.keys(pages)) {
    const path = (en ? 'en/' : '') + file
    update(path, render(file, en, readFileSync(new URL(path, root), 'utf8')))
    urls.push(`  <url><loc>${address(file, en)}</loc></url>`)
  }
}
update('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join('\n')}
</urlset>
`)
update('robots.txt', `User-agent: *\nSitemap: ${base}sitemap.xml\n`)
