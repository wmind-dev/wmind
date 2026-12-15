# Agent Note: 移动端系统浏览器第三方登录

Status: implemented

## Problem

第三方授权不得在应用 WebView 中处理，也不得向深链接传递令牌。

## Decision

只在服务器按提供方声明 nativeAvailable 后显示入口。仅打开配置服务器的固定 HTTPS 页面，由服务器导航至官方提供方，应用仅持有短期随机验证值；浏览器返回服务器固定页面后，用户回到应用手动检查结果。Wmind 双重验证沿同一事务取得会话，应用使用原有系统钥匙串保存。切换服务器、页面或退出时丢弃本次尝试。

## Alternatives considered

自定义 URL Scheme 可以自动回到应用，但可能被其他应用抢占；第一版不注册回调 scheme，不在 URL 中传应用凭据。

## Consequences

需配套服务器端原子兑换功能，旧服务器不会展示提供方。没有连接真实提供方，亦未验证桌面。
