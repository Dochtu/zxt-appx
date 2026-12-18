# 安全检查消防设施隐患固定派发与通用多人共办任务设计方案

## 1. 背景与目标

当前「安全检查」（`pages/work/publishtask/publishtask.uvue`）及任务流转体系（`utils/task-detail.js`、`utils/task-list.js`、`pages/taskReply/index.uvue` 等）均基于「单个检查点对应单个责任人、单条任务绑定单个 `assigneeUserId`」构建，存在以下三项业务缺口：

1. **消防设施隐患需固定路由而非推给检查点负责人**：在「安全检查」中选择隐患类型为「消防设施隐患」时，消息与待办不应推送给该检查点配置的责任人/二级责任人/学院领导，而应固定推送给 **刘泽宁（`13832378571`）** 和 **王松（`18032044475`）** 两个账号。
2. **常规检查点将支持配置多个检查点负责人**：后续一个检查点内会有多名检查点负责人，发起常规隐患检查时需将该检查点的全部检查点负责人一并带出并关联（同时允许现场手动增删多名责任人）。
3. **多人共办任务需共享状态（一人完成、全员变状态）**：无论任务是派发给两位固定消防负责人，还是派发给某检查点的多名检查点负责人（以及后续其他多人派发场景），只要其中任意一人完成任务（提交整改），整条任务的状态都应对所有人（发起人及全体接收人）同步改变，避免重复整改或状态割裂。

本方案采用 **通用「单任务多待办人（Shared Multi-Assignee）」共享状态模型 + 消防设施隐患前后端双保险固定路由**，在当前仓库完成 App 端全链路改造并输出配套《后端对接方案》文档。

---

## 2. 核心业务规则

### 2.1 两类派发路由规则

| 场景 | 触发条件 | 人员信息界面行为 | 关联待办与 UniPush 推送目标 |
| :--- | :--- | :--- | :--- |
| **常规隐患（含检查点多负责人）** | `检查结果 = 发现隐患` 且 `隐患类型 ≠ 消防设施隐患` | 自动带出所选检查点的**全部检查点负责人**（已绑定标签列表展示），支持逐个移除或继续搜索添加多名责任人；保留二级责任人、学院领导选填项 | 关联并推送所选的**全部责任人**（落地页 `/pages/taskReply/index`）；二级责任人、学院领导维持原抄送/超时上报逻辑 |
| **消防设施隐患** | `检查结果 = 发现隐患` 且 `隐患类型 = 消防设施隐患`（覆盖下拉点选、手填输入、检查项标签带入、AI 识别填充、草稿恢复） | 「人员信息」自动切换为**只读固定接收人卡片**，展示 **刘泽宁（138 3237 8571）**、**王松（180 3204 4475）**；隐藏原检查点人员输入框，但保留内存与草稿快照，切回其他隐患类型时无损恢复 | **仅**关联并推送给刘泽宁（`13832378571`）和王松（`18032044475`）（落地页 `/pages/taskReply/index`）；**不推送**给该检查点原责任人、二级责任人及学院领导 |
| **无隐患巡查** | `检查结果 = 无隐患`（或隐患类型选「无隐患」） | 维持现有行为（不生成待整改任务，直接形成已完成检查记录） | 不生成整改待办推送 |

### 2.2 多人共办任务的状态流转机

多人任务在服务端与客户端均保持 **单任务主键（唯一 `issueId` + 唯一 `issueStatus`）+ 多待办人关联列表**，绝不拆分为多条独立任务：

```mermaid
stateDiagram-v2
    [*] --> 待处理_0: 任务派发给多人 [A, B, ...]
    待处理_0 --> 超时_3: 超过截止时间未有人提交
    待处理_0 --> 待审核_1: 任一待办人(≠发起人)提交整改
    超时_3 --> 待审核_1: 任一待办人(≠发起人)提交整改
    待处理_0 --> 已完成_2: 待办人之一即发起人本人且由本人提交整改
    超时_3 --> 已完成_2: 待办人之一即发起人本人且由本人提交整改
    待审核_1 --> 已完成_2: 发起人审核通过
    待审核_1 --> 待处理_0: 发起人审核驳回（全体待办人重新可办）
```

- **未处理阶段（`issueStatus` 为 `'0'` 或 `'3'`）**：全体关联待办人在各自「首页 / 任务中心」均可见该任务、计入未处理角标，且均可点击「去完成」。
- **任一人提交整改后（`POST /issue/handle`）**：
  - 主任务记录实际完成人（`handleUserId` / `handleUserName`）、整改说明与整改照片，并将唯一 `issueStatus` 更新为 `'1'`（待审核；若本次实际提交人恰为任务发起人本人，则直接更新为 `'2'` 已完成）。
  - 其余共同待办人的任务状态立即同步为「待审核 / 已完成」，从「待处理」列表移出、未处理角标扣减，「去完成」按钮收起；打开详情页可查看实际完成同事的回复记录。
- **发起人审核阶段（`POST /issue/verify`）**：
  - 审核通过：主任务变为 `'2'`（已完成），全体人员状态同步为「已完成」；
  - 审核驳回：主任务回退为 `'0'`（待处理），全体共同待办人重新获得「去完成」权限，任一人均可重新提交整改。

---

## 3. App 端架构与模块设计

### 3.1 新增共享多待办人与消防固定路由模块（`utils/task-assignees.js`）

作为全项目多待办人解析与消防固定路由的唯一真源，不依赖组件状态，便于单元测试与跨模块复用：

1. **消防设施隐患常量与判定**：
   - `FIRE_HAZARD_CATEGORY_NAME = '消防设施隐患'`
   - `FIRE_HAZARD_FIXED_ASSIGNEES`：
     - `{ userName: '刘泽宁', phonenumber: '13832378571', phoneDisplay: '138 3237 8571' }`
     - `{ userName: '王松', phonenumber: '18032044475', phoneDisplay: '180 3204 4475' }`
   - `isFireFacilityHazard(issueType, isNoHazard = false)`：当 `!isNoHazard && String(issueType || '').trim() === FIRE_HAZARD_CATEGORY_NAME` 时返回 `true`。
2. **通用多待办人归一化函数**：
   - `normalizeAssigneeList(raw)`：接收以下任意形态并输出去重后的 `Array<{ userId: string, userName: string, phonenumber: string }>`：
     - 对象数组：`assignees` / `responsibleUsers` / `responsibleUserList` / `chargePersons`（兼容键 `userId/id`、`userName/nickName/name`、`phonenumber/phone/mobile`）；
     - 平行数组或分隔字符串：`assigneeUserIds` / `responsibleUserIds` 与 `assigneeNames` / `responsibleUserNames`，或逗号（`,`、`，`）、顿号（`、`）、分号（`;`、`；`）分隔的 ID 串与姓名串按位配对；
     - 单值字段：`assigneeUserId` + `chargePersonName / responsibleUserName`。
   - `extractTaskAssignees(task)`：从任务载荷中提取归一化后的待办人对象列表。
   - `extractTaskAssigneeIds(task)`：提取全部非空待办人 `userId` 字符串数组（去重）。
   - `formatAssigneeNames(assigneesOrTask, fallback = '')`：以顿号 `'、'` 拼接待办人姓名（如 `'刘泽宁、王松'` 或 `'张三、李四'`）。

### 3.2 检查点多负责人归一化与下游适配

1. **`utils/checkpoint-normalizer.js`**：
   - `normalizeCheckpoint(raw, fallback)` 新增输出 `result.responsibleUsers`（通过 `normalizeAssigneeList` 解析 `source.responsibleUsers`、`source.responsibleUserList`、`source.chargePersons`、`source.responsibleUserIds`/`source.responsibleUserId` 与 `source.responsibleUserNames`/`source.responsibleUserName`）。
   - 保持现有单字符串展示字段向后兼容：
     - `result.responsibleUserIds`：全部负责人有效 `userId` 数组；
     - `result.responsibleUserId`：取首个有效 `userId`（无则保留原字段值），防止只认单个 ID 的旧逻辑拿到逗号拼接串；
     - `result.responsibleUserName`：若 `responsibleUsers` 非空，统一格式化为顿号拼接串（如 `'张三、李四'`），使 `components/app-checkpoint-popup/app-checkpoint-popup.uvue` 的「责任人：」只读行无需改模板即可完整展示多名负责人。
2. **`utils/point-task-form.js`**：
   - `buildAssigneeCandidates(checkpoint, currentUser)`：当 `Array.isArray(checkpoint.responsibleUsers) && checkpoint.responsibleUsers.length > 0` 时，遍历每位检查点负责人逐条加入「第一责任人」候选列表；为空时回退原单值 `checkpoint.responsibleUserId`。

### 3.3 「安全检查」发布页改造（`pages/work/publishtask/publishtask.uvue`）

遵循 `.uvue` / ucss 蒸汽模式约束（无对象展开、平铺 class 选择器、`<text>` 包裹全部文本、不使用 `gap` 和伪元素）：

1. **多责任人状态管理（常规隐患）**：
   - 新增 `selectedAssignees = ref([])`（元素结构 `{ userId: string, userName: string, phonenumber: string, source: 'scan' | 'manual' }`）与 `assigneeManualEdited = ref(false)`。
   - 原 `persons.value[P_ASSIGNEE]` 保留为「添加/检索责任人」输入行状态：
     - 已存在 `selectedAssignees` 时，上方渲染已选责任人胶囊/行列表（显示姓名、来源标签及删除按钮 `×`，点击删除单个责任人并将 `assigneeManualEdited` 置 `true`）；
     - 输入框占位文案自适应：列表为空时显示 `请输入责任人姓名或手机号`，已有人员时显示 `继续输入姓名添加责任人（可多选）`；
     - 从下拉候选点击某人（`selectPerson`）且目标为 `P_ASSIGNEE` 时：将该人推入 `selectedAssignees`（按 `userId` 去重）、清空输入框文字以便继续添加，并标记 `assigneeManualEdited = true`。
   - **检查点回填（`applyCheckpointInfo`）**：
     - 切换新检查点（`force = true`）或同检查点且 `!assigneeManualEdited.value` 时，从 `cp.responsibleUsers` 同步多责任人：
       - 具备 `userId` 的条目直接进入 `selectedAssignees`（`source: 'scan'`）；
       - 仅有姓名缺少 `userId` 的条目：若仅 1 人且 `selectedAssignees` 为空则放入输入框待检索确认；若多人存在无 `userId` 项则记入待解析姓名队列，提交前在 `ensureAssigneeResolved` 中逐个按姓名精确匹配补齐 `userId`，无法唯一匹配时提示用户从下拉确认。
   - **本机草稿兼容（`reportSnapshot` / `restoreReport`）**：
     - 快照新增 `selectedAssignees` 与 `assigneeManualEdited`；
     - 读取旧版草稿时，若无 `selectedAssignees` 但 `persons[0]` 存有已绑定的 `userId + name`，自动迁移进 `selectedAssignees`，保证升级不丢草稿。

2. **消防设施隐患固定路由态（`isFireHazardMode`）**：
   - `isFireHazardMode = computed(() => isFireFacilityHazard(issueType.value, isNoHazard.value))`。
   - 新增 `fireAssignees = ref([...])`（初始化自 `FIRE_HAZARD_FIXED_ASSIGNEES`）及后台预解析函数 `resolveFireHazardAssignees()`：
     - 当 `isFireHazardMode` 变为 `true` 时触发（带会话版本校验与内存缓存，不重复狂发请求）；
     - 并行调用 `getRepairmenList()` 与 `searchSafetyAppointments(phone)`，优先按手机号精确匹配 `13832378571` 与 `18032044475`（次选同姓名且手机号不冲突），若命中有效安全整数/字符串 `userId` 则回填至 `fireAssignees[i].userId`；
     - 任一接口失败或无权限查询跨部门账号时静默降级，保留 `{ userId: null, userName, phonenumber }`，**绝不阻塞提交**。
   - **模板渲染**：
     - `v-if="isFireHazardMode"`：在「人员信息」卡片内渲染只读的固定消防负责人列表（两行清晰展示 `刘泽宁` + `138 3237 8571`、`王松` + `180 3204 4475` 及「固定派发」标识）与说明文案：`隐患类型为「消防设施隐患」时，消息固定推送给以上消防设施负责人，不推送检查点原负责人；任一人完成整改后任务状态即同步更新。`
     - `v-else`：渲染常规「责任人（支持多人）+ 二级责任人 + 学院领导」编辑区。切换隐患类型不销毁常规人员数据，切回即恢复。

3. **提交前校验与提交载荷（`ensureAssigneeResolved` / `buildPersonPayload` / `buildIssueReportPayload`）**：
   - `ensureAssigneeResolved()`：
     - 若 `isFireHazardMode.value === true`：若尚未完成首次预解析则等待一次 `resolveFireHazardAssignees()`（捕获全部异常），直接返回 `''` 放行；
     - 常规隐患：若输入框 `persons[P_ASSIGNEE].name` 非空，先尝试按精确唯一姓名自动绑定并推入 `selectedAssignees`（失败且列表为空或存在未确认输入时，返回明确错误提示，防止用户输了半截名字被静默丢弃）；随后校验待解析队列与 `selectedAssignees.length >= 1`，不满足时返回提示文案。
   - `buildPersonPayload()` 输出统一契约：
     - **消防设施隐患时**：
       - `assigneeUserIds`: 已解析出的非空 `userId` 数组（可为空数组 `[]`，后端按手机号落库）
       - `assigneePhones`: `['13832378571', '18032044475']`
       - `assignees`: `[{ userId, userName: '刘泽宁', phonenumber: '13832378571' }, { userId, userName: '王松', phonenumber: '18032044475' }]`
       - `skipCheckpointAssignees`: `true`
       - 兼容单值字段：`chargePerson: firstIdOrNull`、`chargePersonName: '刘泽宁、王松'`、`chargeSecondPerson: null`、`assigneeUserId: firstIdOrNull`
     - **常规隐患（1~N 人）时**：
       - `assigneeUserIds`: 全部已选责任人 `userId` 数组（如 `['101', '102']`）
       - `assigneePhones`: 已选责任人中已知的手机号数组（无则 `[]`）
       - `assignees`: `[{ userId, userName, phonenumber? }, ...]`
       - `skipCheckpointAssignees`: `false`
       - 兼容单值字段：`chargePerson: firstId`、`chargePersonName: '张三、李四'`、`chargeSecondPerson: secondaryId`、`assigneeUserId: firstId`
   - `buildIssueReportPayload()`：无隐患（`isNoHazard === true`）分支保持现有载荷契约不变；有隐患分支合并 `buildPersonPayload()` 的多人字段与兼容单值字段。

### 3.4 任务权限、状态流转与展示层升级

1. **`utils/task-detail.js`**：
   - 导出 `getTaskAssigneeIds(task)`（返回全部待办人 ID 数组）、`getTaskHandlerId(task)`（读取 `handleUserId` / `replyUserId` / `finishUserId`）；原 `getTaskAssigneeId(task)` 返回 `getTaskAssigneeIds(task)[0] || ''` 保持向后兼容。
   - `isSelfDispatchedTask(task, actorUserId = '')`：
     - 存在纯数字实际办理人 `handlerId` 时：返回 `creatorId === handlerId`；
     - 未办理且传入纯数字 `actorUserId` 时：当 `assigneeIds.includes(actorUserId) && creatorId === actorUserId` 返回 `true`；
     - 未办理且未传 `actorUserId` 时：仅当纯数字 `assigneeIds.length === 1 && assigneeIds[0] === creatorId` 返回 `true`（多人任务在未指明实际办理人前不静态归为免审）。
   - `canCompleteTask(task, currentUser)`：
     - 状态闸门维持在最前：仅 `issueStatus` 为 `'0'` / `'3'` 可办；**任一共同待办人提交整改使状态变为 `'1'` 或 `'2'` 后，所有待办人调用 `canCompleteTask` 均立即返回 `false`**；
     - `typeof task.canOperate === 'boolean'` 时直接采信；
     - 归属校验升级为多待办人集合命中：提取 `numericAssigneeIds = getTaskAssigneeIds(task).filter(looksLikeId)`，当 `looksLikeId(selfId) && numericAssigneeIds.length > 0` 时，返回 `numericAssigneeIds.includes(selfId)`。
   - `normalizeTaskDetail(task)`：
     - `assigneeUserIds`: `getTaskAssigneeIds(task)`；
     - `assignee`: `formatAssigneeNames(task) || pickValue(task.assignee, task.responsibleUserName, task.chargePersonName, '未知')`；
     - `reply.assignee`: 优先取实际完成人 `pickValue(task.replyUserName, task.handleUserName, task.finishUserName)`，缺失时再回退 `assignee`。

2. **`utils/task-list.js`**：
   - `getMyRelation(task)`：后端显式返回 `myRelation` 时直接采用；前端兜底推导仅在 `assigneeIds.length === 1 && creatorId === assigneeIds[0]` 时返回 `'both'`，多人任务返回 `''` 交由带登录用户上下文的 `canCompleteTask` 与 `resolveCardReviewer` 判定。
   - `normalizeTask(task, index)`：新增透出 `assigneeUserIds` 数组，并将 `responsibleUserName` / `chargePersonName` 优先用 `formatAssigneeNames(task)` 归一为完整多人姓名。

3. **`utils/task-form-linkage.js`**：
   - `resolveVerifyMode(task, ctx = {})`：支持可选 `ctx.actorUserId` 透传给 `isSelfDispatchedTask(task, ctx.actorUserId)`，使多人任务中「发起人本人恰好是共同待办人之一且亲自在办理页提交」时准确展示“提交后任务完成”，而其他待办人进入办理页时准确展示“提交后由发起人审核”。

4. **`utils/safety-check-rows.js`**：
   - `buildCheckRow(task)` 的 `handler`（日检表「负责人」列）：当任务已进入待审核/已完成且存在实际办理人姓名（`handleUserName` / `replyUserName`）时优先显示实际办理人，未处理或无实际办理人字段时显示全部关联负责人（`formatAssigneeNames(task)`）。

5. **`pages/taskReply/index.uvue`（多人并发防重与状态同步）**：
   - `selfDispatchNoVerify` 计算属性传入当前登录用户 ID `resolveVerifyMode(task.value, { actorUserId: currentUserId })`。
   - **进入页已办拦截**：`loadTask()` 拉取服务端最新 `getIssueDetail` 后，若任务带明确 `issueStatus` 且不在 `COMPLETABLE_STATUS`（`'0'`、`'3'`）内，说明同组另一位待办人已完成提交：
     - 立即写入 `cacheTaskDetail` 并调用 `updateBadgeCount(true)`；
     - 弹出提示框：`该任务已由{实际办理人}提交处理，当前状态为「{statusText}」，无需重复提交`；
     - 用户确认后自动 `uni.navigateBack()`。
   - **提交时并发冲突兜底**：`handleIssue` 返回错误时，若响应码为 `409` 或错误消息匹配 `/已处理|已完成|已提交|无需重复|状态已变/`，自动重拉一次 `getIssueDetail` 同步缓存、刷新角标，弹出上述友好提示后返回上一页。

---

## 4. 后端协同契约设计（输出至 `deliverables/`）

配套编写 `deliverables/安全检查消防隐患固定派发与多人共办任务-后端对接方案-20261216.md`，明确以下服务端改造规范：

1. **数据库表结构**：
   - 新增任务待办人关联表 `safety_issue_assignee`（`id`, `issue_id`, `user_id`, `user_name`, `phonenumber`, `assign_source`, `create_time`，唯一索引 `(issue_id, user_id)`）；
   - 新增检查点多负责人关联表 `safety_checkpoint_owner`（或在 `safety_checkpoint` 支持多负责人关联查询），检查点详情/扫码/列表接口同步下发 `responsibleUsers` 数组及顿号拼接 `responsibleUserName`；
   - `safety_issue` 主表补充记录实际处理人字段 `handle_user_id`、`handle_user_name`（主表保留唯一 `issue_status`）。
2. **派发与推送路由（`POST /issue/report`）**：
   - 当隐患类型为「消防设施隐患」（或 `skipCheckpointAssignees = true`）时：服务端按配置手机号 `13832378571`（刘泽宁）、`18032044475`（王松）查询 `sys_user` 获取权威 `user_id`，写入 `safety_issue_assignee`，**仅**向这两人的 `uni_cid` 推送通知并写 `notify_log`（跳转 `/pages/taskReply/index?issueId=...`），跳过检查点原第一/二级责任人及学院领导（含超时上报排除）。
   - 当为常规隐患时：优先读取前端传入的 `assigneeUserIds`（为空时回退读取该检查点关联的全部检查点负责人），批量写入 `safety_issue_assignee` 并向全体关联责任人推送待办通知。
3. **一人完成全员变状态与并发控制（`POST /issue/handle` & `POST /issue/verify`）**：
   - 权限校验：当前用户存在于 `safety_issue_assignee`（兼容旧数据 `assignee_user_id = currentUserId`）即可办理；
   - 原子状态流转：`UPDATE safety_issue SET issue_status = :nextStatus, handle_user_id = :uid, handle_user_name = :uname, ... WHERE issue_id = :issueId AND issue_status IN ('0', '3')`；影响行数为 `0` 时返回 `code: 409` / 明确提示 `该任务已由他人提交处理`；
   - `:nextStatus` 判定：若本次提交人 `:uid == discover_user_id`（发起人本人办理），置 `'2'`（已完成）；否则置 `'1'`（待审核）并通知发起人审核；
   - 审核驳回（`verifyResult = '0'`）时将 `safety_issue.issue_status` 回退为 `'0'`，全体 `safety_issue_assignee` 重新获得办理权限。
4. **查询与统计同步（`/issue/my/list`、`/issue/charge/list`、`/issue/statistics`、`/issue/detail/{issueId}`）**：
   - 待办归属条件统一改为 `EXISTS (SELECT 1 FROM safety_issue_assignee a WHERE a.issue_id = i.issue_id AND a.user_id = :currentUserId)`（兼容历史单列）；
   - 列表与详情统一返回 `assigneeUserIds`、`assignees`、`chargePersonName`（全体待办人拼接）、`handleUserId`、`handleUserName` 以及基于当前登录人实时计算的 `myRelation`、`canOperate`、`canVerify`。

---

## 5. 验证与回归测试计划

1. **静态规范检查**：
   - `python scripts/check-deps.py`
   - `python scripts/check-routes.py`
   - `python scripts/check-style-syntax.py`
   - `python scripts/lint-appx.py`
2. **自动化业务回归测试（`scripts/test-review-regressions.cjs`）**：
   - 检查点多负责人归一化测试（对象数组、逗号分隔 ID/姓名、单人旧数据兼容，以及 `point-task-form` 候选人逐项展开）；
   - 「安全检查」人员双模式测试：扫码带入多名检查点负责人、手动增删多人、切换「消防设施隐患」锁定为刘泽宁（`13832378571`）与王松（`18032044475`）且 `skipCheckpointAssignees = true`、切回常规隐患无损恢复原检查点多负责人、草稿保存与旧草稿迁移；
   - 多人共办状态与权限测试：多待办人未处理时全员 `canCompleteTask === true`、任一人完成后状态变为 `'1'`/`'2'` 时其余待办人 `canCompleteTask === false`、详情展示共同待办人与实际完成人分离、多人场景下自派自办与他办审核分流、`taskReply` 并发已办拦截。
