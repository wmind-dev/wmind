# Wmind 产品官网

[中文官网](https://wmind-dev.github.io/)和 [English site](https://wmind-dev.github.io/en/) 提供[服务端部署](./public/deploy.html)、[桌面端下载](./public/index.html#download)、[移动端下载](./public/index.html#mobile)和[使用说明](./public/guide.html)。仅需托管 `public/`，无需构建、账号或数据库。GitHub Pages 不运行 Wmind 编辑器。

## 预览

在仓库根目录运行 `python3 -m http.server 8000 --bind 127.0.0.1 --directory website/public`，访问 `http://127.0.0.1:8000/`，即可预览包含「功能介绍」目录首页跳转的完整站点。直接打开 [public/index.html](./public/index.html) 也可离线阅读，目录链接在文件模式下可能显示文件列表。站内导航、图片和样式使用相对路径，搜索与分享元数据统一指向正式站点根目录。

- 首屏展示真实编辑器，点击截图可以查看原尺寸。布局、配色示例使用原生单选项和 CSS，键盘可用 Tab 和方向键切换。
- 「同步与分享」的截图、标题、说明和链接成组切换；进入可视范围后每 6 秒轮播。图片框内的三个圆点可手动切换；鼠标悬停、键盘焦点、页面不可见或系统减少动态效果时不会自动切换。触屏点选后仍可轮播。无 JavaScript 时仍可手动切换；不支持 CSS `:has()` 的浏览器会依次显示三个示例。
- 手机上的使用与部署说明默认收起「本页目录」，选中后跳到对应章节；大屏保留侧栏。无 JavaScript 也能手动开关目录和使用原生锚点。
- 保留完整的 `public/` 即可离线读两份指南、查看示例和切换布局；下载软件和打开 GitHub 链接仍需联网。本地文件或 HTTP 预览不会查询 API。
- 从仓库根目录运行 `node --test website/site.test.mjs` 检查资源、文档链接、安装包和更新逻辑。测试使用本地样本，不调用 GitHub 或下载安装包。

## 维护双语页面

中文位于 `public/`，英文位于 `public/en/`。两种语言分别维护 `index.html`、`guide.html`、`deploy.html` 中的 `<main>` 正文，保留对应的章节 ID、命令和下载地址。语言按钮始终切换到同一篇内容，不自动重定向。中英文共用图片、样式和下载脚本。

`refresh-pages.mjs` 集中维护两套导航文字、页面标题和描述、canonical、双向 hreflang、分享卡片、首页软件结构化数据及六个站点地图地址和根域 robots.txt。修改这些内容或变更站点域名时，先更新脚本，再从仓库根目录执行：

```bash
node website/refresh-pages.mjs
node --test website/site.test.mjs
```

请一起提交生成后的 HTML、`public/sitemap.xml` 和 `public/robots.txt`。脚本只保留每页的 `<main>`，其余部分由模板生成。本仓 Pages 工作流只校验静态页面，浏览器不会拼装页面。独立根站点仓库发布静态目录。

## 搜索引擎发现

1. 部署完成后，站点所有者用自己的账号访问 [Google Search Console](https://search.google.com/search-console/)，新增 **网址前缀** 资源 `https://wmind-dev.github.io/`。保留 `https://` 和末尾斜杠；根站点不再带 `/wmind/`。旧站点的所有权验证不自动覆盖新根域，保留原验证标签不代表新站点已验证。
2. 按[验证所有权说明](https://support.google.com/webmasters/answer/9008080?hl=zh-Hans)选择 **HTML 文件** 验证。将 Google 给出的验证文件原样放到 `website/public/`，推送部署，确认资源前缀后接文件名可直接访问，再由所有者点「验证」。仅保留新根域的验证文件；不复制旧站验证标识，不要提交登录凭据、Cookie 或访问令牌。
3. 在该资源的「站点地图」提交 [sitemap.xml](https://wmind-dev.github.io/sitemap.xml)（输入框已有资源前缀时只填 `sitemap.xml`）。可在「网址检查」分别测试中文和英文首页。提交不保证收录或排名。
4. 根域的 [robots.txt](https://wmind-dev.github.io/robots.txt) 指向正式 sitemap，不禁止页面抓取；首页的 SoftwareApplication 仅标记实际软件、支持平台和免费许可，未虚构评分。

## 部署到 GitHub Pages

1. 组织根站点使用 [wmind-dev/wmind-dev.github.io](https://github.com/wmind-dev/wmind-dev.github.io)，在**该仓库**的 Settings → Pages → Source 中选择 GitHub Actions，发布地址为 [https://wmind-dev.github.io/](https://wmind-dev.github.io/)。
2. 在本仓 `wmind-dev/wmind` 的 `main` 维护 `website/public/` 和校验。本仓 [静态校验工作流](../.github/workflows/pages.yml) 不部署，也不写入官网仓库。官网仓库自己的工作流获取本仓公开 `main`，运行校验，通过后只部署 `website/public/`。
3. 可在官网仓的 Actions 手动运行发布，或由该仓每半小时检查静态目录是否变化并自动同步。完成后在实际根域名核对两种语言、资源路径、使用与部署指引、下载和站点地图。三端正式附件可下载后才更新官网固定下载链接。

不使用跨仓 PAT，也不复制主仓历史、工作流或私有文件。不要在 `website/public/` 放私有文件或符号链接。参见 [GitHub Pages 自定义工作流文档](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)。


## 更新下载与图片

- 服务端固定到 [v1.4.1](https://github.com/wmind-dev/wmind/releases/tag/v1.4.1)。更新时一起核对首页服务端标签、`deploy.html` 的 Linux x64/ARM64 部署包、SHA256SUMS、解压命令和 Compose 配置，不按源码版本切换。新发布使用 `ghcr.io/wmind-dev/`。v1.3.4–v1.4.0 历史镜像仍使用 `ghcr.io/getwmind/`，v1.3.3 使用 `ghcr.io/woliubang256/`。每次切换官网固定版本前，须匿名核验两个新镜像的标签与 digest。
- 桌面版保留 [desktop-v1.4.1](https://github.com/wmind-dev/wmind/releases/tag/desktop-v1.4.1) 的 10 条直链。只有新版 `desktop-vX.Y.Z` 提供完整一组安装包才会整组替换。
- Android 保留 [mobile-v1.4.1](https://github.com/wmind-dev/wmind/releases/tag/mobile-v1.4.1) 的三份签名 APK 和 SHA256SUMS 直链。只有新的 `mobile-vX.Y.Z` 正式版在同一发布中包含通用、ARM64、ARMv7 和校验清单四个附件时才整组升级。部署官网前先逐一核实三端 GitHub Release 的实物和校验文件，不能只检查标签或构建结果。不使用 Actions 临时链接，iOS 没有安装入口。
- 仅 HTTPS 首页查询 GitHub 公开 Releases 最近 20 条记录一次（不附带凭据或来源地址）。独立选择桌面和 Android 的更新版本，拒绝草稿、预发布、空文件、上传未完成、文件名或地址不匹配的附件。脚本禁用、超时、限流时仍可使用页面中的固定链接。更换静态版本前先核对真实资产，再同步更新标签、文字、下载地址和测试。
- Logo 由 `docs/wmind_logo.png` 缩放成 160×160 WebP。两张截图从 `docs/screenshots/` 无损转码，保留 1600×1000 原尺寸。原图不动，发布目录不使用符号链接。示例图使用项目配色表中的黎明、玫瑰和岛屿。
