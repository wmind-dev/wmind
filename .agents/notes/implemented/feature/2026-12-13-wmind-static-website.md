# Agent Note: 产品介绍页与桌面安装包入口

Status: implemented

## Problem

GitHub Pages 能托管产品介绍，但不运行 Wmind 后端。项目子路径、本地文件和禁用脚本的环境都需要看到功能与下载入口。仓库有 Web 和桌面两个发布系列，GitHub 标记的最新版本不是桌面安装包。

## Decision

- `website/public/` 是独立的静态站点。HTML 包含功能、相对路径资源和安装包直链；布局与配色示例由 CSS 和原生单选组控制。真实截图以原尺寸无损转码，Logo 从 docs 原图缩小，站点不依赖应用的构建、路由和账户。与[主应用 SPA 提案](../../proposed/architecture/2026-10-16-wmind-spa-vs-ssr.md)讨论的静态页边界一致。
- 沿用[现有双发布链路](../process/2026-10-24-wmind-tag-release.md)。HTML 保留核实过的正式桌面版及其十个安装包直链，HTTPS 下只查询公开 Releases 列表。只有更高的正式 `desktop-vX.Y.Z` 在本仓库完整提供这十个非空、已上传的安装包时才整组升级。候选地址由固定仓库和文件名规则生成，并与附件 URL 严格比对，不直接采用任意响应链接。
- `website/pages.yml.example` 仅为手动运行模板，不在工作流目录内。网站不改变现有发布规则，不自动启用 Pages，部署范围只有静态目录。

## Alternatives considered

- 把介绍页放入 Web 应用可以复用主题与路由，但分发单页需要构建整套应用，且 GitHub Pages 不提供应用接口。
- 固定使用 `releases/latest` 能自动跟随发布，但桌面端发布使用 `--latest=false`，用户会到 Web 发布页。
- 只通过 API 渲染下载表不必维护固定链接，但脚本被禁用或接口限流会让全部下载入口消失。

## Consequences

下载区无需等待网络即可使用，且不会拼接一个不存在的“最新版”。HTTPS 浏览器会向 GitHub 请求公开发布记录；网络失败、最近 20 条发布没有更新的完整桌面版、或文件名规则改变时，回退版本可能落后。页面明确显示版本并保留所有发布的入口。维护者要随命名规则调整回退链接和测试；部署步骤见官网目录的 README。

## Verification

- `node --test website/site.test.mjs` 覆盖静态资源、锚点、仓库文档、无脚本直链、数值版本排序、发布系列隔离、缺失或未上传资产、外部 URL、异常响应和离线降级。
- 在本地 `/wmind/` 子路径检查桌面和 320、390、520、710、820、1024 像素宽的布局；验证三种示例布局、三套配色、下载跳转和两张原尺寸截图。十个包名来自 GitHub 上公开的 desktop-v1.2.0 附件列表。未下载二进制、未执行部署工作流。
