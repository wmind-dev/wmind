# Agent Note: 第三方导图的只读打开与导入

Status: implemented

## Problem

从其他产品迁移时，先转成另一种格式再导入会重复丢失层级、备注及链接。桌面双击打开还要避免意外建图或改写原件。原来确认转换后预览立即关闭，但在保存完成前，队列轮询可能再次打开同一份文件。

## Decision

延续[导入框架](../architecture/2026-10-20-wmind-import-framework.md)和[桌面文件关联](2026-11-28-wmind-desktop-file-associations.md)，在同一注册表增加以下格式。网页和桌面文件选择、多选及拖放使用同一清单。桌面队列与打包配置同步声明新扩展名；macOS 只声明备用查看器，不抢占原应用，尤其是也用于 Objective-C++ 的 .mm。

| 格式 | 支持范围 |
| --- | --- |
| FreeMind / Freeplane .mm | map/node XML；文本、富文本标题、备注与详情、方向、折叠、网页链接、基础颜色和字体、节点箭头 |
| MindManager .mmap | ZIP 根目录的 Document.xml；OneTopic/SubTopics、XHTML 或纯文本备注、首个外链、部分字体颜色、方向和形状 |
| MindMup .mup | MapJS JSON：按有符号 rank 排序，区分旧版中心与 v3 虚拟根；额外中心保留为自由主题；备注、底色、折叠、节点联系 |
| 百度脑图 / KityMinder .km | 原生 JSON 的 root/data/children；备注、链接、标签、优先级、折叠、部分模板和字体颜色 |

仅提取已知字段，重新生成节点 ID，再映射跨节点联系；富文本按混合内容的原始顺序提取为纯文本，不执行 HTML 或加载资源。XML 不展开外部实体。ZIP 只增加固定结构文件名，沿用原有限额，拒绝长度自相矛盾的 stored 条目。文件无有效文本、结构损坏或解析超限时，整份失败，不创建空白或半张导图。

首次双击先只读预览，明确转换才创建可编辑的 Wmind 副本；已登记来源的文件仍按现有规则定位到副本。转换期间保持队列锁，成功、失败或取消均消费本次事件，不写回源文件。

## Alternatives considered

中转 OPML 不增加维护成本，适用更多产品，但要求另装原软件，且会再损失一次样式和联系。保留为未支持格式的回退方案。直接按扩展名把所有不认识的结构猜成树虽然打开率高，却可能产出缺失分支的假成功，故按实际结构校验，拒绝无法识别的输入。

## Consequences

专有布局、图片、附件、部分链接及标记不迁移；导入报告和桌面转换给出兼容性提示。本次不增加第三方格式导出，不承诺支持加密文件、旧版 .mmp、MindNode 包或亿图专有格式。这些文件可先在源应用解除密码或导出为 XMind / OPML。

- 外部校验样例（不入库）：[Freeplane 1.12.1](https://github.com/Coffee-Search/freemind-examples/blob/7123070/freeplane_examples.mm) 403 个节点、[MapJS 双中心及联系](https://github.com/mindmup/mapjs/blob/e30f8d8/examples/fixtures/link.js)、[KityMinder 官方示例](https://github.com/fex-team/kityminder-core/blob/7aabc8d/example.html) 11 个节点。MindManager 参照 [Freeplane 的转换定义](https://github.com/freeplane/freeplane/blob/f62b704/freeplane/src/editor/resources/xslt/mindmanager2mm.xsl)，使用原创匿名压缩样例验证，不代表已测所有厂商版本。
- 回归入口：web/src/editor/import/interchange.test.ts、web/e2e/import-mindmaps.mjs、desktop/internal/openfiles/associations_test.go。Chromium 验证前端和模拟桌面队列；安装包在各 OS 上的实际注册仍需发布前实机检查。
- 既有导入 Tab 与双语文案回归须覆盖全部 9 个后缀（7 个适配器）及 50 MiB 上限，不再只匹配 5 个后缀或旧三格式摘要。离线验证另用临时 SQLite 走四种格式的导入、重开、导出 XMind、重新导入，核对标题、子节点、备注以及适用的链接、标签和标记。此处验证 Wmind 自身的回读，不等于第三方客户端无损互转。
