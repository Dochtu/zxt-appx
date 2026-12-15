# 「我的」界面常用设置选项优化设计（方案 A）

## 1. 背景与目标

当前 `pages/mine/index.uvue` 的「常用设置」卡片存在四处体验问题：
1. **单单位账号存在无效入口**：绝大多数账号仅关联 1 个单位，但列表始终展示「身份切换」，右侧重复展示上方资料卡已有的单位名称，点击后仅提示“无需切换”。
2. **水印状态不透明**：「水印设置」右侧无状态摘要，用户需点进二级页才能确认拍照是否叠加水印。
3. **版本与检查更新层级过深**：「关于我们」右侧不显示当前版本号或新版本状态，手动「检查更新」需进入二级页再操作。
4. **未登录态边界未收口**：未登录时点击「修改密码」缺少登录拦截，且页面底部仍展示「退出登录」与「注销账号」。

本次采用 **方案 A（单卡精简 + 状态直显）**，在保持单张卡片清爽结构的前提下，按登录态与账号能力动态收敛可见选项，并将核心状态外露到列表右侧。

---

## 2. 菜单项矩阵与展示规则

「常用设置」保持单张圆角白卡（`.mine__menu`），由纯函数模块 `utils/mine-menu.js` 按上下文字段生成 `visibleMenuItems`，页面模板使用单个 `v-for="(item, index) in menuItems"` 渲染，并通过 `v-if="index > 0"` 绘制 `.mine__cell-sep` 分割线，确保任意选项动态隐藏时不会出现首行多余横线或双横线。

| 顺序 | `key` | 标题 | 图标 (`app-icon`) | 显示条件 | 右侧状态文案与视觉层级 | 点击动作 |
| :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | `identity` | 身份切换 | `people` | `signedIn && unitCount > 1` | 蓝色胶囊 (`badge`)：`可切换 (${unitCount})` | 打开 `app-identity-switch` 弹窗 |
| 2 | `watermark` | 水印设置 | `edit` | 始终显示 | 开启为蓝色文字 (`accent`) `已开启`；关闭为浅灰 (`muted`) `已关闭` | 跳转 `/pages/mine/watermark/index` |
| 3 | `nfc` | NFC 标签录入 | `nfc` | `signedIn && nfcEnabled` | 无（仅右箭头） | 跳转 `/pages/mine/nfc/index` |
| 4 | `pwd` | 修改密码 | `password` | `signedIn` | 无（仅右箭头） | 跳转 `/pages/mine/pwd/index`（函数内保留未登录跳登录兜底） |
| 5 | `update` | 检查更新 | `refresh` | 始终显示 | 见 2.1 更新状态优先级规则 | 调用 `checkAppUpdate({ manual: true })` |
| 6 | `about` | 关于我们 | `info` | 始终显示 | 浅灰文字 (`muted`)：`协议与政策` | 跳转 `/pages/mine/about/index` |

### 2.1 「检查更新」右侧状态优先级（`resolveMineUpdateSummary`）

按以下顺序匹配第一条命中的状态：
1. **正在检查**（`updateState.checking === true`）：蓝色文字 `检查中...`（`tone: 'accent'`）。
2. **下载进行中**（`updateState.status === 'downloading'`）：蓝色文字 `下载中 ${progress}%`（`progress` 取 `0~100` 整数，`tone: 'accent'`）。
3. **待安装 / iOS 更新中**（`updateState.status === 'ready' || updateState.status === 'installing'`）：iOS 显示 `更新中`，其余平台显示 `待安装`（`tone: 'accent'`）。
4. **已发现新版本**（`updateState.remoteVersionName` 非空且与本地版本号 `localVersion` 不同，例如用户曾点“暂不更新”关闭弹窗）：蓝色胶囊 `新版本 v${remoteVersionName}`（`tone: 'badge'`）。
5. **常规默认态**：浅灰文字 `v${localVersion}`（若 `localVersion` 为空则不展示文字，`tone: 'muted'`）。

点击「检查更新」时：若 `updateState.checking` 为真则直接返回防连点；否则调用 `checkAppUpdate({ manual: true })`（内部已支持在后台下载/待安装时直接重新拉起进度弹窗，无需重复发请求）。

### 2.2 关联单位数量与水印状态同步

- **关联单位数 `unitCount`**：复用 `utils/safety-identity.js` 的 `buildUnitSwitchOptions(store.unitIdentities, store.deptId, store.deptName).length`（同时兼容 `store.canSwitchUnit`），保证与 `app-identity-switch` 弹窗的单位列表口径完全一致。
- **水印开关同步**：`pages/mine/index.uvue` 在初始化及每次 `onShow` 生命周期中调用 `getStoredWatermarkSettings().watermarkEnabled` 更新响应式 `watermarkEnabled`，确保用户在「水印设置」页切换开关或恢复默认后返回「我的」页时状态即时刷新。

---

## 3. 登录态与底部危险操作收口

- **未登录态（`!signedIn`）**：
  - 顶部资料卡维持现有引导（`点击登录` + `立即登录` 胶囊）；
  - 「常用设置」仅渲染 `watermark`、`update`、`about` 三项（本地相机水印偏好、免鉴权版本检查、隐私协议与服务政策在未登录态均可正常使用）；
  - 底部隐藏 `.mine__logout`（「退出登录」）、`.mine__cancel`（「注销账号」）及 `.mine__cancel-tip` 提示语。
- **已登录态（`signedIn`）**：
  - 完整保留「退出登录」确认框与「注销账号」二次危险确认 + 输入“注销”关键词校验链路。
- **二级页原有能力保留**：
  - `pages/mine/about/index.uvue` 保留协议查阅、版本信息（含长按复制角标诊断日志）及「检查更新」入口，兼容用户既有路径与现有更新提示文案。

---

## 4. 模块划分与平台样式约束

### 4.1 文件变更清单
1. **新增 `utils/mine-menu.js`**：零运行时耦合（不引 `uni` / `vue` / `store`）的纯函数模块，导出：
   - `resolveMineUpdateSummary(localVersion, updateState)`
   - `buildMineMenuItems(context)`
2. **修改 `pages/mine/index.uvue`**：
   - 引入 `buildMineMenuItems`、`buildUnitSwitchOptions`、`getStoredWatermarkSettings`、`checkAppUpdate`、`getLocalAppVersion`、`updateState`；
   - 保留 `AppUserAvatar` 与 `AppIdentitySwitch` 的显式注册（兼容蒸汽模式原生编译校验）；
   - 新增扁平样式类 `.mine__cell-value--accent`、`.mine__cell-badge`、`.mine__cell-badge-text`，严格遵循 ucss 规范（无 `scoped`、无后代/兄弟选择器、无 `gap`、文本节点全包裹 `<text>`）。
3. **新增 `scripts/test-mine-menu-regressions.cjs`**：使用 Node `node:test` + `node:vm` 校验菜单生成、显隐规则、更新状态优先级与页面模板绑定结构。

---

## 5. 验证标准

修改完成后须全部通过以下校验：
- `python scripts/check-deps.py`
- `python scripts/check-routes.py`
- `python scripts/check-style-syntax.py`
- `python scripts/lint-appx.py`
- `node --experimental-vm-modules --no-warnings --test scripts/test-mine-menu-regressions.cjs`
- `node --experimental-vm-modules --no-warnings --test scripts/test-update-regressions.cjs`
- `node --experimental-vm-modules --no-warnings --test scripts/test-identity-regressions.cjs`
- `node --experimental-vm-modules --no-warnings scripts/test-review-regressions.cjs`
