# Wmind

免费开源的思维导图工具。桌面版和 Android 版可离线编辑，也可以连接自己的服务器，在浏览器、电脑和手机间同步。

[中文官网](https://getwmind.github.io/) · [English website](https://getwmind.github.io/en/) · [下载桌面版](#下载桌面版) · [下载 Android 版](#下载-android-版) · [快速部署](#部署) · [使用手册](./docs/10-用户使用手册.md) · [部署指南](./docs/07-部署与运维.md) · [开发文档](./docs/README.md)

## 选择版本

| | Web 版 | 桌面版 | Android 版 |
| --- | --- | --- | --- |
| 运行方式 | 浏览器访问自托管站点 | 独立应用，内置本地后端 | 手机、平板及折叠屏原生应用 |
| 数据 | 服务器数据库 | 本机 | 本机 |
| 断网 | 不可用 | 编辑、导入导出、模板可用 | 编辑、导入导出、模板可用 |
| 多端同步 | 直接访问服务器 | 登录后同步 | 登录后前台自动同步已绑定导图 |
| 账号 | 站点账号 | 本地使用不需登录 | 本地使用不需登录 |

同一张图在本机和云端都改过时，保留一侧会覆盖另一侧。不确定时先另存本机副本，再对照合并。

## 主要功能

- **最近导图**：在宫格和列表间切换，按标题查找，视图偏好保存在本机。用右键、长按或「⋯」打开单张导图的操作菜单。
- **导图编辑**：快捷键、拖拽、撤销重做与自动保存，支持概要、边界、联系线、备注、标签和附件。
- **布局与外观**：9 种树布局、流程图和气泡图、19 套内置配色和自定义主题，支持浅色 / 深色模式与中英文切换。
- **多画布与大纲**：一份文档管理多个画布，随时切换大纲视图，支持 ZEN 专注模式与模板复用。
- **导入与导出**：导入 XMind / FreeMind / Freeplane / MindManager / MindMup / 百度脑图 / Markdown / OPML，导出 JPEG / PNG / SVG / PDF / XMind / Markdown / OPML，也可保存为 `.wmind` 文档。
- **AI 生成**：组合文字、TXT/Markdown 等文本文件、Word、Excel、PDF 和图片生成可编辑导图，支持多文件拖拽上传；桌面端可离线配置本机 Provider。
- **链接分享**：设置有效期、访问密码、下载与备注权限，访客可缩放画布、折叠和展开节点。桌面端登录云端后同样管理服务器上的分享。
- **桌面端**：跟随系统语言、无系统标题栏、启动自动检查更新、快捷键速查；登录支持两步验证（动态码或恢复码），登录后「网站设置」直接读写服务器配置。
- **MCP**：桌面端与服务器都可开启 MCP 端点，让 Claude Desktop 等 AI 客户端直接查询、新建和修改导图（默认关闭，按密钥授权，客户端只操作自己的导图）。
- **私有部署与管理**：支持 SQLite / PostgreSQL、用户管理与双因素认证，提供本地目录 / S3 / WebDAV 备份恢复、定时备份、保留份数和可选去重。

PDF 导出为单页图片，文字不可选中。

AI 功能默认关闭，在「网站设置 → AI」配置 OpenAI 兼容 Provider 的 Base URL、API Key、Model 并启用；思考等级可选，默认不传。支持常见文本文件、`.docx`、`.xlsx`，图片与扫描 PDF 需要视觉模型；素材会发送给所配置的 Provider。详细说明见[使用手册](./docs/10-用户使用手册.md#ai-生成)。

## 下载桌面版

在 [桌面版 1.4.0](https://github.com/getwmind/wmind/releases/tag/desktop-v1.4.0) 下载对应安装包：

| 平台 | 安装包 |
| --- | --- |
| macOS（Apple Silicon / Intel） | `Wmind-<版本>-arm64.dmg` / `-amd64.dmg` |
| Windows（x64 / ARM64） | `Wmind-<版本>-windows-*.zip`（免安装）、`wmind-setup-<版本>-*.exe`（安装版） |
| Linux（x64 / ARM64） | `wmind_<版本>_amd64.deb` / `_arm64.deb`（Debian / Ubuntu），或 `wmind-<版本>-linux-*.tar.gz` + `install.sh`（其他发行版），Arch 另附 `PKGBUILD` |

Linux 版依赖系统 WebView：`sudo apt install libwebkit2gtk-4.1-0 libgtk-3-0`（.deb 会自行声明依赖）。

桌面端定期自动检查更新。有新版时，点右上角「升级」查看说明，确认后再下载安装。首次打开若被系统拦截（未签名分发），在「系统设置 → 隐私与安全性」里允许一次即可。

## 下载 Android 版

[Android 1.4.0](https://github.com/getwmind/wmind/releases/tag/mobile-v1.4.0) 支持 Android 7.0 及以上。按设备处理器选择 [ARM64](https://github.com/getwmind/wmind/releases/download/mobile-v1.4.0/Wmind-1.4.0-android-arm64-v8a.apk) 或 [ARMv7](https://github.com/getwmind/wmind/releases/download/mobile-v1.4.0/Wmind-1.4.0-android-armeabi-v7a.apk)，不确定时选 [通用 APK](https://github.com/getwmind/wmind/releases/download/mobile-v1.4.0/Wmind-1.4.0-android-release.apk)。安装前可核对 [SHA256SUMS](https://github.com/getwmind/wmind/releases/download/mobile-v1.4.0/SHA256SUMS)。

从旧版升级时请覆盖安装同签名的 APK，不要先卸载。仍使用旧仓地址的 Android 版本（包括原 1.3.3）可能无法发现迁移后的新版；有新版时请从[官网](https://getwmind.github.io/#mobile)或[新仓 Releases](https://github.com/getwmind/wmind/releases)下载并校验。迁移后的构建可在「设置 → 软件更新」检查新版。覆盖前请备份本机导图；如安装器报告签名不匹配，不要卸载正式应用。详见[移动端指南](./mobile/README.md)，本次不发布 iOS 安装包。

## 界面预览

### 导图编辑

![Wmind 编辑器：产品规划导图、配色面板与多画布](./docs/screenshots/editor.png)

### 链接分享

![Wmind 分享页：只读导图、画布切换与缩放控件](./docs/screenshots/share.png)

## 技术栈

| 模块 | 技术 |
| --- | --- |
| 后端 | Go 1.26 + Gin，模块化单体 |
| 桌面端 | Go 1.27 + [mygo](https://github.com/egoist/mygo)（系统 WebView 壳），内嵌同一套后端 |
| 移动端 | Expo + React Native + Skia |
| 前端 | React + TypeScript + Vite + Tailwind CSS v4，纯 SPA |
| 编辑器 | 自研 SVG 渲染与布局引擎 |
| 数据库 | SQLite（默认）/ PostgreSQL |
| 部署 | Docker Compose，支持 amd64 / arm64 |

目录结构：`backend/`（服务端）、`desktop/`（桌面客户端，嵌套 Go 模块）、`web/`（前端）、`mobile/`（移动客户端）。

## 快速开始

### 后端（本地开发，不需要 Docker）

默认使用 SQLite——数据库就是一个文件，**不需要启动任何数据库服务**。

```bash
cd backend
cp .env.example .env
# 填好 WMIND_JWT_SECRET（必须 ≥ 32 字节）：
#   openssl rand -base64 48
go run ./cmd/server
```

服务监听 `:8080`。验证：

```bash
curl -s http://localhost:8080/api/v1/health/ready
# {"data":{"checks":{},"status":"ok"},"requestId":"01J..."}
```

改用 PostgreSQL 只需两个环境变量，代码与其它配置完全不变：

```bash
WMIND_DB_DRIVER=postgres \
WMIND_DATABASE_URL='postgres://wmind:wmind@localhost:5432/wmind?sslmode=disable' \
go run ./cmd/server
```

### 前端（本地开发）

```bash
cd web
pnpm install
pnpm dev            # http://127.0.0.1:5173
```

Vite 开发服务器把 `/api` 代理到 `http://127.0.0.1:8080`，浏览器里是同源请求，不受 CORS 限制。

### 桌面端（本地开发）

```bash
node scripts/build-desktop.mjs                       # 构建本机平台的安装包
node scripts/build-desktop.mjs --package             # 打 macOS/Windows 四个平台的包
node scripts/build-desktop.mjs --skip-frontend       # 只重新编译 Go 侧
```

产物在 `desktop/build/`，用户下载的安装包会自动同步到 `release/`。桌面端需要 Go 1.27（mygo 的要求），与后端的 1.26 基线互不影响。

### 首次登录

`users` 表为空时，后端用 `WMIND_ADMIN_EMAIL` / `WMIND_ADMIN_PASSWORD` 创建第一个管理员（示例值 `admin@wmind.local` / `change-me-please`）。**登录后请立刻在「个人设置 → 修改密码」改掉**，生产环境不要沿用示例值。

管理员登录后侧栏会出现「管理概览 / 用户管理 / 网站设置」。一期没有自助找回密码：由管理员在「用户管理」里重置，新密码**只显示一次**。

### 部署

> 1.3.6、1.3.9 未完成统一发行；请使用 1.4.0 的正式安装包和镜像。

从 [服务端 v1.4.0](https://github.com/getwmind/wmind/releases/tag/v1.4.0) 下载并[校验部署包](./docs/07-部署与运维.md)，解压后进入包目录。首次部署设置独立密钥和管理员密码；升级前先验证数据库、上传文件和密钥备份，保留原有配置和数据卷，不要重建 `.env`。AI 会话、云端历史和第三方登录需要升级服务器。

```bash
cd deploy
cp .env.example .env          # 仅首次部署；确认沿用部署包中的镜像所有者和固定版本
docker compose pull           # 拉取发布镜像（私有包需先 docker login ghcr.io）
docker compose up -d --no-build # 默认 SQLite，两个容器
```

**镜像迁移说明：** 服务端 v1.3.3 已发布的 API/Web 镜像仍在 `ghcr.io/woliubang256`，请使用该版部署包或已验证的同版旧镜像。升级到 v1.4.0 时使用新版部署包中的编排，保留原项目名、卷和 `.env`，只更新经核对的镜像配置 `WMIND_IMAGE_OWNER=getwmind`、`WMIND_VERSION=v1.4.0`。用 `docker compose config --images` 检查 API 和 Web 都是同一固定版本。

需要 PostgreSQL 时换一套编排：

```bash
docker compose -f docker-compose.postgres.yml pull
docker compose -f docker-compose.postgres.yml up -d --no-build
```

> 本项目 SQLite 形态为单 API 实例，数据库卷必须使用本地存储；PostgreSQL 形态可扩展 API 实例。切换数据库驱动不会迁移现有数据。

## 开发与发布

版本发布、常用命令、目录结构、数据库方言与开发约定见[开发指南](./docs/development.md)。

## 许可

[MIT](./LICENSE)

## 社区

[Linux DO](https://linux.do/)

上一正式版下载：[v1.3.7](https://github.com/getwmind/wmind/releases/tag/v1.3.7) · [desktop-v1.3.7](https://github.com/getwmind/wmind/releases/tag/desktop-v1.3.7) · [mobile-v1.3.7](https://github.com/getwmind/wmind/releases/tag/mobile-v1.3.7)。
