# Agent Note: 桌面浏览器配对登录

Status: implemented

## Problem

在桌面 WebView 登录第三方既不满足提供商安全要求，也会把系统浏览器凭据带到应用内。

## Decision

Go 端只在同源服务器同时报告 available/nativeAvailable 时提供 Google 或 Linux DO。Go 保留一次性 S256 verifier 与尝试标识。应用只显示 8 位用户码，明确点击才用系统浏览器打开精确 HTTPS 站点配对页。配对进度、Wmind 双重验证、取消由本地窄接口处理。双令牌只经 HTTPS 收进 Go，沿用加密凭据存储和设备会话策略，永不交给 WebView 或 URL。已有连接不由 OAuth 悄悄替换；密码登录、断开连接取消未完成尝试。

## Alternatives considered

不使用 WebView、回调 URL 中的令牌或在浏览器前端保留 verifier。后端没有配对能力时沿用密码登录。

## Consequences

适用可验证原点 HTTPS 站点，服务端需已部署配对 API；设备及真浏览器的授权认证另行验收。
