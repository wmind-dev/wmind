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

Web、桌面与移动端仅在实际发现可用提供方时说明首次使用需在服务器网页用现有 Wmind 密码登录并在账号设置绑定。未绑定回调不额外公开状态，避免把登录入口变成账号探测接口，仍可走原密码与适用的 MFA。

服务层编排测试用领域仓储接口的桩验证绑定和原有两步登录，真实原子消费和唯一绑定仍分别由 PostgreSQL/SQLite 仓储与真实 HTTP 集成测试覆盖。`go run ./cmd/dialectcheck .` 必须检查整个业务层，测试文件也不例外。

## 部署验收

站点基础 URL 必须为精确 HTTPS origin，不带路径或尾斜杠，反代保留相同 Host。Google 只申请 openid，在 Google Console 添加后台显示的准确回调路径，先用现有密码登录，再到安全设置显式绑定后测试退出重登。初次开启前应备份加密密钥；外部反代不得记录 callback 查询字符串或 Cookie。Android/桌面使用下述中转协议，仍需同版客户端支持。

## Linux DO Connect 保密 Web 客户端

独立的默认关闭设置、固定 HTTPS 后端回调、浏览器 nonce 和数据库 state，使用 [官方 Connect](https://wiki.linux.do/Community/LinuxDoConnect) 公布的 authorize、token、userinfo。按 [官方文档源码示例](https://github.com/chenyme/LinuxDoWiki/blob/main/content/Community/LinuxDoConnect.mdx) 在服务器 token POST 表单传 client ID / secret，再用 bearer 访问官方 userinfo；不在 URL 传令牌，不在不同 token 认证方式间静默重试。只在返回 active 和正整型稳定 ID 时完成认证，从不按邮箱、用户名合并或自动建号，也不保存头像、信任等级、API key 等资料。Google 和 Linux DO 的同一 subject 不共享绑定；两种方式延续原账号密码、双重验证与会话。公开客户端不得直接接 Linux DO。上游未声明 S256，[RFC 9700 §2.1.1](https://www.rfc-editor.org/rfc/rfc9700.html#section-2.1.1) 对保密客户端也推荐 PKCE；Linux DO 的上游抗授权码注入能力不应宣称与 Google 等同。

### 原生客户端中转

启用 `/native` 路由并正确配置当前提供方后，能力返回 `nativeAvailable:true`，前端不能仅因看到 Web 开关就展示原生入口。原生客户端以已配置的精确 HTTPS Wmind origin 发 `POST /api/v1/auth/oauth/native/start`，带 provider、platform、S256 challenge，值是随机 verifier 的 SHA-256（base64url 无 padding），请求头 X-Wmind-Client 与 platform 必须完全一致。服务器将短时 relay id、challenge、platform、配置版本、提供方配对保存，返回 attemptId / authorizationUrl / userCode / expiresIn。expiresIn 为 300 秒，userCode 为独立 CSPRNG 产生的 8 位大写 Base32（[A-Z2-7]），客户端先显示配对码，用户明确继续才打开浏览器。短码不进入 URL 或日志。URL 为当前 origin 的 `/api/v1/auth/oauth/native/open?attempt=<attemptId>`，不是 provider URL，明确不含访问/刷新令牌。系统浏览器要求用户手填自己客户端里显示的短码，提示勿使用他人转发的码；POST 必须同源、短码恒时校验、进程共享原子限次（最多 5 次错误），通过后仅允许一个浏览器的 host-only Cookie，再走一次性 vendor state。仅转发 open URL 不应足以驱动第三方的账号兑换；不接受客户端提供的回调或 return-to，完成在本机 HTTPS 固定提示页。

在应用内 `POST /api/v1/auth/oauth/native/exchange` 提交 attemptId 与 verifier，仅在必要时附 Wmind MFA code；HTTPS 后端以恒时比较挑战、原子消费、跨实例 TTL 与绑定身份限制阻断重复兑换，状态为 pending / mfa / success，只有 success JSON 才返回普通原生 Wmind session。旁观 attemptId 或浏览器前台完成页不能兑换。禁用/重配置、账号解绑或 MFA 改变须拒绝未兑换会话。Web 回调用原有 cookie 会话；原生回调从不签发 cookie 或 native token，只记录有主人绑定的稳定 subject，真正的签发和 relay 删除在同一 SQL 事务内。Wmind S256 是中转后半程证明，不是 Linux DO 的上游 PKCE。迁移 0011 必须在导图历史 0010 之后部署；此处不替真实供应商或 Windows/Android 浏览器实机验收。
