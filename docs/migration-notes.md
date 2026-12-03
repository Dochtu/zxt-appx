# 智巡通 · uni-app x 蒸汽模式（新工程）

> 本工程是 `campus-safety-app-master`（uni-app 经典版）的迁移目标工程。
> 迁移方案与排期见 `../campus-safety-app-master/deliverables/uni-app-x迁移执行方案-20261101.md`。

## 一、当前状态：**全部页面迁移完成**（26 条路由，B1–B4 收口）

已完成（可直接在 HBuilderX 打开运行）：

- 工程骨架：`manifest.json`（蒸汽模式）、`pages.json`、`main.uts`、`App.uvue`
- 设计令牌：`uni.scss`（平移自老工程 `_tokens.scss`，**只放字面量变量，无 @import**）
- 全局基座：`styles/base.scss`（工具类 + 按钮 / 卡片 / 列表行，内含 @font-face，无 @import）
- 图标方案：`styles/_icon.scss` + `components/app-icon`（unicode 直显，替代 `::before`）
- 四个替代组件：`app-field`（替代 `uni-easyinput`）、`app-list-item`（替代 `uni-list-item`）、`app-swipe-cell`（替代 `uni-swipe-action`）、`app-icon`
- 基座验证页：`devtools/bootstrap/index.uvue`（含一键自检；**已移出 pages，不参与编译**，需要时挪回 `pages/bootstrap/index.uvue` 并注册路由）
- **工具层：`utils/`（56 个 js）+ `api/`（12）+ `store/`（4）+ `config.js` 已就位**，import 全部可解析、语法 0 失败
  （注：老工程的 `permission.js` **不再平移**——蒸汽模式守卫是 `utils/permission-guard.js`，见审计 P1-14）
- 弹窗层重做：`app-dialog`（替代 AppDialog）+ `app-agreement-guide`（替代 AgreementGuide）+ `utils/app-dialog.js` 改为共享状态，不再依赖 `$refs` 找宿主
- 路由守卫：`utils/permission-guard.js`，带 `uni.addInterceptor` 特性探测，不可用时不阻断启动
- **B1 已完成**（含登录、我的及其子页、协议、外链等）；**B2 已完成 3 页**（home / ledger / notice）
- **B3 组件层已全部就位**（4 个）：`app-time-wheel-picker`、`app-signature-pad`、`app-safety-form-table`（877 行，8 种块类型 schema 渲染器）、`app-safety-role-form`（377 行，首个消费 `useSafetyFormPage` 适配器的组件）
- **B3 页面已完成 7 页**：`safety/fill`（343）、`taskReply`（379）、`safety/dailyReview`（876）、`safety/archive`（896）、`safety/formDetail`（1,084）、`work/index`（1,683）、`work/publishtask`（1,838）
- **B4 页面已完成 3 页**：`college`（764）、`cycleInspection`（932 + 外置样式 634）、`danger`（119，实为弹窗组件 → `app-danger-modal`）
- **tabBar 已配置**（首页 / 安全管理 / 我的）：三个 tab 页均已迁移完成，图标复用老工程 `static/images/tabbar/`。
- **已恢复成正常前端流程**（迁移收尾完成）：
  - `pages.json` 启动页 = `pages/home/index`（与老工程一致）
  - 登录成功落地页 `HOME_PAGE` = `/pages/home/index`
  - `utils/permission-guard.js` 的 `MIGRATION_MODE = false` —— 未登录时任何非白名单跳转打回登录页；已登录不允许回登录页（回跳到首页）
  - `App.uvue` 冷启动补登录检查（守卫只拦"跳转"，拦不住"启动就落在首页"）
  - `pages/bootstrap/index` 调试页源码在 `devtools/bootstrap/index.uvue`，**已从 pages.json 移除**；
    需要时挪回 `pages/` 并注册路由即可（2026-11-03 审计 P1-12）
- **路由自检**：26 条 `pages.json` 路由全部指向真实文件；全库 `url: '/pages/...'` 跳转无一条指向不存在的页面

### 1.0 路由覆盖审计（老 38 条 → 新 26 条）

老工程 `pages.json` 共 38 条路由，新工程注册 26 条（含新建的 `bootstrap`）。差集 14 条逐条都有结论：

| 老路由 | 结论 | 依据 |
|---|---|---|
| `pages/login` | **已迁** | 老工程是单文件 `pages/login.vue`，新工程按目录规范改成 `pages/login/index`，同一条路由 |
| `pages/register` | 删除 | 注册功能下线，登录页入口一并移除 |
| `pages/mine/info/edit` | 删除 | 编辑资料并入 `mine/info` |
| `pages/mine/setting/index` | 删除 | 应用设置无入口 |
| `pages/mine/help/index` | 删除 | 常见问题无入口 |
| `pages/mine/inspection/index` | 删除 | 巡检概览无入口 |
| `pages/common/textview/index` | 删除 | 唯一入口是「常见问题」，后者本身不可达（连带拖死） |
| `pages/checkpoint/checkpoint` | **迁为组件** | `components/app-checkpoint-popup`（被 `publishtask` 当弹窗用，不需要独立路由） |
| `pages/danger/danger` | **迁为组件** | `components/app-danger-modal`（被 `app-checkpoint-popup` 当弹窗用） |
| `pages/safetyInspection/networkInspector` | 删除 | 23 行薄壳，只渲染一张不带门禁的表单 |
| `pages/safetyInspection/safetyOfficer` | 删除 | 275 行，但安全员本人走 `work/index` 的 isAssigned 分支，永远到不了这里 |
| `pages/safetyInspection/safetyDirector` | 删除 | 24 行薄壳 |
| `pages/safetyInspection/firstResponsible` | 删除 | 24 行薄壳 |
| `pages/taskRecord/index` | 删除 | 402 行「整改记录」，**全库只有 pages.json 注册 + 两处注释提到它**，没有任何 `navigateTo` / 推送别名指向 → 老工程里就是死页，疑似被 `safety/my` 与 `ledger` 取代 |

> 上表里"无入口"的判定方法不是逐个 grep 单层引用，而是从 tabBar + 首页 + 推送别名出发，
> 沿页面跳转建图做 BFS 再扣掉不可达节点 —— 单层 grep 会漏掉"入口本身也不可达"的连带死页。

**再裁掉 4 页**：`safetyInspection/` 下的 networkInspector / safetyOfficer / safetyDirector / firstResponsible（共 346 行）。
~~判定依据：它们只被 `utils/safety-role.js` 的 `page` 字段引用，而该字段没有任何消费者。~~
> **这条判定当时是错的，已更正**：`page` 字段确实有消费者 —— `pages/work/index.vue` 的 `openRole()`
> 就是 `uni.navigateTo({ url: role.page })`，管理员在工作台点角色卡片会跳过去。
> 之所以没被 grep 到，是因为当时只搜了 `.page` 的「字面点」形态，而实际写法是 `role.page`。
>
> 从**结果**看这 4 页仍可删，但理由必须换成内容判断：3 个是 23 行的薄壳，1 个是 275 行的安全员版
> （而安全员本人走的是 `work/index` 的 isAssigned 分支，永远到不了那一页）。也就是说它们
> 对唯一的使用者（管理员）等价于"渲染一张不带门禁的表单"。
> 现在的实现：管理员点角色入口 → 在 `work/index` 页内用底部卡片打开该角色表单，`page` 字段已从
> `utils/safety-role.js` 删除（留着会让后来者以为还有路由可跳）。**不再重建 4 个路由。**
- **B3 已开工：mixin 适配层就绪** `utils/use-safety-form-page.js` —— 把 1,302 行选项式 mixin 转成 composable，
  原文件一行未改（蒸汽模式不支持 mixin，但重写这 1,302 行的风险远高于适配）
- **B2 已闭环**（7 页）：首页、台账、通知、任务详情、待我确认、我方记录、任务中心；子组件全部复用，未出现逻辑复制
- `notice` 拆成 `app-notice-list`（组件）+ `pages/notice`（页面壳）：它老工程里既是页面又被 `work/index` 当组件用，不拆就会复制两份逻辑
- `safety/my` 的导航栏「管理」按钮改为页内工具条：老实现用 `uni.setTitleNViewButtonStyle` 改原生导航栏，那是 App-Plus 专属 API，uni-app x 没有
- `taskView` 的三个展示子组件（91+56+33 行）合并为 `app-task-detail`：三者都只做纯展示且共用同一份 scss，拆开只会让样式在 isolated 作用域里各复制一遍
- **业务裁剪（共删 6 页）**：`注册`、`巡检概览`、`编辑资料`、`应用设置`、`常见问题`、`浏览文本`。
  判定方法不是逐个 grep，而是**传递性可达分析**：从 tabBar + 首页 + 推送别名出发，沿页面间的跳转建图做 BFS，
  再扣掉不可达节点。结果与人工判断一致，但多找出一页 —— `浏览文本` 的唯一入口是 `常见问题`，
  而后者本身不可达，所以它是被连带拖死的一页（只 grep 单层引用会漏掉这种）。
  清理时同步处理了登录页注册入口、路由守卫白名单、推送禁用路径三处引用。
- C 类三个文件已处置：`signature.js` 与 `safety-excel-export.js` 已按 uni-app x 重写，`qr-decoder.js` 废弃
- canvas 兼容层：`utils/canvas.js`（实测 `createCanvasContext`/`canvasToTempFilePath` 缺失，统一封装 + 降级）
- **`gap` 不被 ucss 支持**（`work/index` 一次撞上 12 处）：编译通过、控制台无警告、样式表里声明也还在，
  只是间距恒为 0 —— 表现为"所有元素挤成一团"，第一反应是"style 没生效"。替代写法是子元素 `margin-right`
  （wrap 场景再加 `margin-bottom`）。已加 **E12** 规则，全库扫描剩余 `publishtask`（10 处）、
  `cycleInspection`（10 处）等历史样式。
- **图标名的收敛**：老工程用了 26 个 `uni-icons` type 名，而 iconfont 只有 19 个字形。别名表集中放在
  `components/app-icon`（`ALIASES`），箭头族靠 `transform: rotate()` 复用同一个右箭头（`down`/`up`/`bottom`），
  加号与勾号直接用字符本身。**不在各页面硬编码映射** —— 否则同一类图标会在不同页面映射成不同结果。
- **`async/await` 是可用的，早期"必须改 Promise 链"的标注过度保守**：`bootstrap`、`app-home-dashboard`、
  `ledger`、`login` 的真实代码都在 `await`。所以 `checkpoint`（6 个方法都是 await + try/finally）与
  `publishtask` 保留了原写法 —— 手改成链式只会引入错误。`work/index` 那批已改成链式的也不必回改。
- **`app-icon` 的别名表**（`ALIASES`）是图标名的唯一收敛点：老工程 26 个 `uni-icons` type 名 → 本项目 19 个字形。
- **`pages/cycleInspection` 的「新增待巡任务」整块未迁**：老文件的 FAB 与表单弹层条件都是 `v-if="false"`
  （产品停用），约 180 行模板 + 250 行脚本不可达。契约工具 `utils/point-task-form.js` /
  `utils/point-task-remove.js` 完好，日后恢复只需把老文件的表单段落取回。
- **`pages/college` 的 400 行归一化搬到了 `utils/college-overview.js`**：那部分是「按候选键列表逐个试」的
  动态键逻辑，在 UTS 类型化的 `.uvue` 里容易卡编译；放普通 `.js` 零风险，页面只剩取数与聚合。
- **`utils/app-scan.js` 取代自研 `ScanModal`（301 行）**：那个组件的相机 UI 全在 `v-if="isH5"` 里，
  App 端本来就只调 `uni.scanCode` 然后 emit —— 一个函数即可等价。
- 校验脚本：`lint-appx.py`（12 条硬规则）、`check-deps.py`、`sync-utils.py`、`gen-agreement-data.py`

### 1.1 工具层风险分级与处置（详见 `../campus-safety-app-master/deliverables/uni-app-x-工具层平移清单.csv`）

| 等级 | 数量 | 行数 | 处置 |
|---|---|---|---|
| A 直接平移 | 58 | 11,495 | 已复制 |
| B 平移后验证 | 5 | 1,762 | 已复制，待运行时验证（见 1.2） |
| C 需重写 | 3 | 1,081 | **已全部处置，见 1.3** |
| 生成 | 1 | 384 | `agreement-data.js` |

校验状态：**66 个 .js、124 条 import 全部可解析，语法校验 0 失败**（`python scripts/check-deps.py`）。

### 1.2 B 类待验证项（不阻塞搬迁，但不能带上线）

| 文件 | 待验点 | 为什么必须验 |
|---|---|---|
| `permission.js` | `uni.addInterceptor` 是否生效 | 全局路由守卫，不生效等于鉴权页可被绕过 |
| `utils/watermark-helper.js` | `createCanvasContext` / `canvasToTempFilePath` 的 API 子集与回调时机 | 老代码注释已记录「部分机型、切后台后回调不触发」 |
| `utils/safety-form-page.js` | 组合式改造时的字段归属 | 三类核心表单的公共逻辑，1,303 行 |
| `utils/agreement-content.js` / `agreement.js` | JSON 已转 JS 模块，正文渲染是否一致 | 合规文档，显示异常等于合规风险 |

### 1.3 C 类处置结果

| 文件 | 原阻塞点 | 处置 |
|---|---|---|
| `utils/signature.js` | `plus.io` + `FileReader` | **已重写**：改用 `uni.getFileSystemManager().readFile({ encoding: 'base64' })`；对外 API 不变，仅删掉小程序分支 |
| `utils/safety-excel-export.js` | `plus.io` + `document` + `createObjectURL` | **已重写**：上方 630 行排版逻辑原样保留，仅替换 197 行落盘 I/O（`writeFile` base64 → `USER_DATA_PATH/safety-export/`）；`openDocument` 做特性探测而非假设存在 |
| `utils/qr-decoder.js` | jsQR + DOM canvas | **废弃不迁移**：本就是 H5 专用，App 端用内置扫码（MLKit） |

> 关键收益：`safety-form-page.js`（1,303 行核心表单 mixin）此前被 Excel 导出阻塞，现已解锁，**B3 核心表单批次可按原计划进入**。
## 二、如何打开与验收

**先跑三道静态闸门**（改完任何页面都该跑，全部 0 ERROR 再进真机）：

```bash
python scripts/lint-appx.py      # 15 条 ucss / 蒸汽模式硬规则
python scripts/check-deps.py     # 依赖可解析、具名导出、语法
python scripts/check-routes.py   # 路由与跳转一致性、孤儿页
```

再进真机：

1. HBuilderX（5.21+，本机为 5.33）→ 文件 → 打开目录 → 本目录
2. 项目图标应为**圆形**（方形 = 未被识别为 uni-app x 项目，检查 `manifest.json` 的 `uni-app-x` 节点）
3. manifest 可视化界面核对：蒸汽模式已勾选、包名 `com.campussafety`、图标、iOS 最低版本
4. 运行 → 运行到 Android 真机 → 打开「基座验证」→ 点「运行全部自检」→ 截图
5. iOS、鸿蒙（API 20+）各重复一次

**B0 通过标准**：三端自检全绿 + 19 个图标无方块 + 长列表滚动无明显掉帧 + 侧滑可用。
## 三、十三条硬规则（提交前必须满足）

1. 样式只写单 class 选择器，禁止 tag / `#id` / `[attr]` / 后代选择器
2. 禁止 `scoped`（非 web 平台不支持）
3. 文字必须包在 `<text>` 内，样式写在 `<text>` 上（样式不继承）
4. 禁止 `::before` / `::after`（用 `app-icon` 或真实节点）
5. 禁止 `plus.*`
6. 禁止选项式 API 与 mixin（一律 `<script setup>` + composable）
7. 禁止 `page {}` 选择器（页面底色配在 `pages.json`）
8. 条件编译：删 `MP-WEIXIN` 块、改写 `APP-PLUS` 块、保留 `H5` 块
9. **样式表之间禁止 `@import`**：`uni.scss` 只能写字面量变量；公共样式一律内联。`uni.scss` 会被注入每个页面样式块，相对路径 `@import` 会按**目标页面目录**解析 → 编译报 `[plugin:uts] Can't find stylesheet to import`（已踩，见 `lint-appx.py` 的 E7）
10. **禁止老 uni-app 专有 API**：`uni.upx2px` 在 uni-app x 不存在（是 `uni.rpx2px`），换算一律走 `@/utils/rpx.js`；`uni.getSystemInfo*` 同样不可用（应改用 getDeviceInfo / getAppBaseInfo / getWindowInfo）；**但 `uni.createSelectorQuery` 实测可用**（基座页探测 ●），已从禁用列表移除。这类错误**只在运行时报出**，靠 E8 静态拦截（已踩）
11. **模板只能引用脚本里存在的变量**：重构 `script` 时把 `computed` 删了、模板还在用，运行到该页就 `ReferenceError`。E9 会静态比对模板表达式与脚本定义（含 `defineProps` 的键名、`v-for` 局部变量），已用探针验证有效
12. **`background-image` 只有三种受限写法会静默失效**（官方文档 + 真机双重验证）：
    - `url()` 背景图：**App 平台原生不支持**，只接受 `linear-gradient` / `none`
    - 角度（`135deg`）：只接受 `to right` / `to bottom right` 等**方向关键字**
    - 颜色停靠点超过两个：只支持 `<color-start>, <color-stop>`
    正确写法：`linear-gradient(to bottom right, #1d6df2, #2378ff)` + `background-color` 兜底。E10 已静态拦截这三种
13. **`align-items` 只接受 `center | flex-start | flex-end | stretch`**：`baseline` / `start` / `end` 会被静默丢弃并回落到默认值（已踩，真机 CSS ERROR）。单行文本的「基线对齐」用 `flex-end` 近似

提交前跑（三条全绿才可合入）：

```bash
python scripts/lint-appx.py     # 八条硬规则
python scripts/check-deps.py    # 依赖可解析 + 导出存在性 + 语法
python scripts/sync-utils.py    # 仅在看工具层分级时用，默认不覆盖已有文件
```

任一脚本退出码非 0，不得合入。
## 四、与老工程的写法差异（易踩）

| 场景 | 老工程 | 本工程 |
|---|---|---|
| flex 默认方向 | 浏览器默认 `row` | ucss 默认 `column`，横排必须显式 `flex-direction: row` |
| `box-sizing` | 默认 `content-box` | 默认 `border-box` |
| `min-width/height` | 默认 `auto` | 默认 `0px`（弹性布局塌陷高发） |
| 页面底色 | `page { background }` | `pages.json` 的 `backgroundColor` |
| 1px 分割线 | `::after` + `transform: scale(.5)` | 真实节点 + `border` / 高度 1rpx 的 view |
| 图标 | `icon-xxx::before { content }` | `<app-icon name="user" />` |
| 弹层 | `uni-popup` + z-index | `page-container` / `dialogPage`（z-index 仅同层兄弟生效） |
| 全局插件 | `app.config.globalProperties.$tab` | 显式 import（蒸汽模式无 `this`） |
| 组件内用全局 class | 可以 | **不可以**（样式隔离 2.0，组件默认 isolated，需组件内自带样式） |
## 五、图标映射（uni-icons → app-icon）

老工程大量使用 `uni-icons`（95 处）与 `icon-xxx::before`（16 处），本项目只有 20 个 glyph。
页面迁移时按语义就近映射，**不要为一个图标引入整套字体**；确实缺字形时按下面的「补字形」流程加，不要乱借用。

| 老用法 | 新写法 |
|---|---|
| `uni-icons type="person-filled"` | `<app-icon name="user" />` |
| `uni-icons type="phone-filled"` | `<app-icon name="password" />` |
| `uni-icons type="email-filled"` | `<app-icon name="service" />` |
| `uni-icons type="auth-filled"` | `<app-icon name="code" />` |
| `uni-icons type="staff-filled"` | `<app-icon name="people" />` |
| `uni-icons type="calendar-filled"` | `<app-icon name="version" />` |
| `uni-icons type="settings-filled"` | `<app-icon name="setting" />` |
| `uni-icons type="help"` / `info` | `<app-icon name="help" />` |
| `uni-icons type="notification-filled"` | `<app-icon name="bell" />` |
| `uni-icons type="arrowright"` / `.icon-right` | `<app-icon name="right" />` |
| `uni-icons type="refreshempty"` | `<app-icon name="refresh" />` |
| `uni-icons type="trash"` / `scan` / `plus` | **无对应**：用文字按钮，或先补 glyph 再迁移 |

可用 glyph 全集（20 个）：`user password code setting share edit version service friendfill community people dianzan right logout help bell github aixin clean refresh`

### 补字形（已做过一次，可复用）

`bell` 就是后补的：字体原本没有铃铛，通知入口只能借 `help` 渲染成问号，语义完全不对。
做法是用 `fontTools` 往 `static/font/iconfont.ttf` 里追加一个私有区码位（`\ue617`），
不用为一个小图标引入第二套字体：

```python
from fontTools.ttLib import TTFont
from fontTools.pens.ttGlyphPen import TTGlyphPen

f = TTFont('static/font/iconfont.ttf')
pen = TTGlyphPen(None)
pen.moveTo(...)          # 用 pen 画轮廓，坐标按 unitsPerEm=1024 给，水平中心用 512
f['glyf'].glyphs['bell'] = pen.glyph()
f['hmtx'].metrics['bell'] = (1024, 0)   # ★ (advanceWidth, leftSideBearing)，lsb 必须是 0
order = f.getGlyphOrder() + ['bell']
f.setGlyphOrder(order)
f['glyf'].glyphOrder = order            # ★ 必须同步，否则保存时报 numGlyphs 断言失败
f['cmap'].tables[0].cmap[0xe617] = 'bell'
f.save('static/font/iconfont.ttf')
```

> ★ **`hmtx` 第二个值是 leftSideBearing，本字体所有字形都填 0**。填成非 0 会让字形整体横向偏移，
> 在 `44rpx` 的 `<text>` 里直接**被裁掉一半**（bell 第一次就踩了：填 480 → 右半不可见）。
> ★ **字形水平要居中**：让 `xMin` 与 `1024 - xMax` 相等（本字体现有字形都是这样，如 help 64/64）。
> 中心点取 `512` 而不是 `480`，否则会偏左一圈。
> ★ 改字体是二进制操作，**不能重复跑**（会重复追加字形）。先 `assert 'bell' not in f.getGlyphOrder()`；
> 修正已有字形时则 `assert 'bell' in ...` 后**替换** `glyf.glyphs['bell']`，不要动 glyphOrder。
> ★ 码位从 `\ue617` 往后用，避开已有的 `e601 e604 e607 e60c e616 e61d e628 e63f e699 e6cc e6ff e726 e736 e739 e741 e7ae e7eb e8b2 ec7f`。
> ★ 画完务必双尺寸验证：140px 看形状，44px 看是否清晰、内容 bbox 是否贴边（贴边即有裁切风险）。
## 六、技术假设验证结论（逐条结案）

迁移期间每条都撞过真机，下面是**结论**，不再是待验项：

| # | 假设 | 结论 |
|---|---|---|
| 1 | `vapor-default-script-lang: "js"` 生效 | ✅ 成立。全部 26 页都用纯 JS 写在 `<script setup>` 里，无需 `lang="js"` |
| 2 | `@font-face` 在 App 端可加载 ttf | ✅ 成立。基座页 19 个字形正常显示 |
| 3 | `uni.upx2px` 可用 | ❌ **不存在**（`TypeError: uni.upx2px is not a function`）。正确 API 是 `uni.rpx2px`，统一走 `utils/rpx.js` 三层降级 |
| 4 | easycom 识别 `components/app-xxx/app-xxx.uvue` | ✅ 成立。20 个组件全部免 import |
| 5 | `input` 的 `placeholder-class` 生效 | ✅ 成立（`publishtask` 三处输入框都在用） |
| 6 | `app-android.distribute.packagename` 被识别 | 待发布时确认（不影响运行） |
| 7 | `pages.json` 的 `backgroundColor` 生效 | 待真机确认（各页根节点另有背景色兜底，不成立也不白屏） |
| 8 | `position: fixed` 可用 | ✅ 成立。弹层 / 底部操作栏共 7 处，未发现异常 |
| 9 | `uni.exit()` 可用 | 待真机确认（协议拒绝路径） |
| 10 | `uni.addInterceptor` 可用（路由守卫） | ✅ 确认可用（真机探测 ●，守卫实际拦过跳转） |
| 11 | canvas 用法 | ✅ 头像裁剪全链路跑通。**API 形态与老工程完全不同**：不存在 `createCanvasContext` / `canvasToTempFilePath`；只有 `createCanvasContextAsync({id, component, success})` → `ctx.getContext('2d')` 绘制 → `canvasContext.toDataURL()` 导出 base64 → `dataUrlToFile()` 落盘。且 canvas 是 **W3C 规范**：属性赋值（`ctx.fillStyle=`）而非 `setFillStyle`，没有 `ctx.draw()` 提交动作 |
| 12 | `uni.rpx2px` 可用 | ✅ 可用（见 #3） |
| 13 | `background-image` 能力边界 | App **不支持** `url()`（只接受 `linear-gradient` / `none`）；`linear-gradient` **只接受方向关键字 + 两个颜色停靠点**，角度（`135deg`）与三色停靠点都会被静默丢弃；`background-size` 不存在 |
| 14 | uni-ui 组件能否用 | ❌ **x 版没有**。`uni-datetime-picker`、`uni-swipe-action`、`uni-easyinput`、`uni-list`、`uni-icons` 全部不可用，已分别替换为自研 picker 组合 / `app-swipe-cell` / `app-field` / `app-list-item` / `app-icon` |
| 15 | `uni.scanCode` 可用 | ✅ 可用，且是 App 端唯一扫码入口（老工程 301 行自研 `ScanModal` 的相机 UI 本来只在 H5 分支渲染） |

### 6.1 ucss 能力边界（全部为「静默失效」——编译通过、无警告、样式表里声明还在）

这一节是迁移期最贵的教训：这些问题**不会报错**，只会表现为"样式没生效"或"内容看不见"。

| 特性 | 表现 | 替代 | lint |
|---|---|---|---|
| **`vh` / `vw` 视口单位** | **编译期硬错误**：`property value '100vh' is not supported` | 页面根节点 `flex: 1`；其余用 `%`（仅 height/width 支持）或 px/rpx | E15 |
| **`display` 的值** | **编译期硬错误**：只有 `flex` / `none`，`block`/`inline`/`grid` 全不支持（uvue 默认即 flex） | 本来就不需要 `block`：flex 列的直系子节点天然独占一行 | E16 |
| **`min-height` / `max-height` 用 `%`** | **编译期硬错误**：这两个属性只接受 length（px/rpx/数字） | 改 px/rpx，或用 `flex:1` 撑开 | E17 |
| `gap` | 间距恒为 0，元素全挤在一起 | 子元素 `margin-right` / `margin-bottom` | E12 |
| `display: grid` / `grid-template-*` | 多列塌成一列 | `flex` + `flex:1` / 百分比 | E13 |
| `min()` / `max()` / `clamp()` | 整条声明被丢弃（高度变 auto） | 写成确定数值 | E13 |
| `overflow-y/x: auto\|scroll` | **内容被裁掉且无法滚动** | `<scroll-view direction="vertical\|horizontal">` | E14 |
| `align-items: baseline` | 回落到默认值，纵向对齐错位 | `flex-start` / `center` / `flex-end` | E11 |
| 关系选择器（`.a .b` / `.a > .b` / `.a + .b`） | 整条规则被丢弃 | 平铺成独立类名，模板里按条件加类 | E1 |
| 标签 / `#id` / `[attr]` / `*` 选择器 | 整条规则被丢弃 | 一律用 class | E2 |
| `::before` / `::after` / `:hover` / `:active` / `:last-child` / `:first-of-type` | 整条规则被丢弃 | 用真元素 + 条件类名 | E3 |
| `background-image: url()` | 声明被丢弃（白底） | 放 `<image>` 或用纯色 | E10 |
| `linear-gradient(135deg, ...)` | 声明被丢弃 | `to bottom right` + 两色 | E10 |
| `flex: 0 0 64rpx` 三值简写 | 支持不稳 | `width` + `flex-shrink: 0` | — |
| `border-color` 四值简写 | 支持不明 | 四个 `border-*-color` 分别写 | — |

**长度单位白名单**（官方文档核实）：`px` / `rpx` / 无单位数字；`height` `width` 另接受百分比；`min-*` `max-*` 只接受 length。
`vh` `vw` `em` `rem` `pt` 全部不支持。**注意 `calc()` `var()` `env()` `rgb()` `url()` 是支持的**（属"css 方法"，与单位是两回事）。

## 七、目录约定

```
components/app-xxx/app-xxx.uvue   组件一律 app- 前缀，与老工程组件目录隔离，避免搬迁时命名冲突
styles/base.scss                   全局样式唯一入口（禁止再有 @import）
pages/<业务域>/index.uvue         与老工程 pages 结构保持一致，便于按批次对照搬迁
utils/ api/ store/                从老工程平移，物理拷贝（不要跨工程 import）
scripts/                          与工程同生命周期的一次性工具：
  lint-appx.py                    十五条硬规则校验（E1–E14 + W1/W2）
  check-deps.py                   依赖可解析 + 具名/默认导出校验 + 资源导入 + node 语法校验
  check-routes.py                 路由/文件一致性、tabBar 注册与图标、全库跳转目标、孤儿页
  sync-utils.py                   工具层分级与 A 类复制（老工程 → 本工程）
  gen-agreement-data.py           agreement-data.json → agreement-data.js
```
## 七点四、相册与相机权限

选择头像/拍照需要媒体读取权限，`manifest.json` 的 `app-android.distribute.permissions` 已补：

```
READ_MEDIA_IMAGES                                   Android 13+
READ_EXTERNAL_STORAGE (maxSdkVersion=32)            Android 12 及以下
```

iOS 已补三条隐私描述（App Store 审核硬性要求）：
`NSPhotoLibraryUsageDescription` / `NSCameraUsageDescription` / `NSPhotoLibraryAddUsageDescription`。

> ★ **权限写在 manifest 里，热更新不生效**：改完必须重新「运行到 Android 基座」或重新打包，
> 否则相册仍然打不开。这是本次踩坑的直接原因。

## 七点五、发布前必须确认的开关（2026-11-03 审计后已全部处理）

| 项 | 位置 | 现状 | 说明 |
|---|---|---|---|
| `MIGRATION_MODE` | `utils/permission-guard.js` | `false` | ✅ 已关闭（此前本文档写「现状 true」是文档漂移）。迁移期放开是因为没有 tabBar，页面靠基座页导航直达 |
| `pages/bootstrap` 路由 | `pages.json` | **已移除** | ✅ 调试页源码移到 `devtools/bootstrap/index.uvue`（不在 pages 下，不参与编译）。需要时把它挪回 `pages/bootstrap/index.uvue` 并在 `pages.json` 注册即可 |
| `config.baseUrl` | `config.js` | 仓库默认 `https://zxt.shicihui.site`；**本工作副本为 `https://app.zxtong.site`** | ✅ 已从明文 http 裸 IP 改回线上 https。**禁止**再改成 http/裸 IP/穿透地址。两份副本地址不一致属已知差异，合并时本地值被保留 |
| `config.debugMedia` | `config.js` | `false` | ✅ 已关闭，release 不再打印图片完整 URL |
| iOS AIGC 隐藏（条件编译 `APP-IOS`） | `pages/work/publishtask/publishtask.uvue`、`api/imageAnalysis.js` | **iOS 已隐藏**；Android / 鸿蒙 / H5 保持原样 | ⚠️ 生成式 AI 备案未完成期间的 App Store 上架版本：iOS 端不编译「AI 隐患识别」入口、文案、弹窗与接口模块。备案完成后恢复方式见下方说明 |

> ⚠️ **iOS 上架版本专项（2026-11）**：中国区 App Store 要求生成式 AI 功能提供备案号，
> 为不阻塞上架，本版本仅在 iOS 端隐藏「AI 隐患识别」，Android 与其它平台功能不变。
>
> 实现采用**编译期条件编译** `// #ifndef APP-IOS` / `<!-- #ifndef APP-IOS -->`：
> `publishtask.uvue` 中的两处 placeholder 文案、两处「AI识别生成」标记、批量/单张识别按钮、
> 上传成功后的 AI 询问弹窗、全部 AI 识别逻辑，以及 `api/imageAnalysis.js` 整个模块，
> 在 iOS 编译产物中均不存在。照片上传、水印、检查点、派单、提交等主链路不受影响。
>
> **不要用运行时开关替代**：那只会隐藏按钮，接口路径与 AI 字样仍留在包里，
> 且远程可开启的隐藏功能还会触及 App Review 2.3.1（隐藏/未申报功能）。
>
> 备案通过后恢复 iOS 功能：去掉 `publishtask.uvue` 与 `api/imageAnalysis.js` 中全部
> `APP-IOS` 条件编译标记（4 组模板注释 + 6 组脚本注释 + 接口文件首尾 2 行），
> 并把两处 `:placeholder` 绑定改回原静态文案即可。改动前请同步核对 App Store
> 截图、描述、关键词与审核问卷，确保口径一致。

## 七点六、应用标识与签名在哪（为什么源码视图看不到）

uni-app x 重写了 manifest schema，**平台侧的身份与证书不再写进 `manifest.json`**。找东西时按下表定位，不要以为是迁移丢了：

| 标识 | 老工程位置（uni-app 经典版） | 新工程位置（uni-app x） |
|---|---|---|
| DCloud AppID `__UNI__A2BDC73` | `manifest.json` → `appid` | 同左，未变 |
| Android 包名 `com.campussafety` | `app-plus.distribute.android.packagename` | `manifest.json` → `app-android.distribute.packagename` |
| 鸿蒙包名 `com.campussafety.hy` | `app-harmony.distribute.bundleName` | 同左，留在 `manifest.json` |
| **iOS Bundle ID `io.dcloud.zhixuntong`** | `app-plus.distribute.ios.id` | ❌ 不在项目文件。uni-app x 的 `app-ios.distribute` 无此字段，归 DCloud 开发者中心 → 应用 → **各平台信息**（云端托管，云打包时读取） |
| **鸿蒙签名证书**（p12/cer/p7b + 密码） | `app-harmony.distribute.signingConfigs.release` | ❌ 不在 manifest。改由 `harmony-configs/build-profile.json5` 整文件覆盖，见 `harmony-configs/README.md` |
| **华为 AGC App ID `6917620272232526534`** | 不在 manifest（在 `agconnect-services.json`） | 同左，本就不属于项目文件 |
| iOS 证书 / 描述文件 | `app-plus.distribute.ios` 云端证书 | 同左，DCloud 云端托管 |

> ★ iOS Bundle ID 必须保持 `io.dcloud.zhixuntong` 不变，否则 App Store 会当成另一个应用，老用户无法覆盖升级。
> ★ `harmony-configs/build-profile.json5` 含密码密文，已在 `.gitignore` 中排除，**不要提交**。

## 七点七、消息推送（UniPush 2.0）

老工程的推送已整体迁移过来，**只有两处写法必须按 uni-app x 改**，其余逻辑原样保留（`utils/push.js` 与老工程逐行对齐，仅新增/修改内容见下）。

### 1. manifest 四端模块（已配好）

uni-app x 要求**每个平台的 `distribute.modules` 独立勾选**，只在 `app.distribute` 里写一次不生效：

| 节点 | 状态 |
|---|---|
| `app.distribute.modules.uni-push` | ✅ 原有 |
| `app-android.distribute.modules.uni-push` | ✅ 本次补（此前是 `{}`，Android 端实际不会启用推送） |
| `app-ios.distribute.modules.uni-push` | ✅ 本次补（此前整个 `modules` 节点缺失） |
| `app-harmony.distribute.modules.uni-push` | ✅ 原有 |

> 老工程的 `app-plus.distribute.sdkConfigs.push.unipush`（`version: 2` / `offline: true` / `icons.small`）在 uni-app x 里**没有对应字段**：
> `version` 恒为 2（uni-app x 不支持 uni-push 1）；`offline` 与厂商通道改在 DCloud 后台 UniPush 2.0 里配。

### 2. 通知图标（Android 必看）

Android 5.0+ 的通知小图标**只取 PNG 的 alpha 通道并强制染色**，彩色图进通知栏就是一个色块。
老工程把彩色插画 `static/LM.png` 填在 `icons.small.hdpi` 位，真机显示是个方块，这次按规范重做：

```
nativeResources/android/res/
  drawable-ldpi/    push.png 48   push_small.png 18
  drawable-mdpi/    push.png 64   push_small.png 24
  drawable-hdpi/    push.png 96   push_small.png 36
  drawable-xhdpi/   push.png 128  push_small.png 48
  drawable-xxhdpi/  push.png 192  push_small.png 72
  drawable-xxxhdpi/               push_small.png 96
```

`push.png` 是彩色大图；`push_small.png` 是**白色剪影 + 透明背景**，取自应用图标、裁掉底部「智巡通」文字（小尺寸下会糊成噪点）。
重新生成：`python scripts/gen-push-icons.py`（幂等，换 logo 后重跑即可）。

### 3. 代码入口（已接好）

| 位置 | 做什么 |
|---|---|
| `App.uvue#onLaunch` | `initPush()`：申请通知权限 + 注册 `onPushMessage` + 取 cid |
| `App.uvue#onAppShow` | 已登录时 `bindPushClientId()`，覆盖 cid 轮换 / 换账号 |
| `pages/login/index.uvue` | 登录成功后 `bindPushClientId()`，并 `restorePushRedirect()` 恢复被登录拦截的推送落点 |
| `store/modules/user.js` | 登录绑 cid、登出解绑 |
| `utils/push.js` | 消息解析、落点白名单校验、本地通知、角标刷新 |

两处 uni-app x 适配（改动都带注释）：

1. `uni.onPushMessage(cb, { requestPermission: true })` —— HBuilderX 5.25+(Android) / 5.31+(鸿蒙) 起**不再默认申请通知权限**，不传这个参数用户永远收不到通知，且没有任何报错。
2. `parsePayload()` 增加 `toJSONString()` 分支 —— uni-app x 回调里的 `data`/`extra` 是 `UTSJSONObject`，直接对象展开在部分版本上取不到键。

### 4. ⚠ 合规：隐私同意之前不能调

`getPushClientId()` 会初始化个推 SDK 并采集设备信息。当前 `App.uvue` 与老工程一致先无条件调用，
**等隐私协议弹框（`App.uvue` 里的 TODO）落地后，必须把 `initPush()` 挪进「同意」回调**，否则应用商店审核会被驳回。

### 5. 后台还需要配（不在项目里，换人接手必查）

| 项 | 位置 |
|---|---|
| UniPush 2.0 开通、应用绑定 | DCloud 开发者中心 → 应用 `__UNI__A2BDC73` → UniPush 2.0 |
| Android 厂商通道（华为/小米/OPPO/vivo/荣耀） | 同上，各厂商后台申请后回填 AppID / AppSecret / 包名 `com.campussafety` |
| iOS 推送证书（APNs） | DCloud 后台 iOS 平台信息，需在 Apple 侧开通 Push Notifications 能力，否则云打包报错 |
| 鸿蒙推送 | `harmony-configs/entry/src/main/module.json5` 的 `metadata.GETUI_APPID`（已配），包名 `com.campussafety.hy` 需与 AGC 一致 |

> ★ 推送模块属于**原生模块**，改动后热更新不生效，必须重新打自定义基座或整包。

## 七点八、Android 启动页图标（资源重名坑，已踩过）

Android 12+ 启动页中间的 logo 只能走**一条**路径，两边同时放会让 Gradle 直接构建失败：

```
[drawable-xxxhdpi-v4/uniappx_splashscreen_icon] app/res/drawable-xxxhdpi/...
[drawable-xxxhdpi-v4/uniappx_splashscreen_icon] wgtRoot/.../nativeResources/android/res/drawable-xxxhdpi/...
Error: Duplicate resources
```

`MergeResources` 把 `app/res`（由 manifest 生成）和 `wgtRoot/.../nativeResources`（项目原样拷入）合并，
**同名同类型的资源直接判定重复**，`packageReleaseResources` 任务失败。

| 路径 | 谁生成 | 说明 |
|---|---|---|
| `app/res/drawable-*/uniappx_splashscreen_icon.png` | `manifest.json` → `app-android.distribute.splashScreens.icon` | ✅ 当前采用 |
| `nativeResources/android/res/drawable-*/uniappx_splashscreen_icon.png` | 手放的原生资源 | ❌ 已移除，会与上面冲突 |

现在的配置（相对路径，**不要写 `F:/...` 绝对路径**，云打包在云端构建读不到本地盘）：

```
static/splash/splash-480.png   → xhdpi   480×480
static/splash/splash-720.png   → xxhdpi  720×720
static/splash/splash-960.png   → xxxhdpi 960×960
```

> ★ 规律：**manifest 里能配的资源（icons / splashScreens / 推送图标）不要再往 `nativeResources` 放同名文件**。
> `nativeResources` 只用于 manifest 表达不了的东西（`manifestPlaceholders.json`、额外 drawable、自定义铃声等）。

## 七点九、桌面角标（Badge）权限与 OPPO 接入

角标能力走 `uni_modules/xtf-brage`（内核是 ShortcutBadger）。**厂商权限不写进 manifest，角标一定不显示**，
而且角标权限属于原生声明，**改完必须重打自定义基座 / 整包，热更新不生效**（同七点四的坑）。

### 1. 已声明的权限（`app-android.distribute.permissions`）

| 厂商 / ROM | 权限 | 备注 |
|---|---|---|
| OPPO / 一加 / realme | `com.oplus.notification.permission.BADGE_DIGITAL` | **官方文档明确要求声明此项**（id=13844 §1.1）。它不是 runtime 权限，`pm grant` 报 `Unknown permission` 属正常，不代表没生效 |
| OPPO（旧版 ColorOS） | `com.oppo.launcher.permission.READ_SETTINGS` / `WRITE_SETTINGS` | 旧 launcher 的 ContentProvider 会校验调用方 |
| vivo | `com.vivo.notification.permission.BADGE_ICON` | 桌面角标；走厂商通道时还要在 vivo 开放平台申请 VPush 角标权限 |
| 华为 | `com.huawei.android.launcher.permission.CHANGE_BADGE`（+ `READ_SETTINGS` / `WRITE_SETTINGS`） | |
| 荣耀 | `com.hihonor.android.launcher.permission.CHANGE_BADGE`（+ `READ_SETTINGS` / `WRITE_SETTINGS`） | 新荣耀独立包名，与华为的不通用 |
| 三星 | `com.sec.android.provider.badge.permission.READ` / `WRITE` | |

小米**不需要**厂商权限：角标 = 通知栏条数，由系统统计；但必须给通知权限，且用户还要单独打开「角标」开关。

`POST_NOTIFICATIONS` 已在清单里（运行时由 `utils/push.js#requestPushPermission` + `onPushMessage(..., { requestPermission: true })` 申请）。
**所有厂商的角标都以通知权限为前提**：通知被关 → 角标一律不显示，这是系统行为，不是插件 bug。

> 插件自带的 `uni_modules/xtf-brage/utssdk/app-android/AndroidManifest.xml` 也声明了一批厂商权限，
> 但**不要依赖它**：插件升级会覆盖该文件，且打包合并时机随 HBuilderX 版本变化。
> 项目 `manifest.json` 是唯一可信来源，插件目录不要手改。

### 2. OPPO 真机实测（2026-11-02，PMW110 / ColorOS V17.0.0）

> ★ 2026-11-05 起本节结论已被官方文档推翻：文档无名单/审批环节，本地接口按文档接入即可。
> 本节保留仅作排障沿革，**不要再按「申请名单」推进**。结论以本节顶部「文档原文结论」表为准。

**结论：能不能出开关/角标，取决于 OPPO 侧的应用角标名单，不是 manifest 里的 `BADGE_DIGITAL`。**

| 检查项 | 实测结果 |
|---|---|
| 微信 / 京东 / 钉钉 | 应用通知页**有「桌面角标」** |
| 京东（targetSdk 35，不在 launcher 默认资产名单里） | 仍有开关 → 名单带云端增补，asset 只是默认值 |
| xtf-brage 示例包 `uni.app.UNIBB7779B`（targetSdk 32） | **有「桌面角标」** ← 之前试用插件看到的就是它 |
| `com.campussafety`（targetSdk 35） | **没有角标项**（全局「桌面角标 = 数字」已开） |
| 两个包的权限状态 | 都声明了 `BADGE_DIGITAL`，都**未授予**；`pm grant` 报 `Unknown permission` → 权限不是开关的触发器 |
| launcher 拒绝分支（解包 `OplusLauncher.apk`） | `assets/default_badge_support_list` ≈ 95 条「包名/Activity」默认名单，**没有 `com.campussafety`**；代码里有 `call packageName is not in badge support list` 的拒绝分支 |

所以：
- 示例包能显示开关，是因为它在 OPPO 的名单里（或 targetSdk 32 走了 legacy 豁免，两种解释目前都未证伪）；
- 我们的包不在名单里 → 既没有开关，写入也会被 launcher 丢弃。**权限声明是必要条件之一，但不是开关的触发器。**
- 同一条 OPPO 文档在两台机器上表现可以不同，以真机设置页对照为准（同机微信有、智巡通没有）。

> ★★★ **2026-11-05 官方文档《桌面数字角标接入开发指引》原文结论（最高优先级，覆盖本节早期所有推论）**
>
> | 文档要求 | 原文 | 我方现状 |
> |---|---|---|
> | 权限 | 声明 `com.oplus.notification.permission.BADGE_DIGITAL` | 已声明（**与文档完全一致**） |
> | 接口 | `getContentResolver().call(Uri.parse("content://com.android.badge/badge"), "setAppBadgeCount", null, extras)` | 插件走同一 Uri/method |
> | 参数 | `extras.putInt("app_badge_count", count)`，**第三参固定为 `null`** | 插件第三参是否为 null 不可见 |
> | 版本 | **仅支持 ColorOS 16 及以上** | 本机 ColorOS V17.0.0，在范围内 |
> | 日志 | 统一关键字 `set oplus badge count` | 已输出 |
> | **成功判据** | **`result` 不为空 = 调用生效** | **插件丢弃了返回值，我方无法判定** |
>
> 由此三条早期推论作废：
> - ❌「必须申请加入名单」——文档第一节只要求"已接入 OPPO PUSH + 有通讯服务类消息场景"，无审批环节；
> - ❌「权限名不对」——文档写的就是 `BADGE_DIGITAL`，我们声明的就是它。`pm grant` 报
>   `Unknown permission` 是**正常现象**：它是声明级/系统级权限，不是 runtime 权限，不能 `pm grant`；
> - ❌「ColorOS 版本不支持」——文档要求 16+，实测 17.0.0 满足。
>
> **新的头号嫌疑：`xtf-brage` 的 OPPO 分支可能压根没被执行。**
> ShortcutBadger 官方 README 把 OPPO 标注为 *Not Fully Support (1.1.10+)*，其 `applyCount` 先按
> **默认桌面包名匹配** `SUPPORTED_LAUNCHERS` 才分派 badger；该库成文于 2014–2017 年（那时是
> `com.oppo.launcher`），而 ColorOS 12+ 桌面包名已改为 `com.oplus.launcher`。一旦匹配失败，
> 库会静默落到 `DefaultBadger`（对三方应用无效）——**不抛异常、不返回、不打印**，与实测现象完全吻合。
> 验证只需一条命令（见 `native/oplus-badge-probe/README.md`）：
> `adb shell cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.HOME`
>
> **结论：不要再指望插件。** 官方接口只有 4 行，直接自己调，并用 `result != null` 作为唯一判据。
>
> ### 真机实测结论（2026-11-05 20:04，PMW110 / Android 17 / targetSdk 35）
>
> 自研实现 `uni_modules/zxt-oplus-badge` 已跑通，调用链完整，结果为：
>
> ```text
> set oplus badge count:1
> set oplus badge count failed: result is null
> [OPPO-BADGE][02] write | count=1 | result=empty-result | notif=authorized | from=oplus-api
> ```
>
> **`ContentResolver.call()` 返回 `null`，且未抛任何异常** —— 按文档判据即**调用未生效**。
> 三个事实同时成立：provider 存在（否则 `IllegalArgumentException`）、method 被识别、
> 通知权限正常。所以问题不在"有没有调用"，而在 provider 收到请求后没有执行写入。
> 下一步只剩两条：① 用 `adb shell content call` 以 shell 身份做 A/B（判断是应用级还是全局限制）；
> ② 拿 `result is null` 这条事实向客服索要 null 的判定条件（见 `docs/角标失败反馈-OPPO工单.md` 第六节）。
>
> UTS 编译踩坑记录（HBuilderX 5.33）：`Bundle.putInt` 的形参是 Kotlin `Int`，UTS 的 `number`
> 映射为 `Number`，必须写 `count.toInt()`；另外 `export type` + `as` 断言、`import Build`/`Intent`、
> `'…' + e` 这类写法在该版本下容易连带出问题，能省则省。

能走的路（都要 OPPO 侧动作；客服已否认"必须申请"这一前提，仅在上面三条均无解时再走）：

1. **申请加入角标名单**：OPPO 开放平台提交，企业资质 + 类目选「办公 / 政务协同」+ 说明是校园安全巡检的企业内部通知。
   报备信息直接用：包名 `com.campussafety`，签名 SHA-256 `f76e91146b6f6273579375e4bd7cfe4c97c9e5b58f97274bfa3116c243029ab7`。
   通过后 OPPO 下发名单，**代码不用改**就能出数字。
2. **OPPO PUSH 通道角标**：开通 OPPO 推送并通过「通讯与服务类」消息权益，服务端下发角标（UniPush 后台配 OPPO 通道，见七点七第 5 条）。
   与本地 `showBrage()` 是两条链路，不要重复写。
3. **临时实验（不要上线）**：把 `targetSdkVersion` 降到 32 重打自定义基座，验证开关是否随 legacy 豁免出现。
   这只是为了确认机制；为角标降 targetSdk 会影响通知权限模型、存储兼容和商店审核要求，不能作为最终方案。

未进名单之前，OPPO 上**没有可靠的客户端解法**；产品侧只能接受应用内铃铛/红点，或把未处理数展示在应用内常驻通知里（通知能发，但图标上的数字角标仍受限）。

官方文档：
- 桌面数字角标接入开发指引：<https://open.oppomobile.com/documentation/page/info?id=13844>
- 桌面数字角标自主接入（本地角标）：<https://open.oppomobile.com/documentation/page/info?id=13843>

### 3. 代码侧（已接回真实实现）

**口径：角标 = 我的未处理任务数** —— `GET /issue/my/list?type=unprocessed` 的 `total`，
全量、不受首页时间筛选影响。不用 `/issue/statistics`：`utils/task-stats.js#OVERVIEW_CARD_MAP`
里「未处理任务」这一栏本身就标了 `countFrom: 'list'`。

| 位置 | 做什么 |
|---|---|
| `utils/badge.js` | 唯一写角标入口：取数 → 节流 → **按厂商分派**（OPPO 系走 `zxt-oplus-badge`，其它走 `showBrage`）；小米额外维护一条固定 id=9001 的角标通知 |
| `api/issue.js#getMyTaskList` | 新增 `options.silent`，角标后台取数不弹全局错误提示 |
| `utils/task-list.js#extractTotal` | 复用列表 total 的唯一解析口径（后端改成 `data.total` 也不会漏） |
| `App.uvue#onAppShow` | 回前台补刷新一次（内部 10s 节流）；`onAppHide` 只 `reapplyBadge()`，不请求接口 |
| `utils/session.js` 清理链 | `badge.js` 自己 `registerLoginStateCleanup`：登出 / 顶号 / 过期 → 停定时器 + 清角标 |
| 登录页 / 任务页 / `utils/push.js` | 业务事件一律 `updateBadgeCount(true)`（绕节流）、登录页另起 `startBadgeAutoRefresh()`；签名与返回类型未变 |

行为约定（改之前先看这里）：

- 上限 **99**；厂商桌面本来就按「99+」展示，写更大的数没有增量信息。
- 取数失败 **保持原值**，绝不写 0 —— 一次网络抖动把角标清 0，用户会以为待办被处理完了。
- 写原生失败 **只 warn**；角标不能把异常冒泡到提交/审核/登录主链路。
- 取数节流 **10s**（`updateBadgeCount(true)` 绕过），定时刷新 **60s**，并发去重。
- 业务事件（上报 / 整改 / 审核 / 推送到达 / 登录）必须传 `force=true`：
  否则动作发生在节流窗口内时，角标要等 60s 定时器才纠正，看起来像"改了没生效"。
  页面 onShow、回前台这类"补一次"的场景走默认节流即可。
- 只有 Android 真正写角标，其它平台是 no-op（条件编译），不影响 iOS / 鸿蒙构建。
- **OPPO 上表现就是"静默无角标"**：写入会被 launcher 白名单丢弃（见本节第 2 条），
  不是代码没跑，不要按 bug 反复改权限。

> ★ 联调顺序：① 改完 manifest 重打自定义基座 → ② 确认通知权限已开 → ③ 在 OPPO 上确认「桌面数字角标」开关已开
> → ④ 登录后看角标是否等于「未处理任务」栏位的数字，再做一次提交/审核验证加减。

### 4. 诊断日志（厂商工单取证）

角标失败在客户端是**完全静默**的：`showBrage()` 不返回结果、插件内部异常被吞、launcher 拒绝写入也没有回调。
所以「日志能显示问题」只能靠**调用前后的环境快照 + 固定关键字 + 调用序列**取证，模块见 `utils/badge-diag.js`。

| 位置 | 做什么 |
|---|---|
| `utils/badge-diag.js#logBadgeEnvOnce` | 每次进程首次写入前落一次环境快照：品牌 / 机型 / ROM / Android 版本 / 应用版本 / targetSdk / 通知授权 |
| `utils/badge-diag.js#logBadgeWrite` | 每次写入落一行，含 `result=ok`、当时通知权限、以及官方关键字原文 `kw="set oplus badge count:N"` |
| `utils/badge-diag.js#logBadgeError` | 插件在 JS 侧抛异常时落 `error` 行（launcher 静默丢弃捕不到，靠「有 write 行但桌面无数字」反证） |
| `utils/badge.js#writeNativeBadge` | 三处埋点，均在原有 try/catch 内，**5 个导出 API 的签名与返回类型未变** |
| `pages/mine/about/index.uvue` | **长按「版本信息」行** → 复制诊断报告到剪贴板（现场无 adb 也能取证） |

约束：诊断模块所有导出函数内部 try/catch，**任何一条日志都不许抛异常**；不 monkey-patch console；
非 Android 全部 no-op；缓冲区 400 行环形（够覆盖「登录 → 收推送 → 回前台」一轮）。

`TARGET_SDK = 35` 是写死的常量（运行时取不到），**改 manifest 的 targetSdkVersion 时必须同步**，
否则工单里报的数与包体不符。完整工单话术见 `docs/角标失败反馈-OPPO工单.md`。

接口层实现放在 `uni_modules/zxt-oplus-badge`（自研，按官方文档直连 ContentProvider，
**用 `call` 返回值判定生效**，这正是三方组件缺失的能力）。改了 `utssdk` 下任何文件都必须重打自定义基座。

## 八、下一步

**B1 已完成（15/15）**；**B2 已完成首页链路**。组件累计 11 个：`app-icon`、`app-field`、`app-list-item`、`app-swipe-cell`、`app-dialog`、`app-agreement-guide`、`app-header`、`app-date-range-picker`、`app-time-filter-bar`、`app-published-task-list`、`app-home-dashboard`。

**B2 已完成（7 页）**：`home`、`ledger`、`notice`、`taskView`、`safety/todo`、`safety/my`、`pages/index`（任务中心）。

**批次调整（重要）**：`work/index`（1,684 行）**不属于 B2**——它内嵌 `SafetyRoleForm`，脚本 800 行里大半是安全检查表单的门禁逻辑。它必须与 B3 核心表单同批处理，且要先完成 `safety-form-page.js`（1,303 行 mixin）→ composable 的拆分。因此在 B3 之前**无法配置 tabBar**（三个 tab 缺一不可）。

**B3 待做（核心表单，7 页）**：`work/index`（1,684，tabBar 第二位，内嵌 `SafetyRoleForm`）、`work/publishtask`、`safety/fill`、`safety/formDetail`、`safety/archive`、`safety/dailyReview`、`taskReply`。

**B3 前置条件已解除**：`safety-form-page.js` 通过适配器 `use-safety-form-page.js` 转成 composable，原逻辑零改动。

适配器做法（避免重写 1,302 行）：
| 选项式 | 组合式 |
|---|---|
| `data()` | `reactive(data())` |
| `computed` | `Object.defineProperty` getter（`this` 绑定到同一对象） |
| `methods` | 绑定到同一对象的函数（方法间 `this.xxx()` 仍成立） |
| `created` / `beforeUnmount` / `watch` | setup 内直接执行 / `onUnmounted` / `watch` |

前置验证：原 mixin 内 `this.$refs` / `$emit` / `$props` / `$nextTick` 使用次数为 **0**，无需伪造实例接口。

**B3 迁移顺序**：`safety-form-page.js` 拆 composable → `SafetyRoleForm` → `work/index` → 配 tabBar → 其余表单页。

每批的固定动作：

1. 迁前跑 `python ../campus-safety-app-master/scripts/audit-appx-migration.py`，确认本批文件还有哪些未清项
2. 搬迁 + 改造，边改边过 `lint-appx.py` / `check-deps.py`
3. 三端跑 `devtools/bootstrap/index.uvue`（临时注册路由）冒烟，截图存档
4. 更新 `uni-app-x-文件级改造清单.csv` 的进度

**真机必验的三条**（都不在代码层，测一次就能定案）：

- `position: fixed` 是否生效 —— 决定弹窗走自绘还是 `page-container`
- `@font-face` 是否加载 —— 决定图标走 unicode 还是 `uni-icons`
- `uni.addInterceptor` 是否生效 —— 决定路由守卫走全局还是页面级
