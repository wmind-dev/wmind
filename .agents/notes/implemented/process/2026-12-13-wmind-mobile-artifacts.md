# Agent Note: 移动端独立打包和 Android 隔离签名

Status: implemented

## Problem

移动端当前只需自动交付正式签名 APK，需保留以后手动生成未签名 IPA 的能力，不能默认消耗 macOS runner。Expo Android 默认模板会在 Release 使用调试证书，iOS 模拟器应用即使压成 IPA 也不能用于真机。安装依赖和原生构建会运行第三方代码，不应把正式凭据传给这些步骤。

## Decision

由原仓库所有者在指定集成分支、移动标签或受限手动构建中触发。移动版沿用根 VERSION，不另存或回写版本。复用 scripts/release.mjs 校验版本来源，以同一值核对移动标签、Expo 动态配置、原生包元数据和产物文件名。Android versionCode 和 iOS 构建号用同一工作流递增的 github.run_number，同一运行的重试不分配新号。先运行类型检查及测试，再打包 Android。分支、标签和默认手动构建只用 Linux；仅仓库所有者手动选中 build_ios 时才能额外启动 macOS。Android 去掉生成模板的 Release 调试签名，仅在无源码、无构建缓存的独立 runner 上短暂解码 PKCS#12，签名前后校验固定公开证书指纹，不允许调试或无密钥降级。iOS 用真机 SDK 禁用签名并检查架构、内嵌库签名、描述文件、JS 包和可执行权限。打包流程只上传对应安装包和校验和，公开发布另行验签确认，具体配置见[移动端打包](../../../../docs/mobile-build.md)。

与[标签发布](2026-10-24-wmind-tag-release.md)、[发布版本来源](2026-10-24-wmind-release-version-source.md)部分重叠：复用主版本和版本一致性规则，保留独立 mobile-v 标签和产物流程，不影响 Web 或桌面构建或发布。

## Alternatives considered

- 独立移动版本允许平台自行迭代，但需额外维护版本文件，产物也无法一眼对应主版本。
- 托管构建和签名可减少原生工具配置，但需要额外账号和另一处密钥托管。
- 由 Gradle 直接签名能简化产物传递，但会让依赖和构建脚本接触正式密钥。
- 使用已签名的 iOS 导出包可直接安装到授权设备，但需要维护证书、设备和描述文件，不符合由用户自行签名的目标。

## Consequences

升级 Expo 模板、工具链或更换证书时，校验可能主动中止打包。更换签名身份可能无法覆盖安装，需提前处理签名迁移。分支与标签保护及工作流审查仍是密钥安全前提。

## Verification

`python3 -B scripts/mobile/test_packages.py` 覆盖 macOS 手动门禁、模板偏离、主版本进位、移动标签或原生元数据不一致、缺少密钥、证书错误、模拟签名失败清理、残留签名和 IPA 布局。另用 actionlint 检查工作流，以实际 Expo 预构建模板副本核对签名移除规则；真实打包和设备安装需要 GitHub runner 与真机验证。
