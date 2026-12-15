# Agent Note: 移动编辑器材质分层

Status: implemented

## Problem

移动编辑画布、编辑控件与面板缺少层级。画布不能作为动态材质的录制来源，编辑命令、手势与焦点也不能因材质切换而重建。

## Decision

按 [Apple Materials](https://developer.apple.com/design/human-interface-guidelines/materials) 将材质限于页头、画布视图控制和底部单一命令坞。iOS 26+ 用与[文件库](2026-12-15-mobile-library-live-glass.md)相同的官方 Expo GlassEffect 系统材质，旧版保持主题材质；Android 编辑视图使用单层主题材质，不假装已折射文档。无模块及系统不透明偏好使用主题替代；材质不接收点击或辅助焦点。确认框使用单层实色以免与底层面板重复采样，关闭与焦点逻辑不变。

## Alternatives considered

采样整个画布可获得更强的视觉折射，但会给缩放、绘制与手势竞争 GPU 并把内容复制到另一个材质层。重写编辑菜单能引入新的过渡，但会改变未请求的操作和导航。

## Consequences

画布保持原生，未修改存储和导出。设备验证需覆盖浅深、减少透明度、大字、长标题、导图缩放、撤销、选中命令、编辑输入与确认取消；无设备时只报告可运行的软件检查。
