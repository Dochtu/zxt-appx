# 智巡通（ZXT App）

面向校园安全巡检与隐患整改业务的企业级跨平台移动端应用（[App Store 已上架](https://apps.apple.com/cn/app/id6826525840)），基于 **uni-app（uni-app x 蒸汽模式）+ Vue 3 + Pinia + UTS** 构建，覆盖巡检任务派发、配置驱动动态检查表单、隐患上报、手写签名及整改审核全流程闭环。

> **个人职责**：负责移动端巡检动态表单与签名组件、公共网络层与并发鉴权续期、多账号会话隔离、`uni-push 2.0` 消息推送路由及 Android UTS 原生角标适配开发，参与前后端接口联调、问题修复与产品上架交付。

---

## 界面预览

以下为使用演示账号生成的移动端界面预览（截图环境说明见 [docs/screenshots/README.md](docs/screenshots/README.md)）：

<p>
  <img src="docs/screenshots/01-home-web.png" width="230" alt="首页工作台（演示数据）" />
  <img src="docs/screenshots/02-task-center-web.png" width="230" alt="巡检任务中心（演示数据）" />
  <img src="docs/screenshots/03-safety-workbench-web.png" width="230" alt="动态安全检查表单（演示数据）" />
</p>

---

## 业务闭环与技术架构

```mermaid
flowchart LR
    A["隐患发现 / 扫码与 NFC 点位"] --> B["派发巡检任务"]
    B --> C["配置驱动动态表单 + 手写签名"]
    C --> D["隐患整改反馈"]
    D --> E["上级审核确认"]
    E --> F["日检/周巡/月调度汇总归档"]
```

| 业务模块 | 移动端核心能力 |
| --- | --- |
| 巡检任务管理 | 首页统计看板、待办/已发任务列表、任务详情、隐患派发与整改闭环反馈 |
| 动态安全检查表 | 日检、周巡、月调度多角色配置化渲染、草稿自动暂存恢复、手写签名与 Excel 导出 |
| 公共网络与会话安全 | `uni.request` 统一封装、双 Token Single-Flight 并发续期与请求重放、多账号会话版本隔离 |
| 推送与原生端能力 | `uni-push 2.0` 通知点击业务路由分发、UTS 原生插件适配 OPPO 桌面数字角标、Android Keystore 凭证保护 |

---

## 核心技术攻关与源码导航

下面按个人负责的核心技术点给出设计方案与源码入口，便于直接对照代码审阅：

### 1. 配置驱动动态表单与组件化抽象
- **设计方案**：基于 Vue 3 Composition API 将不同角色的检查项表格、字段输入、手写签名板（兼容 W3C 2D Canvas 物理像素缩放与落笔坐标校准）抽象为可复用组件；通过元数据配置动态渲染日检、周巡、月调度等不同巡检场景字段，统一数据双向绑定、前置步骤门禁校验、页面作用域草稿暂存与提交序列化逻辑。
- **源码入口**：
  - 角色表单与动态表格组件：[app-safety-role-form.uvue](components/app-safety-role-form/app-safety-role-form.uvue)、[app-safety-form-table.uvue](components/app-safety-form-table/app-safety-form-table.uvue)
  - 手写签名组件：[app-signature-pad.uvue](components/app-signature-pad/app-signature-pad.uvue)、[signature.js](utils/signature.js)
  - 表单配置、Composable 与草稿序列化：[safety-forms.js](utils/safety-forms.js)、[use-safety-form-page.js](utils/use-safety-form-page.js)、[field-draft.js](utils/field-draft.js)、[inspection-serialize.js](utils/inspection-serialize.js)

### 2. 并发鉴权续期（Single-Flight）与请求重放
- **设计方案**：基于 `uni.request` 封装公共网络层，统一收敛标准 `HTTP 401/4011` 与业务状态码 `401/4011` 鉴权异常；针对首页并发请求同时遭遇 Token 失效的场景，以模块级 `inflight` Promise 实现 **Single-Flight 单飞续期**（共享同一次 `/auth/refresh` 调用，避免一次性轮换的 `refresh_token` 被并发请求重复消费而误触发顶号下线），续期成功后通过有界并发队列（`MAX_AUTH_REPLAYS = 6`）自动重放挂起请求，并严格区分“网络抖动”与“服务端明确鉴权失效”。
- **源码入口**：
  - 公共请求封装与重放队列：[utils/request.js](utils/request.js)
  - Single-Flight 双 Token 续期协调器：[utils/token-refresh.js](utils/token-refresh.js)

```mermaid
sequenceDiagram
    participant P as 并发业务请求 R1 / R2 / R3
    participant Req as utils/request.js
    participant Refresh as utils/token-refresh.js
    participant API as 后端鉴权服务

    P->>Req: 同时发起 R1, R2, R3 (携带旧 Token + sessionVersion)
    Req->>API: 并发请求
    API-->>Req: 返回 HTTP 401 / code 401
    Req->>Refresh: refreshAccessToken()
    Note over Refresh: Single-Flight 复用同一 inflight Promise
    Refresh->>API: POST /auth/refresh (仅发出 1 次)
    API-->>Refresh: 返回新 access_token + 轮换 refresh_token
    Refresh-->>Req: 续期成功 (校验 sessionVersion 未换代)
    Req->>API: enqueueAuthReplay 重放 R1, R2, R3 (注入新 Bearer Token)
    API-->>P: 返回业务数据，前端无感续期
```

### 3. 多账号会话版本隔离
- **设计方案**：在鉴权存储层引入自增会话代数标识 `sessionVersion`（正常 Token 续期保持同代，主动退出登录、强制下线或切换账号时递增换代）；每个异步请求在发起前固化所属 `sessionVersion`，响应返回与重放前双向校验会话归属，自动拦截过期的跨会话响应，并在登出时按前缀彻底清理上一账号的通知已读、任务详情及未提交表单草稿缓存。
- **源码入口**：
  - 会话版本号与凭证缓存：[utils/auth.js](utils/auth.js)
  - 统一失效处置与多账号本地缓存清理：[utils/session.js](utils/session.js)

### 4. 消息推送路由与 Android UTS 原生角标适配
- **设计方案**：
  - **推送闭环**：接入 `uni-push 2.0`，在隐私合规门禁打开后完成设备 `cid` 绑定、在线/离线通知载荷（`UTSJSONObject`）解析及任务详情/办理页路由跳转。
  - **OPPO 数字角标原生适配**：编写 UTS 原生插件直接调用 Android `ContentResolver.call(Uri.parse("content://com.android.badge/badge"), "setAppBadgeCount", null, extras)`，并返回诊断状态码，配合前后台生命周期自动节流同步未读角标数。
- **源码入口**：
  - `uni-push 2.0` 消息监听与业务路由跳转：[utils/push.js](utils/push.js)
  - UTS Android 原生 OPPO 角标插件：[uni_modules/zxt-oplus-badge/utssdk/app-android/index.uts](uni_modules/zxt-oplus-badge/utssdk/app-android/index.uts)
  - 角标轮询与前后台同步：[utils/badge.js](utils/badge.js)、[App.uvue](App.uvue)

---

## 本地运行与工程校验

### 1. 运行步骤
1. 使用支持 `uni-app x` 的 **HBuilderX** 打开仓库根目录（内置 Vue 3 / Pinia 运行时，根目录无需 `npm install`）。
2. 在 [config.js](config.js) 中配置业务后端 `baseUrl`、`clientId` 与续期路径。
3. 在 [manifest.json](manifest.json) 检查包名与推送配置后，通过 HBuilderX 运行至 Android / iOS 真机或浏览器预览（涉及 UTS 原生插件与推送能力需使用自定义调试基座真机验证）。

详细环境配置见 [开发与运行说明](docs/development.md)，模块阅读路径见 [移动端实现说明](docs/mobile-engineering.md)。

### 2. 自动化静态检查与业务回归测试

仓库内置路由、依赖、样式语法静态检查及核心逻辑（鉴权续期、会话切换、表单序列化、日检汇总）回归测试脚本，安装 Python 3 与 Node.js 后可在根目录执行：

```sh
python scripts/check-deps.py
python scripts/check-routes.py
python scripts/check-style-syntax.py
python scripts/lint-appx.py
node --experimental-vm-modules --no-warnings scripts/test-review-regressions.cjs
```

---

## 目录说明与许可

- `pages/`：巡检工作台、任务中心、安全检查表、任务办理、通知与个人中心页面
- `components/`：动态角色表单、检查表格、手写签名板等通用与业务组件
- `api/` & `utils/`：接口封装、Single-Flight 鉴权续期、会话隔离、推送路由与表单草稿工具
- `uni_modules/`：自研 UTS 原生扩展插件（`zxt-oplus-badge`、`zxt-login-secret`、`zxt-nfc` 等）及第三方模块（其中 `uni_modules/xtf-brage` 为第三方通用角标依赖）
- `scripts/`：静态检查与 Node 回归测试套件

仓库遵循 [MIT License](LICENSE)。
