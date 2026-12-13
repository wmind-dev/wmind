# Wmind 产品官网

中文官网提供[服务端部署](./public/deploy.html)、[桌面端下载](./public/index.html#download)、[移动端下载](./public/index.html#mobile)和[使用说明](./public/guide.html)。仅需托管 `public/`，无需构建、账号或数据库。GitHub Pages 不运行 Wmind 编辑器。

## 预览

直接打开 [public/index.html](./public/index.html) 即可。所有页面资源都使用相对路径；也可把 `public/` 的内容放到静态服务器的子目录（例如 `/wmind/`）。

- 首屏展示真实编辑器，点击截图可以查看原尺寸。布局、配色示例使用原生单选项和 CSS，键盘可用 Tab 和方向键切换。
- 保留完整的 `public/` 即可离线读两份指南、查看示例和切换布局；下载软件和打开 GitHub 链接仍需联网。本地文件或 HTTP 预览不会查询 API。
- 从仓库根目录运行 `node --test website/site.test.mjs` 检查资源、文档链接、安装包和更新逻辑。测试使用本地样本，不调用 GitHub 或下载安装包。

## 部署到 GitHub Pages

1. 在仓库 **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**。本项目默认地址为 [https://woliubang256.github.io/wmind/](https://woliubang256.github.io/wmind/)。
2. 向 `main` 推送 `website/public/**` 或 [Pages 工作流](../.github/workflows/pages.yml) 的改动会自动测试和部署。手动重试可在 **Actions → Publish Wmind website → Run workflow** 选择 `main`。其他分支、PR、版本标签和 Release 不会部署官网。
3. 在部署作业的 **github-pages** 环境打开实际网址，确认首页截图、使用说明、部署指南和下载入口都能正常打开。更新固定下载链接前先核实各平台已发布的附件。

构建作业只读检出，不保留 Git 凭据；站点测试和链接安全检查通过后，只打包 `website/public/`，不上传测试、文档源或其他项目代码。不要在该目录放私有文件或符号链接。部署作业只使用 Pages 写权限和 OIDC 令牌，无需另配访问令牌。参见 [GitHub Pages 自定义工作流文档](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)。

## 更新下载与图片

- 服务端固定到 [v1.3.1](https://github.com/woliubang256/wmind/releases/tag/v1.3.1)。更新时一起核对首页服务端标签、`deploy.html` 的 Linux x64/ARM64 部署包、SHA256SUMS、解压命令和 Compose 配置，不按源码版本切换。
- 桌面版保留 [desktop-v1.3.1](https://github.com/woliubang256/wmind/releases/tag/desktop-v1.3.1) 的 10 条直链。只有新版 `desktop-vX.Y.Z` 提供完整一组安装包才会整组替换。
- Android 保留 [mobile-v1.3.1](https://github.com/woliubang256/wmind/releases/tag/mobile-v1.3.1) 的三份签名 APK 和 SHA256SUMS 直链。只有新的 `mobile-vX.Y.Z` 正式版在同一发布中包含通用、ARM64、ARMv7 和校验清单四个附件时才整组升级。部署官网前先逐一核实三端 GitHub Release 的实物和校验文件，不能只检查标签或构建结果。不使用 Actions 临时链接，iOS 没有安装入口。
- 仅 HTTPS 首页查询 GitHub 公开 Releases 最近 20 条记录一次（不附带凭据或来源地址）。独立选择桌面和 Android 的更新版本，拒绝草稿、预发布、空文件、上传未完成、文件名或地址不匹配的附件。脚本禁用、超时、限流时仍可使用页面中的固定链接。更换静态版本前先核对真实资产，再同步更新标签、文字、下载地址和测试。
- Logo 由 `docs/wmind_logo.png` 缩放成 160×160 WebP。两张截图从 `docs/screenshots/` 无损转码，保留 1600×1000 原尺寸。原图不动，发布目录不使用符号链接。示例图使用项目配色表中的黎明、玫瑰和岛屿。
