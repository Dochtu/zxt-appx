# App 自动检查更新功能设计

## 1. 背景与目标

为智巡通移动端（uni-app x 蒸汽模式，支持 Android 与 iOS）增加 App 版本自动检查与手动检查更新能力。应用启动落地后向后端查询最新版本信息，只要后端传回的版本号与本地安装包版本号不同，即弹出覆盖全屏及原生 `tabBar` 的更新提示框，展示新版本详情并支持用户选择「立即更新」或「暂不更新」：
- **Android 端**：在 App 内下载 `.apk`（展示进度）并调用 `uni.installApk` 拉起系统安装器。
- **iOS 端（链接内部分发）**：通过新增 UTS 原生插件 `uni_modules/zxt-external-url` 调用 `UIApplication.shared.open` 打开内部分发页面（`https://`）或 Apple OTA 安装链接（`itms-services://?action=download-manifest&url=...`）。

### 适用范围
- **自动检查与更新**：面向 Android App 与 iOS App 运行时（`uniPlatform === 'app'` 且系统为 `android` 或 `ios`）。
- **其余平台（Harmony / Web 预览）**：自动检查静默跳过；在「关于我们」页手动点击检查更新时提示「当前平台暂不支持在线检查更新」。

---

## 2. 后端接口契约（待联调）

接口路径通过 `config.js` 的 `appUpdate.checkPath` 配置，默认为 `/system/app/version/latest`。

### 2.1 请求定义
- **Method**: `GET`
- **Path**: `/system/app/version/latest`
- **Auth**: 免登录鉴权（`headers: { isToken: false }`），携带 `clientid` 请求头（取 `config.clientId`），保证用户未登录停留在登录页时也可检查更新。
- **Query 参数**:
  - `platform`: 当前原生平台标识（`'android'` 或 `'ios'`）
  - `versionName`: 本地应用版本名（来自 `uni.getAppBaseInfo().appVersion`，兜底 `config.appInfo.version`）
  - `versionCode`: 本地应用构建号（来自 `uni.getAppBaseInfo().appVersionCode`）

### 2.2 响应定义
沿用项目后端统一包装 `{ code: 200, msg, data }`：

```json
{
  "code": 200,
  "msg": "操作成功",
  "data": {
    "versionName": "2.1.0",
    "versionCode": 212,
    "title": "发现新版本 v2.1.0",
    "releaseNotes": "1. 优化日常巡检照片上传稳定性\n2. 修复消息通知角标偶发不刷新的问题\n3. 提升检查表加载速度",
    "downloadUrl": "https://app.zxtong.site/download/zxt-2.1.0.apk",
    "forceUpdate": false,
    "fileSize": "38.5 MB",
    "publishTime": "2026-12-11"
  }
}
```

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `versionName` | `string` | 推荐必填 | 后端最新 APK 版本名，作为首选比对字段 |
| `versionCode` | `number \| string` | 可选 | 后端最新 APK 构建号，当未传 `versionName` 时作为兜底比对字段 |
| `downloadUrl` | `string` | 是 | Android 须为 `http(s)://` APK 下载地址；iOS 支持 `https://` 内部分发页或 `itms-services://` / `itms-apps://` 安装链接 |
| `releaseNotes` | `string \| string[]` | 推荐必填 | 更新详情，支持换行符分隔文本或字符串数组 |
| `title` | `string` | 可选 | 弹窗标题，缺省自动生成 `发现新版本 v{versionName}` |
| `forceUpdate` | `boolean \| number \| string` | 可选 | 是否强制更新，默认 `false`，兼容 `true / 1 / "1" / "true"` |
| `fileSize` | `string` | 可选 | 安装包大小描述，仅作展示 |
| `publishTime` | `string` | 可选 | 发布时间描述，仅作展示 |

> 当 `data` 为 `null`、空对象、缺少有效 `downloadUrl` 或两个版本字段均为空时，视为无可用更新：自动检查静默忽略，手动检查提示「当前已是最新版本」。

---

## 3. 版本归一化与比对规则

采用**严格不等（`!==`）**策略，兼容发布升级与异常版本回滚：

1. **版本名归一化（`normalizeVersionName`）**：去除首尾空白并剥离前导 `v` / `V`（例如 `" v2.1.0 "` → `"2.1.0"`）。
2. **构建号归一化（`normalizeVersionCode`）**：数字或数字字符串转字符串并去除首尾空白，非有效内容返回空串。
3. **比对优先级**：
   - 若后端返回非空 `versionName`：与本地归一化 `versionName` 比对，`!==` 即判定需要更新；
   - 否则若后端与本地均存在非空 `versionCode`：直接比对，`!==` 即判定需要更新；
   - 其余情况判定不可比对（不弹窗）。

---

## 4. 模块架构与状态机

| 文件 | 职责 |
| --- | --- |
| `config.js` | 配置 `appUpdate: { enabled, checkPath, timeout }` |
| `api/appUpdate.js` | 封装 `fetchLatestAppVersion`，设置 `isToken: false` 与 `clientid` 头 |
| `utils/app-update-core.js` | 纯函数层：版本归一化、严格不等判定、响应载荷归一化、更新日志解析、字节格式化 |
| `uni_modules/zxt-app-downloader` | Android 原生 UTS 插件：4 线程 HTTP Range 分片高速下载（256 KB 缓冲 + `WAKE_LOCK` + 通知栏进度 + 单流自动兜底） |
| `uni_modules/zxt-external-url` | iOS 原生 UTS 插件：封装 `openExternalUrl(url, callback)` 调用 `UIApplication.shared.open` 打开分发/OTA 链接 |
| `App.uvue` | 生命周期协同：`onAppHide` 调用 `pauseUpdatePolling()`，`onAppShow` 调用 `syncAppUpdateOnResume()` |
| `utils/app-update.js` | 状态机与副作用层：冷启动去重、会话内「暂不更新」记录、`dialogPage` 调起与原生 `showModal` 降级、Android 系统后台下载与 `uni.downloadFile` 降级、iOS 外部链接跳转及「后台下载 / 后台继续」管理 |
| `pages/common/update-dialog/index.uvue` | 透明全屏 `dialogPage`，覆盖原生 `tabBar` 与导航栏，承载版本对比、可滚动更新详情、进度条、错误兜底与 `onBackPress` 返回键拦截 |

### 状态机流转
`idle` → `prompt` → `downloading` → `installing` → `ready` / `failed`

- **`prompt`**：展示当前版本与目标版本、元信息（大小/发布日期）、可滚动更新详情。非强制更新显示「暂不更新」与「立即更新」；强制更新仅显示「立即更新」，且屏蔽遮罩关闭与物理返回键。
- **`downloading`**：展示进度条、已下载字节数与实时速率（`MB/s`）。Android 优先交由原生 4 线程分片下载器执行（通知栏同步进度、切桌面/锁屏不断线），无插件基座降级为节流后的 `uni.downloadFile`。非强制更新支持点击「后台下载」关闭弹窗继续使用 App（关于页同步显示进度，下载完成后自动弹回安装），或点「取消下载」中止任务。
- **`installing` / `ready`**：保留已下载的 `tempFilePath`。用户从系统「允许安装未知应用」设置页返回后可直接点击「立即安装」继续安装，无需重新下载。
- **`failed`**：展示具体失败原因，提供「复制链接」（写入剪贴板并提示浏览器下载）和「重试」（有缓存包时重试安装，否则重新下载；有缓存包时另提供「重新下载」入口）。

---

## 5. 生命周期与接入点

1. **冷启动门禁协同**：
   - 在 `utils/app-bootstrap.js` 的 `runPostSplashBootstrap()` 中（已通过启动页门禁且已同意隐私协议）触发一次 `checkAppUpdate({ manual: false })`，避免弹窗压在启动页或隐私引导框上。
   - 若用户冷启动时尚未同意隐私协议而停留在登录页，在 `pages/home/index.uvue` 的 `onReady` 落地时补触发一次（依托 `autoCheckedInSession` 与 `inFlightCheck` 幂等去重，已检查过不会重复请求）。
2. **「关于我们」手动检查**：
   - 在 `pages/mine/about/index.uvue`「版本信息」行下方新增「检查更新」入口，调用 `checkAppUpdate({ manual: true })`；保留原版本信息行长按复制角标诊断日志的功能。
3. **路由与权限**：
   - 在 `pages.json` 注册 `pages/common/update-dialog/index`（`navigationStyle: "custom"`, `backgroundColor: "transparent"`, `disableSwipeBack: true`）。
   - 在 `utils/routes.js` 定义 `UPDATE_DIALOG_PAGE` 并在 `utils/permission-guard.js` 的 `WHITE_LIST` 中放行。
   - 在 `manifest.json` 的 Android 权限列表补充 `android.permission.REQUEST_INSTALL_PACKAGES`。
   - 在 `nativeResources/ios/Info.plist` 的 `LSApplicationQueriesSchemes` 补充 `itms-services` 与 `itms-apps` 白名单。

---

## 6. 异常处理与降级策略

- **网络/接口异常**：自动检查 `silent: true`，网络错误、超时或后端未上线（404/500）时完全静默；手动检查时弹出 Toast 提示。
- **弹窗冲突保护**：自动检查准备弹窗前校验 `isDialogVisible()`，若当前已有业务或鉴权弹窗正在展示则不强行覆盖。
- **`openDialogPage` 降级**：若运行基座不支持 `uni.openDialogPage` 或调用失败，自动降级为 `uni.showModal` 展示版本与更新详情，确认后直接开始下载并提示结果。

---

## 7. 验证方案

- 新增 `scripts/test-update-regressions.cjs` 并接入 `scripts/test-review-regressions.cjs`，覆盖纯函数版本比对/载荷归一化/日志解析、平台门禁、并发去重、会话级「暂不更新」与强制更新限制、下载进度/取消/安装缓存复用/失败兜底、`showModal` 降级及 `update-dialog` 返回键拦截。
- 执行 `check-deps.py`、`check-routes.py`、`check-style-syntax.py`、`lint-appx.py` 与 `test-review-regressions.cjs` 确保全绿通过。
