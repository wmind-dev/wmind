# Agent Note: Wmind 移动端触控编辑

Status: implemented

## Problem

原生版已有跨端文档与布局，但是画布上看得见的内容在手机上无法编辑。直接把单个选中 ID 换成数组会让概要、混合选区或失效目标误改中心主题。

## Decision

沿用[离线编辑器](../../implemented/architecture/2026-12-13-wmind-mobile-offline.md)和[附加内容模型](../../implemented/architecture/2026-10-23-wmind-topic-content-model.md)，将操作拆成原生触控面板，编辑状态只走共享命令和历史。系统外观只影响编辑器外壳，不修改用户的导图主题。保留画布上同级、子主题两个独立操作；批量动作须验证完整选区，单值编辑不隐式选择首项。

## Alternatives considered

桌面 WebView 能立即复用现有工具栏，但鼠标悬停和多级菜单不适合拇指操作，且会引入第二个手势和历史状态源。独立移动端模型容易裁剪，不过旧文档的扩展、附件和概要双位置存储容易在多端往返中丢失。

## Consequences

原生外壳、格式与画布形状面板复用中英文词条。Skia 按共享布局绘制文字装饰与线条，不修改原始内容。代价是原生字体回退不完全等同桌面，字形、触控和内存仍需真机验证。
