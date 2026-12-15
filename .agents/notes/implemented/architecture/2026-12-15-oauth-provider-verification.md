# Agent Note: 第三方登录身份验证边界

Status: implemented

## Problem

认证提供方适配与 Wmind 账号会话分离。第三方邮箱不是 Wmind 用户标识，提供方的访问令牌也不是 Wmind 凭据。

## Decision

provider 基础层仅执行固定 Google OIDC 端点、精确配置 HTTPS 回调、S256 PKCE、签名/issuer/audience/nonce/有效期校验，只返回稳定 subject，不请求邮箱 scope。Web 使用共享数据库原子消费带浏览器绑定的 state、主动确认账号绑定、禁用检查及已有 MFA 会话。新部署默认禁用。

## Alternatives considered

直接用 Google userinfo 或把回调邮箱关联现有账号能减少步骤，但绕过了 ID token 的授权上下文或账号所有者的绑定确认。Linux DO 官方 [Connect](https://wiki.linux.do/Community/LinuxDoConnect) 公布授权码和稳定 ID，未在该文档承诺 S256 验证；不能因浏览器接受参数或论坛示例出现参数就宣称 PKCE 已核验。

## Consequences

当前提供 [Google OIDC](https://developers.google.com/identity/openid-connect/openid-connect) 验证、只写密钥配置和本地合成签名测试；未实际接触第三方账号或服务密钥。原账号密码二次验证仍可用。

## 数据层

OAuth 尝试储存 state 与浏览器随机值的哈希，绑定 provider/配置版本/操作所属用户/原生 Wmind session family，用带全部等式和过期条件的 DELETE RETURNING 原子消费。回调必须在交换授权码之前提交这一消费，不可因上游失败恢复 state。绑定的唯一键覆盖 provider、client ID 与稳定 subject，删除严格带所属用户；常规密码和 MFA 不受影响。尝试表不存 token、账号邮箱或提供方 secret，PKCE verifier 仅在短期服务端尝试记录内存在。失败时新的授权应重新生成 state，与之前的窗口不共享随机值。新迁移编号 0009，发布顺序必须已经纳入 AI 历史的 0008；遗漏 0008 不可先部署。默认关闭，只有站点管理员保存启用配置后才显示入口。

## 服务端认证编排

Google 服务只解析已绑定 subject，用既有用户状态、安全行锁、双重验证和 Web 会话发行；不根据邮箱注册或关联。主动绑定需要当前 Wmind 用户、未撤销会话、正确密码与适用的第二因素，最终绑定时再核对会话仍有效与配置未变化。禁用或更换凭据后的流程不能签发会话。HTTP 只允许同源发起、固定后端回调，MFA 票据只保存在短时 HttpOnly host-only Cookie 并由专用端点读取，不经过重定向 URL。后台加密持久化密钥，不在任何响应中返回。OAuth 只使用 Web 会话，不允许请求头切换客户端类型。解绑需要当前有效登录、密码和适用的第二因素，废弃尚未完成的双重验证票据，不影响仍有效的设备会话；可在设备管理单独撤销。

## 部署验收

站点基础 URL 必须为精确 HTTPS origin，不带路径或尾斜杠，反代保留相同 Host。Google 只申请 openid，在 Google Console 添加后台显示的准确回调路径，先用现有密码登录，再到安全设置显式绑定后测试退出重登。初次开启前应备份加密密钥；外部反代不得记录 callback 查询字符串或 Cookie。Linux DO 和 Android/桌面未开放。
