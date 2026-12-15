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

## 数据层

OAuth 尝试储存 state 与浏览器随机值的哈希，绑定 provider/配置版本/操作所属用户/原生 Wmind session family，用带全部等式和过期条件的 DELETE RETURNING 原子消费。回调必须在交换授权码之前提交这一消费，不可因上游失败恢复 state。绑定的唯一键覆盖 provider、client ID 与稳定 subject，删除严格带所属用户；常规密码和 MFA 不受影响。尝试表不存 token、账号邮箱或提供方 secret，PKCE verifier 仅在短期服务端尝试记录内存在。失败时新的授权应重新生成 state，与之前的窗口不共享随机值。新迁移编号 0009，发布顺序必须已经纳入 AI 历史的 0008；遗漏 0008 不可先部署。暂未开启外部登录，Web handler/绑定再认证/设置仍是后续前置项。

## 服务端认证编排

Google 服务只解析已绑定 subject，用既有用户状态、安全行锁、双重验证和 Web 会话发行；不根据邮箱注册或关联。主动绑定需要当前 Wmind 用户、未撤销会话、正确密码与适用的第二因素，最终绑定时再核对会话仍有效与配置未变化。禁用或更换凭据后的流程不能签发会话。待 HTTP 接入：只允许同源发起、受限后端回调、MFA 票据只能以 HttpOnly 一次性方式交给专用后端验证（不得进入 URL 或绕行其他客户端类型），普通 Web 登录和 OAuth 不能共享配置秘密。Google Web 基础暂不暴露登录入口。
