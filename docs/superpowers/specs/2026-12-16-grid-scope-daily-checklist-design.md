# 网格员与安全员固定检查范围（`grid-scope`）及三态日检表前端设计规格

## 1. 背景与目标

根据后端《App 端接口对接文档：网格员与安全员固定检查范围及三态日检》及《后端对接完成与联调确认回复（2026-12-16）》，日检表（`DAILY_FORM`）需从“仅自由扫码生成记录”升级为**按账号负责区域固定检查点 + 过渡期自由模式双轨运行**：

1. **固定检查点与后端严格一致**：已分配范围（`scopeConfigured = true`）的网格员固定展示本人负责的全部检查点，安全员自动展示名下全部有效网格员检查点的并集（只读，App 端无增删改检查范围入口）。
2. **三态日检与额外任务兼容**：
   - `SCANNED_HAZARD`：点位已检查且发现隐患（支持同点当日多条隐患 `issues[]` 逐条入表，完整展示隐患等级、处理情况、实际办理人/多待办人、处理时间、闭环状态）；
   - `SCANNED_SAFE`：点位已检查且无隐患（无论扫码/NFC 还是从点位卡片进入发布页主动提交「无隐患」，均展示为 `无隐患`）；
   - `UNSCANNED_ZERO` / `UNSCANNED`：当日未提交过检查的固定点位，表内保留真实点位名称与点位负责人，问题描述/处理情况/等级/状态列展示 `零报告`，交表时由服务端冻结快照；
   - **额外安全检查任务**：在弹层内点击 `＋ 安全检查` 新增的不属于固定清单点位的任务，去重后自动追加到日检表末尾，不丢记录。
3. **首屏与双弹层交互**：
   - 首屏采用**紧凑进度卡**（进度条 + 三态统计胶囊 + `固定检查点 (N)` + `查看检查表格 (M) ›`），**首屏不放置 `＋ 安全检查` 按钮**，将签字板与提交按钮留驻首屏；
   - **固定检查点清单弹层**与**检查记录表格弹层**头部均提供 **`＋ 安全检查`** 按钮；点位卡片支持按三态筛选，点击卡片可直接携带该点位进入 `publishtask` 发起检查。
4. **范围拦截、汇总刷新、二次确认与同日覆盖更新**：
   - 修复 `GET /checkpoint/selectable/page` 对 RuoYi `TableDataInfo`（无 `pageNum`/`pageSize` 回传字段）的兼容；
   - `publishtask` 遇到 `code === 403` 范围拦截时弹窗提示并广播刷新检查范围；
   - 安全员在 `scopeConfigured = true` 时原「汇总网格员日检表」按钮切换为「刷新总进度」；
   - 提交日检表前若 `pendingCount > 0`，弹窗二次确认未检查点位将记为「零报告」；
   - 同日已交表后支持「更新今日日检表」，保留原 `formId` 重新提交覆盖更新当日快照；历史详情优先读取 `detail.scopePoints` 快照回看与导出。

---

## 2. 模块划分与数据流

### 2.1 接口层
1. **`api/gridScope.js`（新增）**：
   - `getTodayChecklist(params, options)` → `GET /safety/grid-scope/today-checklist`（支持 `date`、`gridUserId`、`roleKey`）
   - `getMyGridScope(params, options)` → `GET /safety/grid-scope/mine`（支持 `roleKey`）
   - 若服务端尚未部署返回 `404` / `405`，调用层自动降级为 `scopeConfigured: false`（旧自由模式）。
2. **`api/checkpoint.js`（兼容修复）**：
   - `getSelectableCheckpointPage(keyword, pageNum, pageSize)` 支持标准 `TableDataInfo`（`{ code: 200, rows, total }`）：当 `body.pageNum` / `body.pageSize` 缺省时回退采用请求入参校验与计算 `hasMore`，若服务端有回传则继续校验一致性。

### 2.2 领域转换层 `utils/safety-grid-scope.js`（新增）
统一收口固定范围的数据归一化、点位卡片模型、9/10 列台账行生成及历史详情快照注入：

1. **三态归一（`normalizeScopeCheckMode`）**：
   - `hasHazard === true` 或 `checkMode === 'SCANNED_HAZARD'` → `'SCANNED_HAZARD'`
   - `scanned === true` 或 `checkMode === 'SCANNED_SAFE'` → `'SCANNED_SAFE'`
   - 其余（`UNSCANNED_ZERO` / `UNSCANNED` / `!scanned`） → `'UNSCANNED_ZERO'`
2. **固定点位 → 日检表行（`buildRowsFromScopePoints`）**：
   - 点位名称：复用 `formatCheckpointAddress({ unitName, deptName, buildingName, roomNum, checkpointName: pointName })`；
   - 安全员来源列：当 `roleKey` 为安全员（或历史表 `submitRoleKey` 为安全员）且 `assignedUserName` 非空时写入 `row.source = assignedUserName`；
   - `SCANNED_HAZARD`：优先遍历 `item.issues[]`（非空时逐条生成 1 行，为空时回退用顶层 `issueId`/`issueDesc` 生成 1 行），每行标记 `fixedScope: true`、`checkpointId`、`recordId: issueId`，映射 `issueLevel`/`issueLevelDesc` → `level`、`issueStatus` → `status`、已办理时填充 `handleRemark` → `handle`、`handleTime`、实际办理人 `handleUserName`（未办理时取 `assigneeNames` / 点位负责人）；
   - `SCANNED_SAFE`：生成 1 行，标记 `fixedScope: true`、`noHazard: true`、`checkpointId`、`recordId: item.issueId || ''`，`problem: '无隐患'`，`handle: '无隐患'`，`level: ''`，`status: '2'`；
   - `UNSCANNED_ZERO`：生成 1 行，标记 `fixedScope: true`、`unscannedZero: true`、`checkpointId`，`point` 为真实点位名，`handler` 为点位负责人，`checkDate: ''`，`checkTime: ''`，`handleTime: ''`，`problem: '零报告'`，`handle: '零报告'`，`level: ''`，`status: ''`（渲染层等级列与状态徽章展示 `零报告`）。
3. **固定点位行与额外任务行合并（`mergeScopeAndExtraTaskRows`）**：
   - 以固定点位生成的行顺序为主体（**保持后端传入顺序，不做重排，不可删除**）；
   - 遍历 `fetchCheckRows` 拉取的当日发起任务：若某任务的 `recordId` 已存在于固定点位行中，或（任务为无隐患且 `checkpointId` 已命中固定点位），自动去重跳过；若属于固定点位之外通过 `＋ 安全检查` 新增的额外任务（且不在 `removedRecordIds` 中），追加在固定点位行之后（保留三段式排序及可删除能力）。
4. **历史快照还原（`applyScopeSnapshotToDailyModel`）**：
   - 在 `pages/safety/formDetail/index.uvue`、`utils/safety-form-page.js#loadSubmittedContent` 及 `utils/safety-daily-summary.js#loadDailyModels` 中，若 `detail.formKey === 'daily'` 且 `Array.isArray(detail.scopePoints) && detail.scopePoints.length > 0`，自动用 `detail.scopePoints` 和 `detail.scopeSummary` 还原 `model.items`、`model.scopeConfigured = true`、`model.scopePoints`、`model.scopeSummary`（并保留 `contentJson.items` 中可能存在的范围外额外任务行）。

### 2.3 `utils/safety-forms.js` & `utils/inspection-serialize.js` & `utils/safety-excel-export.js` 适配
1. **新增固定未检零报告行判定 `isUnscannedZeroRow(row)`**（`ZERO_REPORT_SCOPE_TEXT = '零报告'`）：
   - `isEffectiveHazardRow(row)` 明确排除 `isUnscannedZeroRow(row)`（防止 `'零报告'` 被误判为隐患描述而污染周巡表 `foundTotal` 和派生 `issues[]`）；
   - `sortDailyCheckRows(rows)`：当行集合含 `fixedScope === true` 时，**保持固定点位原有后端顺序不变**，仅对末尾非 `fixedScope` 的额外任务行执行隐患优先排序；
   - `syncZeroReportPlaceholderRows(model)`：当 `model.scopeConfigured === true` 时不插入 `'未填写'` 占位行，也不打乱固定点位顺序；
   - `validateSafetyForm('daily', model)` 与 `isSafetyFormBlank(model)`：`model.scopeConfigured === true` 且存在固定点位行时直接视为有有效表内容放行；
   - `MANAGEMENT_KEYS`（序列化剔除键）补充 `scopePoints`、`scopeSummary`、`scopeConfigured`（遵循后端契约 §3.4“客户端无需在 `contentJson` 手拼 `scopePoints` / `scopeSummary`，由服务端权威生成”）；
   - Excel 导出与纯文本复制：对 `isUnscannedZeroRow(row)`，等级格不输出空勾选框而直接输出 `'零报告'`，状态列输出 `'零报告'`。

### 2.4 组件与页面交互改造
1. **`components/app-safety-form-table/app-safety-form-table.uvue`**：
   - 新增可选属性 `roleKey: { type: String, default: '' }`（由 `app-safety-role-form` 传入）；
   - `loadCheckRows` / `onOneKeyFill` 在日检表下并发调用 `getTodayChecklist({ date: dayKey(), roleKey })` 与 `fetchCheckRows`：
     - `scopeConfigured === true` 时写入 `model.scopeConfigured = true`、`model.scopeSummary`、`model.scopePoints` 与合并后的 `model.items`；
     - `scopeConfigured === false`（或 404 降级）时完全走原有 `mergeCheckRows` 自由模式；
   - **首屏进度卡（`isRecordCollapsed && isScopeMode`）**：展示进度条、三态胶囊及底部两个按钮 `固定检查点 (N)` 与 `查看检查表格 (M) ›`（首屏无 `＋ 安全检查`）；
   - **弹层 1（固定检查点清单弹层）**：头部带 `＋ 安全检查` 与关闭按钮；提供 `全部 / 待检查 / 有隐患 / 无隐患` 筛选；点位卡片按后端顺序展示，点击卡片写入预填检查点缓存 `publish_task_startup_checkpoint` 并跳转 `/pages/work/publishtask/publishtask`；
   - **弹层 2（9 列台账表格弹层）**：头部保留 `＋ 安全检查`；对 `row.fixedScope === true` 的固定点位行隐藏「删除」按钮（有 `recordId` 时保留「查看」按钮）。
2. **`components/app-safety-role-form/app-safety-role-form.uvue` & `utils/safety-form-page.js`**：
   - 向 `app-safety-form-table` 透传 `:role-key="props.roleKey"`；
   - `scopeConfigured === true` 时：`hiddenFieldKeys` 自动包含 `'zeroReport'`（隐藏整表手工零报告勾选卡）；安全员 `aggregateFromSub` 按钮文案显示为 `刷新总进度`，点击直接刷新 `today-checklist` 并提示最新统计；
   - 提交前二次确认（`doSubmit`）：当 `formKey === 'daily' && model.scopeConfigured === true && pendingCount > 0` 时，弹出确认框 `当前还有 X 个检查点未检查，提交后这些检查点将记为“零报告”，确认提交吗？`；
   - 同日补查覆盖更新：当 `formKey === 'daily' && model.scopeConfigured === true` 且当日已提交（状态为 `'1'` 或 `'2'`，非 `'4'` 归档）时，底部按钮文案由 `再填一张日检表` 改为 `更新今日日检表`，点击后**保留 `remoteFormId` 与 `remoteVersion`**、清除旧 `clientSubmissionId` / `clientSubmissionContent`、解除只读并刷新 `today-checklist`，再次提交即覆盖更新当日记录。
3. **`pages/work/publishtask/publishtask.uvue`**：
   - 启动时读取 `publish_task_startup_checkpoint`：先用卡片携带的点位数据立即回填表单，再静默调用 `scanPointQr(checkpointId, { silent: true })` 补全二级责任人/学院领导/标签项并做服务端范围校验；
   - `openCheckpointPageByScan` 与 `handleSubmit` 捕获 `bizCode === 403` / `statusCode === 403` 时，用 `alertDialog` 明确提示后端拦截原因，清理越权点位并触发 `notifyCheckRowsRefresh()`。

---

## 3. `uni-app x` 样式与验证约束

- 严格遵守 `ucss` 扁平类名规范：无 `scoped`、无后代/伪类选择器、无 `gap`、无 `vh/vw`、`<view>` 内文本一律包裹 `<text>`、`.uvue` 脚本不使用对象展开 `{ ...obj }`。
- 全量通过：
  - `python scripts/check-deps.py`
  - `python scripts/check-routes.py`
  - `python scripts/check-style-syntax.py`
  - `python scripts/lint-appx.py`
  - `node --experimental-vm-modules --no-warnings scripts/test-review-regressions.cjs`
