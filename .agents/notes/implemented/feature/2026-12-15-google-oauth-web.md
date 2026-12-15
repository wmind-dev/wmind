# Agent Note: Google 登录网页配置与绑定

Status: implemented

## Problem

服务端只允许经过明确配置的登录方式，且同邮箱不代表账号所有权。

## Decision

登录页仅在同源能力查询明确可用时显示 Google。客户端只认可固定 Google 授权地址并全页跳转；回调 URL 只用公开状态切换已有双重验证表单，验证码交给 HttpOnly 挑战 Cookie 对应的端点。密码登录不变。管理员只看到密钥是否配置，空白保留已有密钥；回调地址只读。账号页绑定、解绑均以原有 OAEP 流程重新验证密码及验证码，不存密码、密钥、令牌或回调参数。

## Alternatives considered

不把 Google access token 放 URL、客户端储存或账号页面。拒绝按 email 自动绑定。Linux DO、桌面与移动端未接入。

## Consequences

尚未开放第三方登录的旧服务器不出现入口；真实流程依赖服务端 HTTPS 原点、Google 应用配置及已绑定账号。
