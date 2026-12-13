# Wmind 产品官网

这是独立的中文产品介绍与下载页。仅 `public/` 需要放到站点上，没有构建步骤、账号、数据库或应用后端。GitHub Pages 不运行 Wmind 编辑器；Web 版另见[自托管指南](https://github.com/woliubang256/wmind/blob/main/docs/07-部署与运维.md)。

## 预览

直接打开 [public/index.html](./public/index.html) 即可。所有页面资源都使用相对路径；也可把 `public/` 的内容放到静态服务器的子目录（例如 `/wmind/`）。

- 首屏展示真实编辑器，点击截图可以查看原尺寸。布局、配色示例使用原生单选项和 CSS，键盘可用 Tab 和方向键切换。
- 本地文件或 HTTP 预览使用 HTML 中的固定下载链接。页面的交互示例不依赖 JavaScript。
- 从仓库根目录运行 `node --test website/site.test.mjs` 检查资源、文档链接、安装包和更新逻辑。测试使用本地样本，不调用 GitHub 或下载安装包。

## 手动部署到 GitHub Pages（可选）

本目录里的 `pages.yml.example` 是**未启用的示例**。不改变 Web、桌面应用的发布流程，也不随代码提交、标签或 Release 自动部署。

1. 在准备公开网站时，先确认不会覆盖仓库已有的 Pages 站点。到仓库 **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**。
2. 把模板复制到仓库的 `.github/workflows/pages.yml`，随网站源码提交到默认分支。
3. 进入 **Actions → Publish Wmind website → Run workflow**，选择默认分支，手动执行。
4. 打开部署作业给出的地址，检查页面、两张截图、下载链接和自托管文档。项目站点的默认地址通常是 `https://<账号>.github.io/<仓库名>/`。更新静态内容后再次手动执行即可。

工作流只上传 `website/public/`，不上传仓库根目录、开发笔记、测试、部署模板或服务器配置。参见 [GitHub Pages 自定义工作流文档](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)。

## 更新下载与图片

- 默认链接来自[桌面版 1.2.0 的发布附件](https://github.com/woliubang256/wmind/releases/tag/desktop-v1.2.0)，不是 Web 版的 `releases/latest`。macOS 提供 Apple Silicon 和 Intel，Windows 提供安装包和免安装包，Linux 提供 DEB 和通用压缩包。
- HTTPS 页面会向 GitHub 的公开 Releases API 请求最近 20 条记录（不附带凭据或来源地址）。只有版本更高的正式 `desktop-vX.Y.Z` 且全部 10 个安装包均已上传、非空、下载地址与本仓库的文件名规则完全一致时，才会整体替换链接和版本号。脚本禁用、超时、限流、缺少资产时继续使用静态链接。「所有版本」始终指向发布列表。
- 更新固定版本前先核对公开附件的大小写和命名，再一起更新 `public/index.html` 的版本标签、显示文字和 10 条直链，并同步本说明。文件名规则变化时同步修改检查和测试。
- Logo 由 `docs/wmind_logo.png` 缩放成 160×160 WebP。两张截图从 `docs/screenshots/` 无损转码，保留 1600×1000 原尺寸。原图不动，发布目录不使用符号链接。示例图使用项目配色表中的黎明、玫瑰和岛屿。
