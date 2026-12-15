# Agent Note: 第三方登录身份验证边界

Status: implemented

## Problem

认证提供方适配与 Wmind 账号会话分离。第三方邮箱不是 Wmind 用户标识，提供方的访问令牌也不是 Wmind 凭据。

## Decision

provider 基础层仅执行固定 Google OIDC 端点、精确配置 HTTPS 回调、S256 PKCE、签名/issuer/audience/nonce/有效期校验，只返回稳定 subject，不请求邮箱 scope。前端与服务端路由暂不接通；必须先完成共享数据库原子消费带浏览器绑定的 state、主动确认账号绑定、禁用检查和原登录 MFA 会话流程，才能开放配置和按钮。

## Alternatives considered

直接用 Google userinfo 或把回调邮箱关联现有账号能减少步骤，但绕过了 ID token 的授权上下文或账号所有者的绑定确认。Linux DO 官方 [Connect](https://wiki.linux.do/Community/LinuxDoConnect) 公布授权码和稳定 ID，未在该文档承诺 S256 验证；不能因浏览器接受参数或论坛示例出现参数就宣称 PKCE 已核验。

## Consequences

本提交只提供 [Google OIDC](https://developers.google.com/identity/openid-connect/openid-connect) 校验基础与合成签名测试。未开启任何第三方登录、未变更现有账号密码和二次验证、未接触真实账号或服务凭据。
