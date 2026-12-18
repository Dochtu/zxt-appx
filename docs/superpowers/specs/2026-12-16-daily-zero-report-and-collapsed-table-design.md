# 日检表双角色零报告、扫码区分排序与表格收起交互设计（方案 A）

## 1. 背景与目标

当前「网格员」与「安全员」共用的「安全管理」日检表（`DAILY_FORM`）存在四处业务与体验问题：
1. **网格员缺少零报告入口**：`ZERO_REPORT_HIDDEN_ROLES` 屏蔽了网格员的「零报告」勾选项，网格员当日无检查记录时无法直接零报告交表。
2. **扫码「无隐患」与直接「零报告」在表内无法直观区分**：目前扫码选「无隐患」提交时表内描述填为 `'无'`、等级为空（显示 `'—'`）；而未扫码直接勾选「零报告」时表内为空表，上级在审阅或汇总时难以从表格内容一眼区分“现场扫过码确认无隐患”与“未扫码直接点零报告”。
3. **表格任务缺乏隐患优先排序**：`safety-check-rows.js` 仅按检查时间倒序排列，当无隐患巡查记录较多时，真正有隐患的任务会被淹没在列表中间或底部。
4. **「安全管理」首屏直接铺开长宽表体验差**：日检表在 `pages/work/index.uvue` 首屏直接铺开 9 列横向滚动宽表，当日检查任务较多（数十至上百条）时，用户必须长距离翻滚到底部才能勾选零报告、手写签字及点击提交按钮。

本次采用 **方案 A（检查记录收起为摘要卡 + 表格明细弹层，零报告与签字提交留驻首屏）**，统一收口双角色无限制零报告、表内「无隐患 / 未填写」区分、三段式隐患优先排序及首屏收起交互。

---

## 2. 业务规则与数据模型设计

### 2.1 网格员与安全员统一开放无限制「零报告」

- **开放角色范围**：清空 `utils/safety-forms.js` 中的 `ZERO_REPORT_HIDDEN_ROLES`（`isZeroReportHiddenForRole` 对 `network_inspector` / `grid_member` / `school_grid_member` 与 `safety_officer` / `school_safety_officer` 均返回 `false`）。
- **点击与切换无限制**：
  - 移除 `utils/safety-form-page.js` 在恢复草稿（`restoreDraft`）与提交前（`doSubmit`）针对网格员强制重置 `model.zeroReport = false` 的逻辑；
  - 无论当前表内为空、已有扫码「无隐患」记录、已有隐患记录或已汇总下级记录，网格员与安全员均可随时点击勾选或取消「零报告」，无弹窗拦截、也不自动清空已有记录。
- **按钮与提交校验**：
  - 勾选 `model.zeroReport === true` 时，`components/app-safety-role-form/app-safety-role-form.uvue` 中网格员与安全员的主提交按钮统一呈现绿底样式（`srf__btn--success`）及文案 `提交零报告`；
  - `validateSafetyForm('daily', model, { roleKey })` 对两类角色统一执行同一规则：存在有效检查记录行 **或** `model.zeroReport === true` 即放行；两者均无时提示 `请至少完成一次安全检查，或勾选零报告`。

### 2.2 扫码「无隐患」与直接「零报告」的表内内容区分

表格列顺序保持现有逻辑不变（App 展示层将 `状态` 置于 `序号` 之后，其余按附件 1-1 列定义排列；导出 Excel 按 schema 列顺序输出）。两类无隐患路径在表内按以下规则写入和展示：

| 场景 | 触发路径 | 行标识字段 | 表内各列内容口径 |
| :--- | :--- | :--- | :--- |
| **扫码提交「无隐患」** | 在 `publishtask` 选定/扫码检查点，点击「无隐患」提交 | `recordId`（来源任务 ID）+ `noHazard: true` | `检查地点/点位`、`检查日期`、`检查时间`、`负责人`、`处理时间`、`状态` 按任务真实值填充；`发现隐患/问题描述`（`problem`）与 `处理情况`（`handle`）统一为 **`无隐患`**（兼容当日旧记录的 `'无'` 或空串）；底层 `level` 保持 `''`（防止纸表勾选框误勾），App 表格单元格渲染时 `隐患等级` 列显示 **`无隐患`**。 |
| **直接点击「零报告」** | 未扫码（表内无实质检查记录），直接在日检表点击勾选「零报告」 | `zeroReportPlaceholder: true` | 自动在 `model.items` 中生成 1 条只读占位行：`检查地点/点位`、`检查日期`、`检查时间`、`发现隐患/问题描述`、`隐患等级`、`处理情况`、`负责人`、`处理时间`、`状态` 全部为 **`未填写`**。 |

#### 本人零报告「未填写」占位行的生命周期同步（`syncZeroReportPlaceholderRows`）

定义**实质检查记录行**为：非空（`!isTableRowEmpty(row)`）且**不是本人零报告占位行**（即 `!isZeroReportPlaceholderRow(row) || isMergedRow(row)`，其中安全员从下级汇总进来的行带 `source` 姓名，属于下级已提交的真实汇总记录）。

1. **勾选零报告且无实质记录**：`model.zeroReport === true` 且表内无实质检查记录时，`model.items` 自动包含 1 条本人 `zeroReportPlaceholder` 行（全列 `'未填写'`）。
2. **取消勾选零报告**：`model.zeroReport === false` 时，自动移除表内无 `source` 的本人 `zeroReportPlaceholder` 行（安全员已汇总进来的下级 `'未填写'` 行带 `source`，不受安全员本人勾选开关影响）。
3. **后续扫码同步进入真实记录**：当 `loadCheckRows` 或 `onOneKeyFill` 同步进真实检查记录、或安全员汇总进下级记录后，实质记录数 `> 0`，自动移除本人 `zeroReportPlaceholder` 行，仅展示实际记录（不强制取消 `model.zeroReport` 勾选态）。
4. **删光真实记录或手动删除占位行**：
   - 若用户删除最后一条实质记录且此时 `model.zeroReport === true`，自动补回 1 条本人 `'未填写'` 占位行；
   - 若用户在表格明细中直接对本人 `'未填写'` 占位行点击「删除」，同步将 `model.zeroReport` 置为 `false` 并移除该占位行，保持勾选态与表内容自洽。

### 2.3 三段式任务排序规则（`sortDailyCheckRows`）

在 `utils/safety-forms.js` 与 `utils/safety-check-rows.js` 收口统一的行分类与排序函数，所有日检表行按以下三级优先级排列：

1. **第一优先级：有隐患行（`isEffectiveHazardRow`）**
   - 判定：非空、非 `zeroReportPlaceholder`、且非 `noHazard`（含填有隐患等级或非 `'无'`/`'无隐患'` 问题描述的记录）。
   - 组内排序：先按**隐患等级从高到低**（`especially_major` 重大事故隐患 `4` > `major` 重大 `3` > `relatively_major` 较大 `2` > `general` 一般 `1` > 未定级 `0`），同等级再按**检查时间（`checkDate + ' ' + checkTime`）倒序**（最新在前，时间缺失排在同等级末尾）。
2. **第二优先级：扫码「无隐患」行（`isNoHazardCheckRow`）**
   - 判定：非占位行，且 `row.noHazard === true`（或无隐患等级且 `problem` 为 `'无隐患'` / `'无'`）。
   - 组内排序：按**检查时间倒序**（最新在前，时间缺失排末尾）。
3. **第三优先级：零报告「未填写」占位行（`isZeroReportPlaceholderRow`）**
   - 判定：`row.zeroReportPlaceholder === true`，或无任务主键且点位与问题描述均为 `'未填写'`。
   - 组内排序：排在整张表的最后，保持原有相对顺序（稳定排序）。

**生效链路**：`fetchCheckRows`、`mergeCheckRows`、`upsertCheckRows`、安全员 `mergeDailySummaryRows` 汇总合并、表单序列化 `serializeSafetyForm`、以及 `app-safety-form-table` 渲染与 Excel 导出全部统一走该排序结果。

### 2.4 上级汇总与统计隔离

- **安全员「汇总网格员日检表」**（`utils/safety-daily-summary.js#fetchDailySummaryFromSubordinates`）：
  - 保留网格员记录行上的 `noHazard` 与 `zeroReportPlaceholder` 标记，写入 `source: <网格员姓名>`；
  - 兼容历史数据：若读取到旧版已提交的网格员零报告（`entry.model.zeroReport === true` 且有效 `items` 为空），汇总时自动补入 1 条带 `source: <网格员姓名>` 的 `'未填写'` 占位行；
  - 汇总并入安全员日检表后自动执行三段式排序：有隐患行置顶、扫码无隐患居中、未扫码零报告 `'未填写'` 置底且显示 `来源网格员` 列。
- **安全总监「周巡表」汇总与后端闭环隐患统计隔离**：
  - `utils/safety-daily-summary.js` 中的 `buildWeeklyMetrics`、`buildWeeklyIssues` 改用 `isEffectiveHazardRow(item)`，严格跳过 `'无隐患'` 行与 `'未填写'` 占位行，防止虚增 `foundTotal`（发现隐患总数）和问题清单；
  - `buildWeeklyFields` 提取 `checkScope`（检查范围/部位）时跳过 `isZeroReportPlaceholderRow(item)`，防止 `'未填写'` 进入检查范围文本；
  - `utils/inspection-serialize.js#collectIssueReport` 对日检表仅收集 `isEffectiveHazardRow(row)` 进入派生 `issues[]`，而完整表格行照常保存在 `contentJson.items` 中。

---

## 3. UI 交互与组件架构设计（方案 A）

### 3.1 多宿主收起/展开策略

- 在 `components/app-safety-form-table/app-safety-form-table.uvue` 新增属性 `collapseRecords: { type: Boolean, default: false }`。
- **填写态宿主（收起表格）**：`components/app-safety-role-form/app-safety-role-form.uvue` 传入 `:collapse-records="isDailyForm"`。因此在「安全管理」主页（`pages/work/index.uvue`）、管理员角色表单页（`pages/safetyInspection/roleForm/index.uvue`）及任务填表页（`pages/safety/fill/index.uvue`）中，日检表均**不直接在页面流中铺开表格**，首屏自上而下固定为：
  1. **检查记录摘要卡**
  2. **零报告勾选卡**
  3. **检查人员签字板**
  4. **操作按钮组（汇总 / 导出 Excel / 保留草稿 / 提交检查表[提交零报告]）**
- **审阅态宿主（直接展开）**：表单详情页（`pages/safety/formDetail/index.uvue`）不传 `collapseRecords`（保持默认 `false`），上级点进已提交记录详情时直接看到排好序的完整表格。

### 3.2 「检查记录」摘要卡与表格明细弹层

1. **首屏检查记录摘要卡（`.sf-reccard`）**
   - **头部行**：左侧显示 `检查记录` 标题与记录总数说明；右侧在可编辑态显示 `同步记录` 按钮。
   - **分类统计胶囊行**：
     - 当存在实质检查记录时，并排展示统计胶囊：`有隐患 X 条`（`X > 0` 时红底红字醒目提示，`X === 0` 时浅灰底）、`无隐患 Y 条`（绿底绿字），若含汇总带入的零报告未扫码行则附加 `未填写 Z 条`（暖黄底）；同时保留待审核/未处理/汇总条数摘要；
     - 当无实质检查记录且 `model.zeroReport === true` 时，展示胶囊 `零报告 · 表内显示“未填写”`；
     - 当无记录且未勾选零报告时，展示轻量引导文案 `暂无检查记录，可点「安全检查」扫码或勾选下方零报告`。
   - **网络与加载反馈**：在卡片内原位保留 `checkLoading`（`正在加载检查记录...`）与 `checkError`（`检查记录未能加载，点击重试`）。
   - **底部操作行**：
     - 可编辑态左侧提供 `＋ 安全检查` 按钮（跳转 `/pages/work/publishtask/publishtask`）；
     - 右侧（只读态为整行）提供 `查看检查表格 (N) ›` 按钮（点击打开表格明细弹层，当日已提交进入只读态后仍可点击回看）。

2. **表格明细弹层（`.sf-sheet`）**
   - 采用固定定位底部弹层（`position: fixed; left: 0; right: 0; top: 0; bottom: 0; z-index: 960`），半透明遮罩点击可关闭，面板高度 `height: 88%`（遵循 ucss 规范，不使用 `vh`）。
   - **弹层头部**：左侧标题 `检查记录明细（共 N 条）` 及排序说明 `已按隐患优先排序`，右侧提供可编辑态快捷 `＋ 安全检查` 入口与关闭按钮。
   - **弹层主体**：外层纵向 `<scroll-view class="sf-sheet__body" direction="vertical">` 包裹原有的横向 `<scroll-view class="sf-table-scroll" direction="horizontal">` 表格、横向滑动提示条与空状态提示；完整保留自动行 `查看`（跳任务详情）与 `删除`（记入 `removedRecordIds` 防同步复活）交互。

---

## 4. 模块变更清单与平台样式约束

### 4.1 涉及文件清单

1. **`utils/safety-forms.js`**：
   - 清空 `ZERO_REPORT_HIDDEN_ROLES`；
   - 新增并导出 `ZERO_REPORT_UNFILLED_TEXT`、`createZeroReportPlaceholderRow`、`isZeroReportPlaceholderRow`、`isNoHazardCheckRow`、`isEffectiveHazardRow`、`syncZeroReportPlaceholderRows`、`sortDailyCheckRows`。
2. **`pages/work/publishtask/publishtask.uvue`**：
   - `buildIssueReportPayload` 在 `isNoHazard` 为真时将 `issueDesc`、`issueSol` 设为 `'无隐患'`。
3. **`utils/safety-check-rows.js`**：
   - `buildCheckRow` 对 `无隐患` 任务将 `problem`（原为空或 `'无'` 时）与 `handle` 归一为 `'无隐患'`，`level` 保持 `''`，`noHazard` 为 `true`；
   - `sortRows` 复用 `sortDailyCheckRows` 实现三段式（隐患等级+时间 → 扫码无隐患 → 零报告未填写）排序。
4. **`utils/safety-daily-records.js` & `utils/safety-daily-summary.js`**：
   - `fetchDailySummaryFromSubordinates` 保留 `noHazard` / `zeroReportPlaceholder` 并兼容空明细历史零报告表补 `'未填写'` 行；
   - `mergeDailySummaryRows` 合并后执行 `sortDailyCheckRows`；
   - `buildWeeklyMetrics`、`buildWeeklyIssues`、`buildWeeklyFields` 排除非隐患行与 `'未填写'` 点位。
5. **`utils/inspection-serialize.js` & `utils/safety-form-page.js`**：
   - `collectIssueReport` 仅提取 `isEffectiveHazardRow` 进入派生 `issues[]`；
   - `serializeSafetyForm` 对日检表序列化前同步占位行并保持三段排序；
   - `safety-form-page.js` 移除网格员零报告重置逻辑，在恢复草稿、同步及汇总后保持占位行与 `zeroReport` 状态同步。
6. **`components/app-safety-role-form/app-safety-role-form.uvue` & `components/app-safety-form-table/app-safety-form-table.uvue`**：
   - `app-safety-role-form` 传入 `:collapse-records="isDailyForm"`；
   - `app-safety-form-table` 实现摘要卡 `.sf-reccard`、全屏表格弹层 `.sf-sheet`、`noHazard` 等级列 `'无隐患'` 展示、占位行只读锁定及删除联动。
7. **`scripts/test-review-regressions.cjs`**：
   - 更新原“网格员隐藏零报告”及纯时间排序旧断言，新增双角色无限制零报告、“无隐患 / 未填写”区分与动态切换、三段式排序、安全员汇总带入网格员“未填写”行、周巡统计防污染及摘要卡/弹层交互回归测试。

### 4.2 `uni-app x`（ucss / 蒸汽模式）硬约束

- 所有新增样式使用扁平独立类名（无 `scoped`、无后代/兄弟/伪类选择器、无 `gap`、无 `vh/vw`、无 `min()/max()`、`display` 仅用 `flex` / `none`）。
- 所有文本节点严格包裹在 `<text>` 内，`.uvue` 脚本中不使用对象展开语法 `{ ...obj }`。

---

## 5. 验证标准

实施完成后须全部通过以下自动化检查与回归测试：
- `python scripts/check-deps.py`
- `python scripts/check-routes.py`
- `python scripts/check-style-syntax.py`
- `python scripts/lint-appx.py`
- `node --experimental-vm-modules --no-warnings scripts/test-review-regressions.cjs`
