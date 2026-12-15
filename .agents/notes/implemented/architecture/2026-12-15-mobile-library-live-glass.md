# Agent Note: 移动文件库限定范围实时玻璃

Status: implemented

## Problem

Android 1.3.7 右侧胶囊看似折射，但实际只读取固定的卡片色和品牌装饰弧；后方滚动内容变化时光学结果不变。全窗位图方案会复制不相关输入及图面、遇到 Skia/WebView 时可能失败，并提高渲染成本。

## Decision

按 [Apple Materials](https://developer.apple.com/design/human-interface-guidelines/materials) 限定导航和操作材质。iOS 26+ 经 SDK 58 官方 Expo GlassEffect 58.0.6 使用系统玻璃；软边仍由系统模糊和渐隐遮罩处理。Android 13+ 用 expo-android-glass-view 2.2.1 显式命名源，只包含 Wmind 自有缩小的 RenderNode 卡片投影，不能直接包住 FlatList。按实际画面位置计算取样区域，并且只读取显式标记的卡片背景、预览区底色与标题摘要文字。Skia、SurfaceView、TextureView、WebView、编辑输入、按钮及嵌套玻璃不进入投影。命名源和透镜是兄弟，二者之间的不透明兄弟层仅遮住未处理的原投影，不参与采样。不转位图、不读取系统屏幕、不落盘、不上传。

32ms 节流，最后一个变动仍补采；静止时不持续主动失效。每个局部记录最多 65,536 像素和 128 个节点，离窗丢弃显示列表，窗口隐藏或进入省电后不继续记录。Android 31/32 用第一方局部模糊；2.2.1 在 SDK 37.2+ 会自动转用平台全局背景而无法固定命名来源，因此改走相同局部模糊。早期 API、低内存、省电启动、系统高对比度或原生模块缺失时使用主题控制层。编辑器 Android 无取样来源，不假装折射；浮动动作仍用既有 UI 线程手势、取消与返回逻辑。替代旧[固定纹理试验](2026-12-13-wmind-mobile-appearance.md)。

胶囊使用 2.2.1 的纯 AGSL 折射路径（`blurRadius={0}`），去掉上游中间模糊节点与额外采样边界；顶部软边与旧 API 局部模糊不变。SwiftShader AVD 在滚动时曾导致宿主退出，尚未确认具体原因；保留实机与其他后端的动态像素门禁。第一方投影仍使用节流缓存，避免每个上游绘制帧重新遍历卡片。 AVD 构建先保留相同版本和仓库；仅对已知的 Foojay 1.0.0 解析失败探测官方地址、有限重试，编译错误或访问限制原样失败。 签名前的独立 ARM 编译复用同一策略；读取签名凭据的作业不执行 Gradle 或仓库脚本。 两个阶段共用同一个无窗口 Lavapipe 启动器；先确认 API 35 客体完成启动并报告图形渲染器，再编译 APK，避免 GUI 版本查询调用 PulseAudio。 Android 暗色折射增加镜片内着色、不增加遮罩：旧 AVD 合成白底经镜片后，白图标对比实测约 1.97:1；新门禁检查真实像素至少 3:1，且仍须在滚动中通过动态 ROI。明色、软边、旧系统降级与 iOS 不变。

## Alternatives considered

直接把整个 FlatList 作为命名源能更完整地重现画面，但会包含搜索输入、操作与原生 GPU 缩略视图；全 root 位图方案会扩大采样且带来 GPU 读回风险。JitPack 的 QWEA0 RN 桥支持活动背景和 JNI，但引入预编译库、ARM 之外的验证限制及逐帧重采样，不作为本次依赖。保留原固定品牌纹理成本最低，但无法反映用户实际滚过胶囊的卡片。

## Consequences

边缘映射、模糊和折射只能针对画面中允许投影的底色与文字，而不会复制缩略图内容；布景与处理边界永远独立于文字操作。包使用 npm 完整性锁；Android 2.2.1 的源码提交 9667477ef0a1d8804c1484d4ea122c1bfda12ab1 npm 发布包无预编译 JNI/AAR/JAR、无 preinstall/install/postinstall，源码准备脚本只用于上游开发与打包，不从 Git 安装；Gradle 依赖已存在的 React Android。上游 Apache-2.0 与 MIT shader 许可随应用保留；更新前须重新检查命名捕获、自动平台路径和许可证。

设备验收：Android 35 AVD 以离线高对比卡片截图，固定胶囊几何测 `compare_glass.mjs` ROI 随滑动是否有变化，用 `EXPO_PUBLIC_LIBRARY_GLASS=0` 对照静态控件并观察 FAB、前后台、转屏、深浅主题和掉帧；ARM64、ARMv7 用正式 Gradle ABI 任务验证原生构建，iOS 26 验证实际系统玻璃。TypeScript、Metro、Expo 自动链接不能替代设备截图或 GPU 帧时。

离线设备测试补充：AI 输入框的单行、自然换行变高、到达四行上限、到达上限后仍可输入分开，以两次稳定的原生控件高度和准确文本同时验证；不能把中间布局的首次增长等作上限。仅收集三个合成输入区控件的原始边界、焦点和已知测试文本，不保留整棵界面树或设置输入。
