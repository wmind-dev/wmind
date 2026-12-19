# 开发与发布

本地启动与部署入口见[项目 README](../README.md#快速开始)，完整设计文档见[文档索引](./README.md)。以下命令默认在仓库根目录执行。

## 版本与发布

正式版本以根目录 [VERSION](../VERSION) 为准，个人设置入口右侧显示正在运行的后端版本；直接 `go run` 的开发服务显示 `dev`。部署用发行包中的固定版本和镜像所有者。旧版 v1.3.3 保留已发布的 `ghcr.io/woliubang256` 镜像，v1.3.4–v1.4.0 发行保留在 `ghcr.io/getwmind`；新发行在 `ghcr.io/wmind-dev` 发布，不假定旧镜像随仓库迁移。源码本地构建可运行 `WMIND_IMAGE_OWNER=wmind-dev WMIND_VERSION=dev docker compose up -d --build`，避免覆盖正式本机镜像标签。

[静态官网](../website/README.md)部署自独立根站点仓库 `wmind-dev/wmind-dev.github.io`，该仓库只包含经过校验的公开静态文件。本仓 Pages 相关工作流只跑校验，不再部署项目路径。普通提交和 PR 不触发正式版本发布。Web 应用与服务端由 `vX.Y.Z` 标签执行完整校验，发布页包含按版本整理的更新日志、Linux amd64/arm64 部署压缩包、SHA256SUMS，以及对应的 GHCR API/Web 多架构镜像。压缩包只包含二进制、静态前端、示例配置与部署脚本，使用方式见包内 RELEASE.md；解压前可执行 `sha256sum -c SHA256SUMS` 校验。

桌面端由独立的 `desktop-vX.Y.Z` 标签触发 Desktop release，生成三端安装包、更新归档与六个平台的签名更新清单。`v*` 工作流中的 Desktop client 作业只构建验证，上传到 Actions 的 artifact 不会更新桌面下载页或应用内更新。涉及桌面功能的发布需要两条工作流都成功；先同步 `desktop/mygo.json` 的版本和 `desktop/CHANGELOG.md`，再将两个标签指向同一版本代码提交。补发漏掉的桌面版时沿用已发布版本与代码提交，不重复升版。

Android 由 `mobile-vX.Y.Z` 标签触发签名构建，**只上传 Actions 产物，不自动创建 Release**。标签不会触发 iOS；只有手动运行且明确选择 `build_ios` 才构建 iOS。详见[移动端构建指南](./mobile-build.md)。

下例用于下一次明确获准发布的版本，已发布的标签不重复执行。若版本已经调整，不再执行 `version:next`。

```bash
npm run version:next          # 同步 VERSION 和两个 package.json，不自动提交或打标签
tag=$(node scripts/release.mjs version)
npm run version:check -- "$tag"
# 整理桌面版本与两份日志后校验输出：
node scripts/release.mjs changelog "$tag" release/CHANGELOG.md
npm run test:release
# 版本提交已在远端 main 且已通过检查时，三个标签指向同一提交：
sha=$(git log -1 --format=%H -- VERSION)
git merge-base --is-ancestor "$sha" origin/main
git tag -a "$tag" "$sha" -m "Wmind $tag"
git tag -a "desktop-$tag" "$sha" -m "Wmind 桌面版 $tag"
git tag -a "mobile-$tag" "$sha" -m "Wmind Android $tag"
git push --atomic origin "refs/tags/$tag" "refs/tags/desktop-$tag" "refs/tags/mobile-$tag"
```

下载已签名的 Android 产物，核对包名、版本、三份 APK 的签名证书、架构和 `SHA256SUMS`，迁移后尤其要核实 versionCode 大于已发布包。在对应 `mobile-vX.Y.Z` 创建正式发布，上传两个 ARM 分包、通用包和 `SHA256SUMS`，不要将其设为 Latest。核实三端公开附件后再单独提交官网中英文页面的版本和回退下载链接；请勿提前把尚未发布的地址部署到 Pages。

版本按十进制进位：`1.0.8 → 1.0.9 → 1.1.0`，`1.9.9 → 2.0.0`。只有所有校验、压缩包和镜像都成功后才创建正式 Release；失败时修复问题并跟进流水线，不把仅创建标签当成已发布。

### 更新日志整理

每个版本维护 `changelogs/vX.Y.Z.md`，格式参见 [v1.0.0](../changelogs/v1.0.0.md)。标题为 `# vX.Y.Z`，仅使用「新增功能 / 问题修复 / 性能改进」二级标题，条目用单行 `- 文案`，无内容的分类不写。

发布前结合提交历史和实际代码，按功能归并多次实现与修复，改写为最终用户可见效果。文档、测试、CI、构建、维护和已被替代的中间方案不进入正式日志，不附提交哈希。首发概括完整已交付能力；新版本只写相对前一版的增量；同版本重发更新同一份完整摘要，不追加本轮提交。

CI 在依赖安装和构建前校验整理稿；缺稿、版本错误、未知或空分类、完全重复的条目、占位和原样提交记录会阻止发布，不回退到 Git 历史，也不调用站点 AI。语义重复和描述准确性仍须发布前审阅，脚本校验不能替代整理。发布页、日志附件和包内 CHANGELOG.md 共用生成结果，打包前还会拒绝过期日志。

仅调整现有 Release 页面正文时，不移动版本标签或替换附件；旧包内日志保持原样，待下次正式发布再统一更新，避免破坏已发布校验和。

### 仓库迁移的兼容性

源码和下载入口使用 [wmind-dev/wmind](https://github.com/wmind-dev/wmind)，官网使用 [wmind-dev.github.io](https://wmind-dev.github.io/)。现有本机克隆可主动更换地址：

```bash
git remote set-url origin https://github.com/wmind-dev/wmind.git
```

保留旧仓的 GitHub 重定向，不在旧命名空间重建同名仓库。Go 的包导入路径及链接时版本符号保留原前缀；它们不是联网下载地址。也不要为迁移更换 app ID、APK 签名、桌面更新公钥或修改已发布附件。Android 旧版如果不能自动识别新地址，用新仓的未来同签名正式包覆盖安装，不卸载；桌面旧版无法更新时亦从新仓下载对应安装包。

## 常用命令

```bash
make help            # 列出全部命令
make dev-backend     # 本地启动后端
make dev-frontend    # 本地启动前端
make test            # 后端全部测试（SQLite，不需要 Docker）
make test-frontend   # 前端类型检查 + 单测 + 生产构建
make lint            # go vet + gofmt
make verify-notes    # 校验架构决策笔记
make verify-dialect  # 迁移 parity + 方言分层检查
```

桌面客户端（与 Web 并行交付，见 [11-桌面客户端设计](./11-桌面客户端设计.md)）：

```bash
make build-desktop                              # 构建前端 + 嵌入 + 编译桌面二进制
node scripts/build-desktop.mjs --skip-frontend   # 只重新编译 Go 侧
node scripts/build-desktop.mjs --package         # 额外产出安装包（.app/.dmg、NSIS、.deb）
npm run test:desktop                            # 桌面模块测试（本地库 + 令牌 + 内层服务）
```

冒烟测试请把数据目录指到临时路径，别碰真实数据：

```bash
WMIND_DESKTOP_DATA_DIR=/tmp/wmind-smoke WMIND_DESKTOP_ROUTE=/maps/<uid> \
  desktop/build/darwin-arm64/wmind.app/Contents/MacOS/wmind
```

桌面模块是嵌套 Go 模块 `desktop`（要求 Go 1.27.3，mygo 的约束），
后端服务仍是 Go 1.26.10，两者互不影响。`desktop/frontend-dist/`
不进版本库：默认构建嵌的是占位页，只有带 `-tags desktopfrontend` 的正式
构建才嵌入真实前端产物。

界面验收（需要后端与前端都起着，见 [`web/e2e/README.md`](../web/e2e/README.md)）：

```bash
cd web && npm run e2e
```

## 目录结构

```text
wmind/
├── backend/                  Go 后端（模块 github.com/woliubang256/wmind/backend）
│   ├── cmd/server/           入口：装配依赖、启动、优雅退出
│   ├── internal/
│   │   ├── config/           配置加载与校验
│   │   ├── httpapi/          路由、中间件、统一响应信封
│   │   ├── handler/          请求解析与响应组装（不含业务规则）
│   │   ├── service/          业务规则与事务边界（方言无关）
│   │   ├── repository/       postgres/ 与 sqlite/ 两套方言实现
│   │   ├── domain/           领域模型与仓储接口（方言无关）
│   │   ├── docmodel/         .wmind 文档模型
│   │   ├── convert/          导入导出适配器
│   │   └── pkg/              apperr / logger / id / reqid 等通用件
│   └── db/                   两套迁移集、sqlc 配置与查询
├── desktop/                  桌面客户端（嵌套 Go 模块，模块路径 .../backend/desktop）
│   ├── main.go               入口：mygo 窗口 + 本机后端 + 内层 HTTP 服务
│   ├── internal/             localserver / localmode / syncengine / syncstate / cloud / deskapi
│   └── resources/            图标与 DMG 背景图
├── web/                      React 前端（Vite + TypeScript + Tailwind v4，自建 UI 组件）
│   └── e2e/                  界面验收脚本，见 e2e/README.md
├── deploy/                   Compose、Dockerfile、Nginx 配置
├── docs/                     需求、架构、接口、部署文档
└── .agents/                  架构决策笔记与校验脚本
```

## 两个数据库方言

由 `WMIND_DB_DRIVER` 选择（`sqlite` 默认 / `postgres`）。**业务代码对两者完全无感**——
service 与 handler 层只依赖 `domain` 中的接口，唯一的方言分叉在 `cmd/server` 的装配处，
由静态检查兜底。详见 [09-技术决策记录](./09-技术决策记录.md) 的 ADR-015。

两条容易踩的边界：

- **SQLite 只能单实例运行**，且数据库文件必须放在本地块设备卷上（不支持 NFS / 云盘）。
- **切换驱动不会搬运数据**。改 `WMIND_DB_DRIVER` 只是换了连接目标，既有数据仍留在原库；
  跨方言迁移需逐图导出 `.wmind` 手工完成，工具在二期。

## 开发约定

- 提交信息遵循 Conventional Commits，冒号后用中文一句话说明，如 `feat(editor): 支持拖拽调整分支顺序`。
- 非平凡改动（行为、架构、跨文件契约、工具链、测试策略、落盘格式）必须同批提交一篇
  架构决策笔记到 `.agents/notes/`，规则见 [`.agents/skills/write-notes-like-deepseek/SKILL.md`](../.agents/skills/write-notes-like-deepseek/SKILL.md)。
- 提交前跑 `make verify-notes` 与 `make test`。
