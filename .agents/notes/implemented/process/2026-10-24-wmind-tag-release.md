# Agent Note: 由版本标签触发完整验证与发布

Status: implemented

## Problem

现有 CI 在每次 push 和 PR 运行完整验证，但没有自动生成 Release、部署压缩包或可拉取的镜像。版本标签、二进制内的版本和容器标签可能分别变化，部署者无法从发布页确认产物对应的源码。

## Decision

正文中 Conventional Commit 更新日志的内容来源由[按版本整理的用户说明](2026-10-25-wmind-curated-release-notes.md)取代，并在依赖安装前校验稿件；以下保留原编排决定，tag 触发、完整检查、镜像晋升和最后创建 Release 的约束不变。

网站与服务端发布流水线仅由 `v*` 标签触发，保留原有数据库、前端、字体、配色和笔记检查。根 `VERSION` 是版本来源，两个 package 版本与其同步；`scripts/release.mjs check` 先验证标签一致性并运行发布工具测试，再经 `changelog` 和 `package` 生成更新日志、交叉编译 Linux amd64/arm64 服务并打包前端和部署文件。API/Web 构建仅推送 GHCR 的固定版本标签；两镜像均成功后再用 `buildx imagetools create` 将同标签镜像晋升为各自 `latest`，最后才创建或更新正式 Release，附上 Conventional Commit 更新日志、双架构部署包和 SHA256SUMS。

Go 和 Node 构建阶段固定为 BUILDPLATFORM，Go 通过 TARGETOS/TARGETARCH 交叉编译；仅 API 最终 Alpine 初始化需要目标平台模拟，避免在 QEMU 中编译 Go 或前端。Docker 构建参数 VERSION 写入后端 config.Version。Compose 默认使用 GHCR 镜像并保留本地 build 配置。

桌面交付另由 `desktop-vX.Y.Z` 触发 `.github/workflows/desktop-release.yml`：Ubuntu 构建 Windows/Linux 双架构安装包，macOS 构建 Apple Silicon/Intel 应用与 DMG，全部成功后汇总到独立公开 Release。`v*` 中的 Desktop client 只构建验证，不发布桌面安装包或自动更新清单。包含桌面改动的版本须同步 VERSION、两个 package.json、`desktop/mygo.json` 与桌面更新日志，并发布指向同一版本代码提交的两种标签；两个工作流都成功，且六个平台签名更新清单与安装包公开可用，才算完整交付。漏发桌面标签时补发同版本，不移动已经发布的网站标签，也不重复升版。

mygo 每个平台最多生成一个增量包。桌面发布汇总时取低于本次版本的最高正式 `desktop-v*` 版本，只保留来自该版本且附件齐全的增量项，防止 mygo 回退到较旧的平台清单。较旧客户端、上一版缺包及同版本重打包没有合适基线时继续下载签名全量归档。增量和全量的签名均针对各自文件，清单过滤保留各文件原签名。

API 镜像在切换到 UID/GID 10001 前创建 `/data/uploads` 并递归设置 `/data` 属主。SQLite 挂载整个 `/data`，PostgreSQL 仅挂载 `/data/uploads`；两种全新命名卷均必须从镜像中的非 root 属主初始化，否则 PostgreSQL 的上传卷会被 Docker 以 root 目录创建，运行进程无法写入。

固定镜像发布后、`latest` 晋升前有两道真实 Docker 冒烟：API 默认用户将全新命名卷挂到 PostgreSQL 使用的 `/data/uploads` 并写入/删除探针；API/Web 都完成后用临时 SQLite Compose 验证启动、Nginx API 代理、运行版本及上传文件的 200/缺失 404。命名卷和项目名包含 CI run ID/attempt，HTTP 端口随机分配，显式使用 `/dev/null` 环境文件和 CI 假密钥，EXIT trap 只清理本轮资源，不读取真实部署配置。

根目录作为构建上下文，因此 `.dockerignore` 位于根目录；放在 `deploy/` 不生效。构建上下文排除本地配置、依赖、运行数据和刚生成的 `release/` 压缩包，避免把私有配置发给构建器或重复传输部署包。

## Related notes

- [版本来源与部署包](2026-10-24-wmind-release-version-source.md) 负责版本同步、更新日志区间和打包白名单；本篇负责触发、质量闸门、镜像与最终 Release 的编排。
- [用户版发布日志](2026-10-25-wmind-curated-release-notes.md) 部分取代：发布页、日志附件和部署包共用经过前置校验的版本整理稿，不再直接展示提交清单。
- [M0 CI 闸门](2026-10-17-wmind-m0-ci-gates.md) 部分重叠：保留检查内容和本机无 Docker 的边界；新方案取代每次 push/PR 触发的决定，不改写旧理由。
- [工具链版本基线](2026-10-16-wmind-m0-toolchain-baseline.md) 部分重叠：沿用 Go/Node/pnpm 版本配置。
- [备份恢复](../architecture/2026-10-21-wmind-backup-restore.md) 仅涉及部署包中既有脚本，不改变备份恢复行为。

## Alternatives considered

- **继续对每次 push/PR 运行并另加发布流程**：日常反馈更快，发布无需改变检查习惯；用户明确要求仅 tag 运行，因此完整检查移到标签触发的同一条流水线。
- **仅发布 amd64 镜像**：最省构建时间，也不需要 QEMU；但 arm64 服务二进制已有交叉编译产物，镜像不支持会让常见 ARM 设备无法按同一 Compose 部署。构建阶段原生执行，仅模拟轻量运行时步骤，保留双架构。
- **镜像发布前先建立正式 Release**：下载入口更早可见；镜像失败会留下缺少配套产物的正式版本，因此所有验证、压缩包与镜像成功后才发布。
- **各镜像构建时同时推送固定标签和 `latest`**：一次配置即可完成全部标签，无需额外晋升步骤；但 Web 构建失败时 API 的 `latest` 已更新，部署者会拉到不配套的版本，因此两个固定镜像都完成后才开始晋升。
- **桌面只设置 mygo 的增量数量为 1**：配置最少，正常发布时会从上一版生成补丁。特定平台缺少上一版清单或重打当前版本时，mygo 还可能使用更早的基线，因此汇总时以正式桌面版本复核补丁。
- **桌面全部使用签名全量包**：省去 GitHub 基线查询和增量生成，所有升级都走同一文件。相邻版本仍有减少下载量的需求，保留符合条件的增量包。

## Verification

- Workflow 不由分支 push 或 PR 触发，标签检验在构建发布之前。
- 保留原有质量闸门；版本参数传到二进制和 Docker 构建。
- 两个架构的压缩包与校验和、两个多架构镜像和更新日志对应同一标签。
- 本机 `actionlint` 通过；Ruby YAML 静态解析确认 tag 触发、完整历史、发布顺序及两套 Compose 镜像/版本参数。Docker 构建、Compose 运行语义和 registry 发布由 CI 验证。
- `scripts/release-workflow.test.mjs` 先复现构建阶段提前更新 `latest` 的缺陷，再验证两个固定镜像、统一晋升和正式 Release 的先后顺序；修复后通过。
- 上传卷镜像契约先复现缺少 `/data/uploads` 挂载点的问题，再验证预建、递归属主和默认 UID/GID 的顺序；修复后通过。
- 桌面发布核对独立工作流触发和 packages/dmg/publish 作业；公开 Release 必须包含 Windows/Linux/macOS 各双架构安装与更新资产，更新清单版本、归档文件名和签名须与本次版本及已安装客户端公钥一致。
- `npm run test:release` 检查桌面增量数量、发布步骤顺序，以及上一正式版、跨版、同版本重打包和无可用补丁时的清单与附件。
- Workflow 契约覆盖卷/整栈冒烟在固定镜像之后、晋升之前的顺序及隔离清理；本机只运行契约与 actionlint，真实挂卷权限、Nginx 代理和运行版本由发布 CI 的 Docker 冒烟验证。

## Consequences

GHCR 的首次包权限和仓库关联由 GitHub 校验；任何推送失败都阻止正式 Release。两个 `latest` 无法原子切换，晋升第二个失败时仍可能暂时不一致，但不会在另一镜像尚未构建时就提前切换；重跑同一标签补齐产物。部署包固定版本标签，不依赖 `latest`。私有仓库的镜像初始可能私有，部署者须具备拉取权限。发布流水线不在每次提交运行，因此开发提交需继续执行相关本地验证。原生构建阶段避免 QEMU 中运行编译器，仍付出双架构运行时层构建和两个镜像推送的时间。

## 组织仓库迁移

公开源码、Release、桌面与 Android 内置更新统一使用 `getwmind/wmind`；三个标签系列、应用标识、更新公钥及 APK 证书不变。Android 仍只认固定仓库、标签、ABI 文件名和同版 SHA256SUMS，不能为旧二进制放宽来源规则。迁移前安装的 Android 1.3.3 仍硬编码旧仓；若新发布 API 返回组织路径，旧客户端会忽略。首次可用迁移后新版须提供手动同签覆盖升级说明，核对 versionCode 高于旧 APK，勿卸载。桌面旧更新地址依赖 GitHub 重定向和原签名，无自动更新时同样从新仓签名资产手动升级。

保留 Go 模块入口和 ldflags 符号的旧导入前缀：这是本地构建的类型与链接身份，不是发布地址；桌面模块在后端前缀下才能引用 internal 包。迁移它会同时改多个包与版本注入点，不能为清理文本而扩大变更。组织名不等于操作人：Android 原发布操作者仍显式限制为原维护者本人，包括重跑触发人；不因为进入组织而让所有有写权限的账号使用发行签名。

新发行工作流向 `ghcr.io/getwmind` 发布，源码 Compose 可显式选镜像所有者。源码部署示例同时固定根 VERSION 对应的标签及新组织命名空间；已有 1.3.3 部署包与镜像标签独立于仓库转移；未核验两个组织命名空间下的镜像前不改在运行的部署、不重发旧标签。从新官网输出根域名入口；主仓不跨仓写，组织 Pages 仓可使用自己的令牌只读获取公开源码、运行检查并部署静态目录。
