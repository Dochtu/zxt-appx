# 智巡通 App 端工程实现说明

[返回项目首页](../README.md)

本文梳理智巡通 App 端的核心模块边界与代码阅读顺序，重点覆盖个人负责的 **动态巡检表单组件化**、**公共请求与 Single-Flight 并发鉴权续期**、**多账号会话版本隔离** 以及 **消息推送与 UTS Android 原生适配**。

## 1. 核心代码阅读顺序

| 模块 | 源码入口 | 关键设计关注点 |
| --- | --- | --- |
| 页面与路由守卫 | [pages.json](../pages.json)、[permission-guard.js](../utils/permission-guard.js)、[App.uvue](../App.uvue) | 启动页门禁、前后台生命周期（回前台主动续期与后台停轮询） |
| 配置驱动动态表单 | [app-safety-role-form.uvue](../components/app-safety-role-form/app-safety-role-form.uvue)、[app-safety-form-table.uvue](../components/app-safety-form-table/app-safety-form-table.uvue)、[safety-forms.js](../utils/safety-forms.js) | 按角色与周期配置动态渲染字段、只读/可编辑态切换与前置条件锁定 |
| 手写签名与草稿恢复 | [app-signature-pad.uvue](../components/app-signature-pad/app-signature-pad.uvue)、[field-draft.js](../utils/field-draft.js)、[inspection-serialize.js](../utils/inspection-serialize.js) | W3C 2D Canvas 物理像素适配、页面作用域草稿暂存与提交载荷归一化 |
| 并发鉴权与请求重放 | [request.js](../utils/request.js)、[token-refresh.js](../utils/token-refresh.js) | HTTP 401 与业务 401/4011 统一拦截、`inflight` Promise 共享续期与有界重放队列 |
| 多账号会话隔离 | [auth.js](../utils/auth.js)、[session.js](../utils/session.js) | `sessionVersion` 会话代数校验拦截过期响应、退出登录按前缀清理跨账号缓存 |
| 推送与原生扩展 | [push.js](../utils/push.js)、[badge.js](../utils/badge.js)、[zxt-oplus-badge](../uni_modules/zxt-oplus-badge/utssdk/app-android/index.uts) | `uni-push 2.0` 载荷还原与业务路由分发、UTS 调用 `ContentResolver` 写入 OPPO 角标 |

## 2. 动态表单、草稿与异步照片上传

[use-safety-form-page.js](../utils/use-safety-form-page.js) 与 [safety-form-page.js](../utils/safety-form-page.js) 承载安全检查表单的共享状态管理，[field-draft.js](../utils/field-draft.js) 封装草稿读写、页面作用域校验和照片文件处理。

沿“输入字段 → 自动暂存 → 离开页面 → 返回恢复 → 手写签名与照片上传 → 校验提交”链路，所有异步上传回调均校验页面与会话上下文，避免切页或切号后将异步结果写入错误表单。

## 3. 并发鉴权续期与多账号会话隔离

- **Single-Flight 续期**：[token-refresh.js](../utils/token-refresh.js) 通过模块级 `inflight` Promise 保证同一时刻仅有一个 `/auth/refresh` 请求在途，解决多个业务接口同帧触发 401 时一次性轮换 `refresh_token` 的并发竞争问题。
- **请求重放与错误分级**：[request.js](../utils/request.js) 在续期成功后通过 `enqueueAuthReplay` 重放待处理请求；同时严格区分网络抖动（保留登录态提示重试）与服务端明确鉴权失效（如 `KICKED_OUT` / `DISABLED`，触发清态跳转登录页）。
- **会话代数隔离**：[auth.js](../utils/auth.js) 维护 `sessionVersion`，登录与清态均递增换代；[request.js](../utils/request.js) 在请求发出前与响应到达后校验 `cfg.sessionVersion === getSessionVersion()`，彻底阻断旧账号的在途响应覆盖新账号状态。

## 4. Android 原生扩展与推送链路

| 能力 | 工程实现方案 | 代码入口 |
| --- | --- | --- |
| `uni-push 2.0` 推送路由 | 隐私门禁后绑定 `cid`，兼容 `UTSJSONObject` 解析载荷并映射至任务详情/办理路由 | [utils/push.js](../utils/push.js) |
| OPPO 桌面数字角标 | UTS 原生插件调用 Android `ContentResolver.call("content://com.android.badge/badge", "setAppBadgeCount", ...)` | [index.uts](../uni_modules/zxt-oplus-badge/utssdk/app-android/index.uts) |
| 登录凭据原生加密 | Android Keystore 管理 AES 密钥，AES/GCM 密文存储于私有 `SharedPreferences` | [LoginSecretNative.kt](../uni_modules/zxt-login-secret/utssdk/app-android/LoginSecretNative.kt) |
| 通用桌面角标兜底 | 引入第三方模块 `xtf-brage` 作为非 OPPO 机型补充 | [第三方模块说明](../uni_modules/xtf-brage/readme.md) |

## 5. 回归验证

核心逻辑回归测试位于 [scripts/test-review-regressions.cjs](../scripts/test-review-regressions.cjs)，可在无真机基座环境下快速校验鉴权状态流转、草稿隔离与日检记录去重汇总逻辑；涉及 UTS 原生插件、推送通知与厂商桌面角标展示需配合自定义基座在真机核验。
