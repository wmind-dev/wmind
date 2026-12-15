# Agent Note: Linux DO Connect Web 登录与绑定

Status: implemented

## Problem

管理员需要分别启用 Google 和 Linux DO Connect；用户应能在原账号安全登录和显式管理绑定。

## Decision

原 Web 控件共用 provider 枚举，查询缓存、路由结果和授权 URL 按 provider 独立。回调只接受一个明确来源，MFA 走对应服务端短会话，不切换验证端点。授权跳转仅允许官方精确 HTTPS origin/path。后台只写入新密钥，不回显、不写浏览器持久化；回调地址由服务端生成。绑定、解绑复用当前密码和可选二次验证要求；没有自动合并。Apple/Android 桌面独立连接不在本 Web 变更内。

## Alternatives considered

分叉整套登录页面虽可快速独立交付，但会重复 MFA、密码兼容和错误处理。共同的数据契约允许共用组件，授权目标仍需逐 provider 验证。Linux DO 是服务端 confidential client；不宣称供应商支持未经核验的 S256。

## Consequences

单测锁定 provider、回调歧义与 URL；测试只对合成服务响应，不连接实际供应商或注册凭据。
