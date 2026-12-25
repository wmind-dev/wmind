# Wmind 移动端打包

**默认只打 Android APK。** 分支、标签和普通手动构建均不会使用 macOS runner。iOS 为保留选项，仅仓库所有者手动勾选 `build_ios` 后才会额外运行 macOS 任务，可能消耗计费额度。

在 GitHub 的 **Actions → Mobile packages** 中打开对应提交的运行记录，下载 **Artifacts**。每个压缩包中都有 `SHA256SUMS`，解压后在对应目录执行 `sha256sum -c SHA256SUMS`（macOS 用 `shasum -a 256 -c SHA256SUMS`）。

| 文件 | 用途 |
| --- | --- |
| `Wmind-X.Y.Z-android-arm64-v8a.apk` | 支持 64 位 ARM 的安卓设备，优先选择 |
| `Wmind-X.Y.Z-android-armeabi-v7a.apk` | 仅支持 32 位 ARM 的安卓设备 |
| `Wmind-X.Y.Z-android-release.apk` | 包含上述两种架构。无法确认设备架构或使用旧版更新器时选此包 |
| `Wmind-X.Y.Z-ios-unsigned.ipa` | 仅手动选中 iOS 时生成的 iPhone/iPad 真机包，**未签名，不能直接安装**。须用自己的 Apple 签名身份、与应用 ID 匹配的描述文件和适用的设备授权重新签名，包含内嵌框架。 |

三个 Android 文件均为可独立安装的完整应用，不需要拼接。同一工作流先用双 ARM 过滤器构建通用包，移至独立临时目录，再通过 [Gradle ABI 拆分](https://developer.android.com/build/configure-apk-splits)构建两个单架构包。三者使用相同的应用 ID、版本、构建号和正式签名，附一份含三个条目的 `SHA256SUMS`。签名前检查实际原生架构，签名后再次比对元数据并逐一验签；任一文件缺失或不符则拒绝交付全部 APK。

`internal-unsigned-not-installable-*` 仅在 Android 构建和签名任务之间传递，保留 1 天，不是交付包。签名后的安装包首先上传为 Actions Artifact。只有正式移动标签的 push 才会启动独立的发布任务；分支与手动构建只上传 Artifact，不调用 EAS 或应用商店。

## 触发与版本

- 仓库 [wmind-dev/wmind](https://github.com/wmind-dev/wmind) 的移动工作流只接受新仓维护者 `wmind-dev` 发起或重跑的构建，不响应 PR。仓库所有者和运行操作者都按名称严格校验；若需委托其他发布者，先明确授权，再更新工作流的操作者门禁。集成期推送 `feat/mobile-native` 自动打包；稳定后可删除此分支触发及相应白名单，仅保留标签和手动触发。
- **版本跟随仓库根 `VERSION`。** `node scripts/release.mjs version` 核对主版本、根目录与 Web 的包元数据。标签须为 `mobile-v<根版本>`，Expo 动态配置、Android `versionName`、iOS `CFBundleShortVersionString` 和文件名中的版本均与主版本相同。移动打包不另存或回写版本。
- 两个平台使用相同的应用标识 `app.wmind.mobile`。Android `versionCode` 和 iOS `CFBundleVersion` 使用 `10000 + github.run_number`（`WMIND_BUILD_NUMBER`），防止新仓运行号重置导致降级。同一运行的重试沿用原号；需要更高构建号时请发起新运行。迁移或重建工作流前，先核对已发布的最大构建号，避免新安装包无法覆盖旧版本。迁移后的首个正式版尤其应核对其 versionCode 大于已安装的旧 APK，再上传 Release。迁移前的更新器仍可能只认旧仓的附件地址；可从新仓下载同签名的新包覆盖安装。
- [手动运行](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow)要求工作流已存在于仓库默认分支，可选择 `main`、上述集成分支或匹配的移动标签。移动端不改根 `VERSION`、`v*` 或 `desktop-v*` 的发布逻辑；手动选择移动标签也不会公开发布。

## Android 正式发布

维护者本人推送严格匹配根 VERSION 的 `mobile-vX.Y.Z` 标签后，发布任务仅在 Android 签名成功时启动，按该 task 的精确 Artifact ID 下载并重新核对三种 APK、SHA256SUMS、证书、包名、版本、构建号、对齐和 ABI。GitHub 标签必须已存在且指向本次构建提交；不会创建或改写标签。先上传到草稿，所有远端附件的大小和 SHA-256 均一致才转为正式发布；移动 Release 不标记 Latest。已有完整一致的发布可幂等通过，任何不同或多余资产、不完整正式发布、外部创建的草稿都拒绝自动覆盖。发布任务不读取签名密钥，只该任务具备仓库内容写权限。

补发旧标签时先核对可信的已成功 Actions 运行、带签名的归档摘要、构建号、提交和标签。解压验证后的四个文件到单独目录，再使用 `scripts/mobile/publish_android.py` 的 `--verify-only` 验证；经明确发布授权后，以仓库授权的临时 GH_TOKEN、同一版本/构建号、Android Build Tools 37.0.0、已有标签和原始提交执行发布脚本（不带 `--verify-only`）。不得为补发更换证书、重新打标或覆盖已有正式附件。

## Android 正式签名

在仓库 **Settings → Secrets and variables → Actions** 中配置四个 [Actions Secrets](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets)：

| 名称 | 内容 |
| --- | --- |
| `WMIND_ANDROID_KEYSTORE_BASE64` | PKCS#12 文件的完整单行 Base64，不能附带文件名或前缀 |
| `WMIND_ANDROID_STORE_PASSWORD` | 密钥库密码 |
| `WMIND_ANDROID_KEY_ALIAS` | `wmind-release` |
| `WMIND_ANDROID_KEY_PASSWORD` | 签名密钥密码 |

不要把密钥库、Base64 或密码提交到仓库。单独备份密钥库和密码，限制可修改工作流和推送受信分支、标签的人员；仓库级 Secrets 不会自动隔离其他有权使用它们的工作流。

构建任务只生成无签名 APK。独立签名任务不检出源码、不执行依赖安装或 Gradle；先核对应用 ID、版本、构建号、调试标志和 JS 包，再[对齐 APK](https://developer.android.com/tools/zipalign)。只有签名步骤读取上述 Secrets，临时密钥库在此步骤退出时删除。证书不匹配、Secret 缺失、APK 已签名或最终[验签](https://developer.android.com/tools/apksigner)失败时，不上传正式 APK。

使用 Android SDK 的 `apksigner verify --verbose --print-certs Wmind-X.Y.Z-android-release.apk` 核对仅有一个签名者，首发证书 SHA-256：

```text
e72412c2630a4c1482e527e0c510085f27f9acdf7d3db538a9613e7ac8ae9dfa
```

**更新版本请继续使用原证书。** 只修改保管密码时，替换密钥库及对应 Secrets，保留原指纹。直接改用新证书默认不能覆盖安装旧版本；确需换证时，先确定 Android 签名迁移或新安装策略，再经审核同步更新 Secrets、工作流的 `CERT_SHA256`、别名校验及本文指纹，验证升级路径。不要因构建失败取消指纹校验。

## 验收

本地使用 Node.js 24、Python 3，从仓库根目录运行 `python3 -B scripts/mobile/test_packages.py` 和 `python3 -B scripts/mobile/test_publish_android.py`。测试使用模拟工具和临时文件，不需要密钥。安装 [actionlint](https://github.com/rhysd/actionlint) 后可执行 `actionlint .github/workflows/mobile-build.yml`。

真实构建使用 Node.js 24 和 [Expo Prebuild](https://docs.expo.dev/workflow/continuous-native-generation/) 生成临时工程。Android 用 JDK 17、Gradle 和 Build Tools 37.0.0；iOS 使用 macOS 26、CocoaPods 和 Xcode，以 `Release`、`iphoneos` 和 `arm64` 构建并禁用签名。在副本中去除预编译框架残留签名，校验平台、可执行权限与 JS 包，按 `Payload/Wmind.app` 封装。最终仍需 Android 真机安装、旧版升级，以及 iOS 自签后真机启动验收。
