# 检查表格点位直达「安全检查」与可选检查点「零报告」设计规格

## 1. 背景与目标

当前日检表（`DAILY_FORM`）在配置了固定负责检查点（`scopeConfigured = true`）时的交互存在三处与实际巡查逻辑不符的问题：
1. **未检查点位被默认自动填为「零报告」且隐藏了零报告按钮**：系统在未做任何操作时直接把所有未检点位标为 `零报告`，并隐藏了首屏「零报告」入口，用户无法自主选择哪些检查点按零报告填报、哪些仍待现场检查。
2. **检查表格内「安全检查」操作入口深藏在宽表最右侧**：日检表横向总宽约 `1630rpx`，操作列排在最末端，打开检查表格首屏看不到检查入口；同时按钮文案为 `去检查`，且已检查过的点位隐藏了再次发起该点位安全检查的入口。
3. **弹层内「表格视图 / 固定检查点」双视图重复割裂**：点位列表与检查表格分拆成两套视图，增加了切换理解成本。

本次改造按以下统一闭环逻辑重新设计（方案 A）：
- **检查表格直接展示负责的检查点，「安全检查」按钮紧贴在检查点列右侧**：打开检查表格首屏无需横向滑动即可看到每个负责检查点及其后面的 **`安全检查`** 按钮；点击后携带该检查点信息跳转至安全检查发布页（`pages/work/publishtask/publishtask.uvue`）自动回填完成巡查。
- **不现场检查的点位通过「零报告」按钮自主勾选**：未处理的负责检查点初始状态为 **`待检查`**；点击首屏（或表格弹层内）的 **`零报告`** 按钮弹出多选面板，支持搜索、按负责网格员筛选、一键全选待检点位，确认后仅被勾选的点位变为 **`零报告`**。
- **全覆盖强校验提交**：提交日检表前，每个负责的检查点都必须已完成「安全检查」或已勾选「零报告」；若仍存在 `待检查` 点位则拦截提交并给出明确提示。

---

## 2. 检查点四态模型与数据流设计

### 2.1 负责检查点四态定义（`utils/safety-grid-scope.js` & `utils/safety-forms.js`）

在 `scopeConfigured === true` 模式下，结合后端 `GET /safety/grid-scope/today-checklist` 返回的现场检查结果与本地/草稿模型中的 `model.zeroReportCheckpointIds: Array<string>`，每个负责检查点处于以下四态之一：

| 状态枚举 (`SCOPE_CHECK_MODE`) | 判定条件 | 台账行标识字段 | 表格各列渲染口径 |
| :--- | :--- | :--- | :--- |
| **`SCANNED_HAZARD`（有隐患）** | 后端 `hasHazard === true` 或 `checkMode === 'SCANNED_HAZARD'` 或 `issues.length > 0` | `fixedScope: true`、`checkpointId`、`recordId: issueId` | 同点多条隐患逐条展开；按真实检查日期/时间、隐患描述、等级、处理情况、办理人/责任人、处理时间、闭环状态（`未处理 / 待审核 / 已完成 / 已超时`）展示。 |
| **`SCANNED_SAFE`（无隐患）** | 后端 `scanned === true` 且无隐患 | `fixedScope: true`、`noHazard: true`、`checkpointId`、`recordId` | 点位名、检查日期/时间、负责人、处理时间按真实值填充；问题描述、隐患等级、处理情况均显示 **`无隐患`**，状态显示 **`已完成`**。 |
| **`UNSCANNED_ZERO`（零报告）** | `!scanned` 且 `checkpointId` 命中 `model.zeroReportCheckpointIds` | `fixedScope: true`、`unscannedZero: true`、`checkpointId` | 点位名、点位负责人保留真实值；问题描述、隐患等级、处理情况、状态徽章均显示 **`零报告`**；日期/时间显示 `—`。 |
| **`UNSCANNED_PENDING`（待检查）** | `!scanned` 且 `checkpointId` **未**命中 `model.zeroReportCheckpointIds` | `fixedScope: true`、`unscannedPending: true`、`checkpointId` | 点位名、点位负责人保留真实值；状态徽章显示暖橙色 **`待检查`**；日期、时间、问题描述、隐患等级、处理情况、处理时间均为空（渲染为 `—`）。 |

### 2.2 状态自愈、草稿持久化与历史回显规则

1. **真实检查自动优先（`sanitizeZeroReportCheckpointIds`）**：
   - 每次拉取或刷新 `today-checklist` 时，对 `model.zeroReportCheckpointIds` 做归一化清洗：去重、剔除不在当前负责清单中的 `checkpointId`，并**自动剔除已完成现场安全检查（`scanned === true`）的 `checkpointId`**。
   - 若某检查点先被勾选为「零报告」，随后用户点击该行「安全检查」并提交了真实检查（无隐患或有隐患），返回日检表刷新后自动升级为真实检查状态，无需手动取消零报告。
   - 同步维护 `model.zeroReport = model.zeroReportCheckpointIds.length > 0`。
2. **草稿与 `contentJson` 持久化**：
   - `createSafetyFormModel('daily')` 新增默认字段 `zeroReportCheckpointIds: []`；
   - `zeroReportCheckpointIds` **不列入** `utils/inspection-serialize.js` 的 `MANAGEMENT_KEYS`，随本机草稿（`uni.setStorageSync`）与服务端保存草稿（`POST /inspectionForm/save`）完整保留在 `contentJson` 中。
3. **历史详情与同日覆盖回显（`applyScopeSnapshotToDailyModel`）**：
   - 当表单处于**已提交 / 已确认 / 已归档只读态**时：若 `model.zeroReportCheckpointIds` 存在数组，按该数组匹配未扫码点位（由于提交前执行全覆盖强校验，此时所有未扫码点位均在数组内）；若读取旧版无 `zeroReportCheckpointIds` 字段的历史记录，兼容将快照中所有 `!scanned` 点位按 `UNSCANNED_ZERO`（`零报告`）还原。
   - 当用户点击「更新今日日检表」解锁回到可编辑态并刷新 `today-checklist` 时：原先已选零报告的点位继续保持 `零报告`，若后台当日新分配了尚未处理的检查点，则准确显示为 `待检查`。
4. **汇总统计指标（`computeScopeSummary`）**：
   - `totalCount`：负责检查点总数；
   - `scannedHazardCount`：有隐患检查点数；
   - `scannedSafeCount`：无隐患检查点数；
   - `scannedCount`：`scannedHazardCount + scannedSafeCount`（已现场安全检查数）；
   - `zeroReportCount`：未现场检查且已在 `zeroReportCheckpointIds` 中勾选的点位数；
   - `pendingCount`：`totalCount - scannedCount - zeroReportCount`（仍处于 `待检查` 的未处理点位数）；
   - `handledCount`：`scannedCount + zeroReportCount`（已处理点位总数）；
   - `progressPercent`：`totalCount > 0 ? Math.min(100, Math.round((handledCount / totalCount) * 100)) : 0`。
5. **未配置固定范围账号的兼容（`scopeConfigured === false`）**：
   - 后台未分配检查范围的账号保持既有自由模式（扫码入表 + 整表「零报告」占位行逻辑）不变。

---

## 3. UI 交互与组件架构设计

### 3.1 首屏结构（`app-safety-role-form.uvue` & `app-safety-form-table.uvue`）

日检表在「安全管理」首屏自上而下固定为四块：
1. **检查进度摘要卡（`.sf-reccard`）**：
   - 标题：`负责检查点进度`，副标题：`已处理 X / 共 N 个检查点`，右侧保留 `刷新` 按钮；
   - 进度条：按 `handledCount / totalCount` 展示完成比例（`pendingCount === 0 && scannedHazardCount === 0` 时绿条完成态）；
   - 四态统计胶囊：`待检查 P`（`P > 0` 暖橙色醒目提示，`P === 0` 浅灰）、`有隐患 H`（`H > 0` 红底提示）、`无隐患 S`（绿底）、`零报告 Z`（蓝底），若有范围外新增任务附加 `额外检查 +E`；
   - 底部主入口：`查看检查表格（共 M 条） ›`。
2. **「零报告」选择卡片（恢复首屏展示）**：
   - `app-safety-role-form.uvue` 在 `isScopedDaily` 下不再隐藏 `zeroReport` 字段；
   - `isScopeMode === true` 时，点击卡片打开 **「选择零报告检查点」弹层**：
     - `zeroReportCount === 0`：主标题 `零报告`，提示文案 `不现场检查的点位，点击选择哪些检查点零报告（待检查 P 个）`；
     - `zeroReportCount > 0`：绿色激活态，主标题 `零报告（已选 Z 个检查点）`，提示文案 `点击可增减或取消零报告检查点`（若 `P > 0` 附 `剩余 P 个待检查`）；
     - 只读态：展示 `零报告（已选 Z 个检查点）`（若 `Z === 0` 则展示 `本次未使用零报告`）。
3. **检查人员手写签字板**。
4. **底部操作按钮组**（安全员 `刷新总进度`、`导出 Excel`、`保留草稿`、`提交检查表`）。

### 3.2 「检查表格」弹层与操作列前置

1. **单表统一 + 顶部快捷筛选与零报告入口**：
   - 移除原有的 `表格视图 / 固定检查点` 双视图切换栏及冗余独立 `scopeSheet`；
   - 弹层头部：左侧 `< 返回`、中间 `检查表格（共 M 条）`、右侧可编辑态保留 `＋ 安全检查`（供直接扫码或检查范围外点位）；
   - 表格上方工具栏（`isScopeMode` 下）：提供状态筛选胶囊 `全部` / `待检查` / `有隐患` / `无隐患` / `零报告`，并在可编辑态提供快捷 `选择零报告` 入口，无需退回首屏即可在看表时直接批量选零报告。
2. **App 展示层「操作（安全检查）」列紧跟检查点列**：
   - 在 App 表格渲染层（`app-safety-form-table.uvue`），当 `canEditRows === true` 且为记录驱动表时，每行单元格从左至右依次渲染：
     1. `序号`（`70rpx`）
     2. `状态`（`120rpx`：`待检查` / `零报告` / `未处理` / `待审核` / `已完成` / `已超时`）
     3. `检查地点 / 点位`（`240rpx`）
     4. **`操作`（`176rpx`，紧贴检查点右侧）**
     5. 其余台账列（向右横向滚动查看：`检查日期`、`检查时间`、`发现隐患 / 问题描述`、`隐患等级`、`处理情况`、`负责人`、`处理时间`、以及安全员视角的 `来源网格员`）。
   - 前四列合计 `606rpx`，在 `750rpx` 竖屏视口内**打开即完整可见，无需右滑即可点击「安全检查」**。
   - Excel 导出（`utils/safety-excel-export.js`）与文本复制保持附件 1-1 标准列序不变。
3. **行内操作按钮规则**：
   - **负责检查点行（`isFixedScopeRow(row)`）**：
     - 恒显示 **`安全检查`** 按钮：点击后调用 `buildPublishCheckpointPrefill` 将该点位信息写入 `PUBLISH_TASK_CHECKPOINT_PREFILL_KEY`，关闭弹层并跳转 `/pages/work/publishtask/publishtask`，发布页自动回填单位、楼宇、房间号、用途与责任人并静默调用 `scanPointQr` 补全扩展信息；
     - 若该行已关联任务（`isAutoRow(row)`，即已有 `recordId`），在 `安全检查` 旁并排显示 **`查看`** 按钮（跳转任务详情）。
   - **范围外额外任务行（`!isFixedScopeRow(row)`）**：
     - 显示 **`查看`**（有 `recordId` 时）与 **`删除`**。

### 3.3 「选择零报告检查点」多选弹层

点击首屏「零报告」卡片或检查表格工具栏「选择零报告」时弹出固定底部弹层（`height: 88%`，`z-index: 970`）：
1. **弹层头部**：左侧 `取消`，中间 `选择零报告检查点`，右侧提供 `全选未检` 与 `清空` 快捷文字按钮（`全选未检` 将当前筛选结果中所有 `!pt.scanned` 的检查点全部加入选中集合）。
2. **搜索与网格员筛选栏**：
   - 关键字输入框：支持按楼宇、房间号、点位名称、负责人实时过滤；
   - 安全员视角（存在多个 `assignedUserName` 时）：横向 `<scroll-view direction="horizontal">` 展示网格员筛选胶囊（`全部` + 各网格员姓名），支持按网格员一键全选其未检点位。
3. **检查点列表项**：
   - **未现场检查点位（`!pt.scanned`，可勾选）**：左侧自定义复选框 + 点位全称 + `用途 · 负责人`（安全员附加 `负责网格员`）+ 右侧状态标签（选中为绿色 `零报告`，未选为橙色 `待检查`）；点击整行切换选中态。
   - **已现场检查点位（`pt.scanned === true`，锁定不可选）**：整行降透明度只读展示，右侧标注 `已检查·有隐患` 或 `已检查·无隐患`；点击提示 `该检查点今日已完成安全检查，不可设为零报告`。
4. **底部固定确认栏**：
   - 左侧统计：`已选 X 个零报告 · 剩余 Y 个待检查`；
   - 右侧主按钮：`确认` —— 点击后将草稿勾选集合写回 `model.zeroReportCheckpointIds`，同步更新 `model.scopePoints`、`model.scopeSummary`、`model.items` 与 `model.zeroReport`，关闭弹层并触发草稿持久化。

---

## 4. 提交全覆盖强校验与统计隔离

1. **提交前全覆盖强校验（`utils/safety-forms.js#validateSafetyForm`）**：
   - 在 `formKey === 'daily' && model.scopeConfigured === true` 时，找出所有 `checkMode === SCOPE_CHECK_MODE.PENDING` 的未处理检查点；
   - 若未处理检查点数 `> 0`，返回明确校验错误（列举前 2 个点位名称示例及总数）：
     `还有 X 个检查点未处理（如：A、B），请先在检查表格点击「安全检查」完成巡查，或在「零报告」中勾选对应检查点`；
   - 移除 `utils/safety-form-page.js` 中旧的 `confirmScopedDailyPending` 二次确认弹窗（未处理点位统一由强校验拦截，不再在提交时暗中转为零报告）。
2. **周巡表与隐患统计隔离**：
   - 新增 `isUnscannedPendingRow(row)` 判定；
   - `isEffectiveHazardRow(row)` 同时排除 `isUnscannedPendingRow(row)`、`isUnscannedZeroRow(row)`、`isNoHazardCheckRow(row)` 与 `isZeroReportPlaceholderRow(row)`，确保周巡表 `foundTotal`、问题清单与 `collectIssueReport` 派生 `issues[]` 仅统计真实隐患记录。

---

## 5. 平台约束与验证标准

- **严格遵循 `uni-app x`（`ucss` / 蒸汽模式）规范**：所有样式采用扁平独立类名（无 `scoped`、无后代/兄弟/伪类选择器、无 `gap`、无 `vh/vw`、无 `min()/max()`、`display` 仅用 `flex` / `none`），所有文本节点包裹在 `<text>` 内，`.uvue` 脚本不使用对象展开语法 `{ ...obj }`。
- **自动化检查与回归测试全量通过**：
  - `python scripts/check-deps.py`
  - `python scripts/check-routes.py`
  - `python scripts/check-style-syntax.py`
  - `python scripts/lint-appx.py`
  - `node --experimental-vm-modules --no-warnings scripts/test-review-regressions.cjs`
