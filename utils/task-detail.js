
import { hazardLevelDisplay } from '@/utils/safety-forms'
import { extractTaskAssigneeIds, formatAssigneeNames } from '@/utils/task-assignees'
// 检查点名称统一口径（学院 · 楼宇 · 房间号）：与检查点选择弹窗共用同一实现，
// 避免任务详情自己再拼一套、两处显示不一致
import { formatCheckpointAddress } from '@/utils/checkpoint-normalizer'
// 图片地址解析：全 App 唯一实现（列表 / 详情共用同一套规则，见 utils/image-url.js）
import { resolveImageUrls } from '@/utils/image-url'
import storage from '@/utils/storage'
import constant from '@/utils/constant'
import { pickPhoneField } from '@/utils/phone-call-core'
import { isTaskRead } from '@/utils/task-read'

const STATUS_CLASS_MAP = {
  review: 'review',
  pending: 'pending',
  finished: 'finished',
  overdue: 'overdue',
  unfinished: 'pending',
  pendingReview: 'review'
}

const ISSUE_STATUS_MAP = {
  '0': { text: '未处理', className: 'pending' },
  '1': { text: '待审核', className: 'review' },
  '2': { text: '已完成', className: 'finished' },
  '3': { text: '超时', className: 'overdue' }
}

/**
 * 详情缓存键。
 * ★ 必须带 userId：缓存里含审核意见、整改内容、整改照片，是「谁的账号处理到哪一步」的副本。
 *   键里不带账号时，同一台设备换账号登录后打开同一个 issueId，会先渲染上一账号留下的详情
 *   （`pages/taskView/index.vue#refreshOnReturn` 是先读缓存再静默刷新，刷新一失败就一直显示）。
 * ★ 旧键 `task_detail_<id>` 不再读取（读它会重新引入串账号），由 utils/session.js 在登出时清掉。
 */
export function getTaskStorageKey(taskId) {
  let userId = ''
  try {
    userId = String(storage.get(constant.id) || '')
  } catch (e) {
    userId = ''
  }
  return userId ? `task_detail_${userId}_${taskId}` : `task_detail_${taskId}`
}

function pickValue(...values) {
  return values.find(value => value !== undefined && value !== null && value !== '') || ''
}

function normalizeReadStatus(value) {
  return value === true || value === 1 || String(value) === '1' || String(value).toLowerCase() === 'true'
}

function toImageArray(value) {
  if (Array.isArray(value)) return value.filter(Boolean)
  if (!value) return []

  const text = String(value).trim()
  if (!text) return []

  if (text.startsWith('[') && text.endsWith(']')) {
    return text
      .slice(1, -1)
      .split(',')
      .map(item => item.trim().replace(/^['"]|['"]$/g, ''))
      .filter(Boolean)
  }

  return text
    .split(',')
    .map(item => item.trim())
    .filter(Boolean)
}

/**
 * 现场图片 → 可渲染地址。
 *
 * ★ 历史缺陷（就是「上传成功但详情页回显不出来」）：这里原来只做数组归并，
 *   把后端给的相对地址（`/profile/upload/…`）原样塞进 `<image src>`。
 *   相对路径在 App 端没有 base，图片必然裂；而列表侧走的是另一套拼接逻辑，
 *   于是同一张照片列表能看、详情裂 —— 两处规则不一致才是根因，不是接口没返地址。
 *   现在统一由 utils/image-url.js 解析（幂等，缓存里已解析过的地址再跑一遍也不会二次拼域名）。
 */
function normalizeImages(task) {
  return resolveImageUrls([
    ...toImageArray(task.images),
    ...toImageArray(task.imageUrls),
    ...toImageArray(task.image)
  ])
}

function normalizeReplyImages(task) {
  return resolveImageUrls([
    ...toImageArray(task.replyImages),
    ...toImageArray(task.replyImageUrls),
    ...toImageArray(task.finishImages),
    ...toImageArray(task.handleImages),
    ...toImageArray(task.replyImage)
  ])
}

function normalizeVerifyResult(result) {
  const value = result == null ? '' : String(result)
  if (value === '1' || value === 'pass' || value === 'passed' || value === 'true') {
    return { value, text: '审核通过', className: 'verify-result__status--pass' }
  }
  if (value === '0' || value === 'reject' || value === 'rejected' || value === 'false') {
    return { value, text: '审核驳回', className: 'verify-result__status--reject' }
  }
  if (!value) {
    return { value: '', text: '', className: '' }
  }
  return { value, text: value, className: 'verify-result__status--unknown' }
}

function getStatus(task) {
  if (task.statusText) {
    return {
      text: task.statusText,
      className: STATUS_CLASS_MAP[task.statusKey] || 'pending'
    }
  }

  const issueStatus = task.issueStatus != null ? String(task.issueStatus) : ''
  return ISSUE_STATUS_MAP[issueStatus] || { text: '未知状态', className: 'pending' }
}

function isNoHazardTask(task) {
  const category = pickValue(task.issueCategoryDesc, task.issueCategory)
  return category === '无隐患'
}

/* ─────────────────────────── 「去完成」语义的唯一定义处 ───────────────────────────
 *
 * 「去完成」= 待办人进入整改流程（pages/taskReply/index）把这条任务办掉，
 * 与「审核」（utils/task-verify.js）是**两个方向相反的动作**，不共用判定：
 *   · 去完成 —— 待办人办任务，前置状态是「未处理 / 超时」；
 *   · 审核   —— 发起人验整改，前置状态是「待审核」。
 * 两者在同一状态上互斥（待审核的不可去完成、未处理的不可审核），
 * 因此这里的状态码必须与 utils/task-verify.js#REVIEW_STATUS 严格错开。
 *
 * 为什么要收口到这里而不是写在页面里：判定要读三个来源 —— 状态码、隐患类别、
 * 当前登录用户 —— 详情页只是**其中一个**入口（列表页的「去完成」按钮走的是
 * pages/taskRecord 的 canHandleTask）。条件一旦在两个入口各写一份，改一处漏一处，
 * 就会出现「列表能点、详情不能点」或「审核中还能去完成」这类无编译报错的不一致。
 * 这也是本文件余下部分（归一化）一贯的做法：口径只定义一次。
 */

/**
 * 可以「继续完成」的 issueStatus 码值：未处理 / 超时。
 *
 * '1'（待审核）与 '2'（已完成）都不在其中 —— 前者已提交在等审核，再点「去完成」
 * 会把同一条任务重复整改；后者已闭环，整改动作没有业务意义。
 * 与 pages/taskRecord/index.vue 的 INCOMPLETE_STATUS 同源（'0','3'）。
 */
export const COMPLETABLE_STATUS = ['0', '3']

/**
 * 任务载荷里「待办人 ID」的候选字段名（按可靠性排序，取第一个非空值）。
 *
 * 只收「语义上明确指向办事人」的名字：发起人相关的字段（createUserId 等）不得混进来，
 * 否则身份比对会反向 —— 把真正的待办人挡在门外。后端字段名有变时只改这一行。
 */
export const ASSIGNEE_ID_FIELDS = ['assigneeUserId', 'assigneeId', 'todoUserId', 'handleUserId']

/**
 * 任务载荷里「审核人 ID」的候选字段名（按可靠性排序，取第一个非空值）。
 *
 * ★ 2026-10-20 新增：单流之后同一条事件会**同时**出现在发起人与处理人的列表里，
 *   审核按钮不能再"整栏都显示" —— 处理人看到自己的待审核条目时不该有审核权。
 *   最可靠的判据就是后端直出的审核人用户 ID（契约见
 *   deliverables/我的任务-单流改造-后端契约-20261020.md §5.1）。
 *
 * 字段取不到时**不在这里推导**：审核权仍交给
 * utils/task-form-linkage.js#resolveCardReviewer 按角色链兜底 ——
 * 两处各写一套推导，就会出现"这边说能审、那边说不能"。
 */
export const REVIEWER_ID_FIELDS = ['reviewerUserId', 'reviewUserId', 'auditUserId', 'verifyUserId']

/**
 * 任务载荷里「发起人 ID」的候选字段名（按可靠性排序，取第一个非空值）。
 *
 * ★ 2026-10-25 新增：审核权从「上级角色」收窄到「发起人本人」。
 *   角色级判定的漏洞是同角色的多个账号都能审（两个安全员都能批同一条），
 *   人级判据只能由后端直出，前端不接受姓名（`creator` / `createBy` 可能是人名）。
 *   契约见 deliverables/发起人审核与签字确认-后端契约-20261025.md §4.1。
 */
export const CREATOR_ID_FIELDS = ['creatorUserId', 'createUserId', 'publishUserId', 'reportUserId']

/** 任务载荷里「检查人/发起人电话」的候选字段名（按可靠性排序） */
export const CREATOR_PHONE_FIELDS = [
  'creatorPhone',
  'createUserPhone',
  'publishUserPhone',
  'reportUserPhone',
  'discoverUserPhone',
  'inspectorPhone',
  'inspectorPhonenumber'
]

/** 任务载荷里「被检查人/待办人/责任人电话」的候选字段名（按可靠性排序） */
export const ASSIGNEE_PHONE_FIELDS = [
  'assigneePhone',
  'assigneeUserPhone',
  'todoUserPhone',
  'handleUserPhone',
  'responsibleUserPhone',
  'effectiveChargePersonPhone',
  'chargePersonPhone',
  'inspecteePhone'
]

/** 任务载荷里「实际完成整改的处理人 ID」候选字段名（多人共办时区分"派给谁"与"谁办完"） */
export const HANDLER_ID_FIELDS = [
  'handleUserId', 'handle_user_id',
  'replyUserId', 'reply_user_id',
  'finishUserId', 'finish_user_id'
]

/**
 * 该值是否「像」一个纯数字 ID。
 *
 * 只用来挡住一类误判：项目里同一个字段名在个别接口上可能是**姓名**而非 ID
 * （如 chargePerson 在检查点接口是责任人 ID，在别处可能直接是名字）。
 * 若拿姓名去和数字 ID 比对，必然不相等 → 会把真正的待办人挡在门外。
 * 因此只在两侧都是纯数字时才启用身份比对，其余一律放行（见 canCompleteTask 的取舍说明）。
 */
function looksLikeId(value) {
  return /^\d+$/.test(String(value == null ? '' : value).trim())
}

/** 从任务载荷里取全部「待办人 ID」数组（去重），无则返回 [] */
export function getTaskAssigneeIds(task = {}) {
  const ids = extractTaskAssigneeIds(task)
  if (ids.length) return ids
  const single = String(pickValue(...ASSIGNEE_ID_FIELDS.map(field => task[field])) || '').trim()
  return single ? [single] : []
}

/** 从任务载荷里取首位「待办人 ID」，取不到返回 ''（保持单值调用方兼容） */
export function getTaskAssigneeId(task = {}) {
  const ids = getTaskAssigneeIds(task)
  return ids[0] || ''
}

/** 从任务载荷里取「实际办理人 ID」（多人任务已提交整改后才有值），取不到返回 '' */
export function getTaskHandlerId(task = {}) {
  if (!task || typeof task !== 'object') return ''
  return String(pickValue(...HANDLER_ID_FIELDS.map(field => task[field])) || '').trim()
}

/** 从任务载荷里取「审核人 ID」，取不到返回 '' */
export function getTaskReviewerId(task = {}) {
  return String(pickValue(...REVIEWER_ID_FIELDS.map(field => task[field])) || '').trim()
}

/** 从任务载荷里取「发起人 ID」，取不到返回 '' */
export function getTaskCreatorId(task = {}) {
  return String(pickValue(...CREATOR_ID_FIELDS.map(field => task[field])) || '').trim()
}

/**
 * 这条任务是否为「自派自办」—— 发起人就是实际处理人。
 *
 * 多人共办扩展规则：
 *   1) 已产生实际处理人（handlerId）时，以 `creatorId === handlerId` 为准；
 *   2) 尚未处理但指定了当前操作人（actorUserId，如任务办理页）时，
 *      若当前操作人在待办人集合内且等于发起人，则本次提交免审核直接完成；
 *   3) 静态视角（未处理且无 actorUserId）下，仅唯一待办人且等于发起人时才返回 true，
 *      确保多人任务由非发起人办理后仍正常走发起人审核。
 *
 * @param {Object} task 任务载荷
 * @param {string|number} [actorUserId=''] 当前操作人用户 ID（可选）
 * @returns {boolean}
 */
export function isSelfDispatchedTask(task = {}, actorUserId = '') {
  if (!task) return false
  const creatorId = getTaskCreatorId(task)
  if (!looksLikeId(creatorId)) return false

  const handlerId = getTaskHandlerId(task)
  if (looksLikeId(handlerId)) {
    return creatorId === handlerId
  }

  const assigneeIds = getTaskAssigneeIds(task).filter(looksLikeId)
  if (!assigneeIds.length) return false

  const actorId = String(actorUserId == null ? '' : actorUserId).trim()
  if (looksLikeId(actorId)) {
    return assigneeIds.includes(actorId) && creatorId === actorId
  }

  return assigneeIds.length === 1 && creatorId === assigneeIds[0]
}

/**
 * 当前用户能否对该任务发起整改（决定详情页 / 列表行是否出现「去完成」）。
 *
 * 判定阶梯（任一不满足即返回 false）：
 *   ① 任务存在；
 *   ② 不是「无隐患」任务 —— 这类任务在归一阶段就被视为已完成（见 isNoHazardTask），
 *      不存在整改动作，给它配「去完成」会与卡片上的「已完成」标签自相矛盾；
 *   ③ 状态是「未处理 / 超时」。兼容两种载荷：有 issueStatus 用码值判，只有 statusText
 *      用文案判；**两者都取不到时放行**（缺字段说明链路异常，此时按钮仍在，用户至少
 *      能点到明确提示，而不是面对一个凭空消失的入口）；
 *   ④ 归属比对（尽力而为）：
 *      · 后端给了 `myRelation` 且为 `'creator'` → **明确不是处理人，直接拒绝**
 *        （单流后这就是必然场景：他发起的这条事件也会出现在他的列表里）；
 *      · 给了明确的「待办人 ID」且本地也有纯数字用户 ID → 要求二者一致；
 *      · 任一侧取不到 ID → 不拦截（后端漏下发一个字段，不该让真正的待办人失去入口）。
 *
 * ★ 2026-10-19：原 ③′「交付物闸门」（只让网核员看到「去完成」）已删除。
 *   完成是业务动作，不再受安全检查身份限制；「这条任务是不是给我的」由 ④ 负责，
 *   这是**归属校验**而不是身份校验 —— 它保证任务派给谁、谁才能办。
 *
 * ★ 2026-10-20：④ 增加 myRelation 短路。改造前列表行不带归属字段，
 *   发起人在「待处理」栏里看到自己发出去的那条，也会长出「去完成」按钮，
 *   点进去再被详情页拦掉 —— 典型的"列表能点、点进去不能点"。
 *
 * @param {Object} task 已归一化的任务对象（normalizeTaskDetail / normalizeTask 的输出，或原始载荷）
 * @param {{userId?: string|number, userName?: string, accountRoleKey?: string}} [currentUser] 当前登录用户
 * @returns {boolean}
 */
export function canCompleteTask(task, currentUser = {}) {
  if (!task) return false

  // ② 无隐患任务：归一后即「已完成」，无整改动作
  if (isNoHazardTask(task)) return false

  // ③ 状态闸门
  const rawStatus = task.issueStatus
  const hasStatus = rawStatus !== undefined && rawStatus !== null && String(rawStatus) !== ''
  if (hasStatus) {
    if (!COMPLETABLE_STATUS.includes(String(rawStatus))) return false
  } else {
    const statusText = String(task.statusText || '')
    if (statusText && statusText !== '未处理' && statusText !== '待处理' && statusText !== '超时') return false
  }

  // ③′ 后端权威判定（契约 §C7）：`canOperate` 由后端 `isTaskOwner` 算出。
  //   ★ 有就**直接采信**，不再自己推 —— 因为前端拿不到角色集合，也不知道
  //     "按角色派发、assignee 为空"该归谁，自推必然与后端不一致
  //     （表现为"列表能点、点进去后端拒绝"）。
  //   ★ 放在状态闸门**之后**：状态是结构性事实，比权限更基础；
  //     后端即便误标 true，也不该让「已完成」的任务长出「去完成」。
  if (typeof task.canOperate === 'boolean') return task.canOperate

  // ④ 归属闸门（**不是**身份校验：只比"这条任务是不是派给我的"）
  //   ★ 先看后端直出的关系：'creator' 就是"我只是发起人"，没有办理权。
  const relation = String(task.myRelation || '').toLowerCase()
  if (relation === 'creator') return false
  if (relation === 'assignee' || relation === 'both') return true

  const selfId = String(currentUser && currentUser.userId != null ? currentUser.userId : '').trim()
  const numericAssigneeIds = getTaskAssigneeIds(task).filter(looksLikeId)

  if (looksLikeId(selfId) && numericAssigneeIds.length > 0 && !numericAssigneeIds.includes(selfId)) {
    return false
  }

  return true
}

/**
 * 归一「本任务要填写哪张表」。
 * 任务由「安全检查」发布时带上 formKey（daily | weekly | monthly），
 * 下级点「去完成」时据此渲染对应表格字段（与三张表 schema 同源）。
 *
 * 兼容取值：formKey / safetyFormKey / formType 任一命中即可；
 * 命中不到时回落到 ''（卡片按「无绑定表格」形态渲染，只保留整改说明与拍照，
 * 与改造前的行为一致，不会因缺字段而报错）。
 */
const SAFETY_FORM_KEYS = ['daily', 'weekly', 'monthly']

function normalizeFormKey(task) {
  const raw = pickValue(task.formKey, task.safetyFormKey, task.formType, task.tableType)
  const key = String(raw || '').trim().toLowerCase()
  return SAFETY_FORM_KEYS.includes(key) ? key : ''
}

/**
 * 归一「关联检查表」摘要（2026-10-14 新增，配合「任务 ↔ 检查表」联动）。
 *
 * 数据来源：后端在任务详情里聚合下发的 inspectionForm 字段（《前后端修改文档》§2.4 F2）。
 *
 * ── 三处刻意的不对称，都是有原因的 ──
 *   1) **后端未下发时返回 null，而不是补一个全默认值的对象**。
 *      补默认值会把"没有这张表"和"后端没告诉我有这张表"混成同一种形态，
 *      而两者的界面行为完全不同：前者是"可直接填写"，后者要走降级判定。
 *      区分方式见 utils/task-form-linkage.js 的降级规则。
 *   2) **canSubmitForm 单独带一个 hasGateFlag**。
 *      它是「后端有没有就这件事表过态」的标记：只有后端确实下发了这个布尔值，
 *      前端才把 false 当成"后端说不行"；否则 false 只是默认值，
 *      按它处理会把"没下发"误读成"不许提交"，从而藏掉真正的待办人唯一的入口。
 *   3) **不让调用方直接读这个对象的字段做判断**：门禁判定一律走
 *      utils/task-form-linkage.js#resolveLinkageGate，本函数只负责把后端口径翻译成
 *      结构清晰的形状（字段名兜底、类型归一），不承担任何业务判定。
 *
 * @returns {Object|null} 无关联表信息时返回 null
 */
function normalizeInspectionForm(task) {
  // 兼容几种可能的落地字段名：后端最终用哪个只改这一行
  const raw = pickValue(task.inspectionForm, task.inspection, task.formInfo)
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null

  const hasGateFlag = raw.canSubmitForm !== undefined && raw.canSubmitForm !== null

  return {
    formId: String(pickValue(raw.formId, raw.id) || ''),
    // ★ 状态码统一按字符串处理（后端是 CHAR(1)），缺失时给 '' 而不是 '0'
    //   —— '0' 是「草稿」，是一个真实状态，用兜底值冒充它会让界面谎报成"已有草稿"。
    formStatus: raw.formStatus === undefined || raw.formStatus === null ? '' : String(raw.formStatus),
    formKey: String(pickValue(raw.formKey, task.formKey) || ''),
    // ★ 只有显式 true 才算"后端允许"：值可能是字符串 'true'
    canSubmitForm: raw.canSubmitForm === true || String(raw.canSubmitForm) === 'true',
    hasGateFlag,
    formLockedReason: String(pickValue(raw.formLockedReason, raw.lockedReason) || '')
  }
}

/**
 * 归一「下发关系」：谁发布给谁。
 * 仅用于在填写卡片顶部说明「本任务由 X 下发给你，需填写 Y 表」，
 * 缺失时返回空串，不阻塞任何流程。
 */
function normalizeDispatch(task) {
  const fromRole = pickValue(task.publishRoleKey, task.fromRoleKey, task.dispatchFromRole)
  const toRole = pickValue(task.targetRoleKey, task.toRoleKey, task.dispatchToRole)
  const fromName = pickValue(task.publishUserName, task.fromUserName, task.dispatchFromName)
  const toName = pickValue(task.targetUserName, task.toUserName, task.dispatchToName)
  return {
    fromRole: String(fromRole || ''),
    toRole: String(toRole || ''),
    fromName: String(fromName || ''),
    toName: String(toName || '')
  }
}

export function normalizeTaskDetail(task = {}) {
  const status = getStatus(task)
  /**
   * 楼宇 / 学院都兼容「平铺字符串」与「嵌套对象」两种下发形态：
   * RuoYi 风格常返回 dept:{deptName}、building:{name}，
   * 直接取 task.deptName 会拿到 undefined。传对象进去由 toPlainText 取名称子字段。
   */
  const buildingName = pickValue(task.bcName, task.bCName, task.buildingName, task.building)
  const checkpointName = pickValue(task.checkpointName, task.checkPointName, task.pointName)
  /**
   * 学院 / 单位名称：隐患任务接口的字段命名不统一，常见写法全部认。
   * 取不到时为空串，名称自动降级为「楼宇 · 房间号」，不会出现空段或分隔符残留。
   */
  const unitName = pickValue(
    task.unitName,
    task.unit_name,
    task.unit,
    task.deptName,
    task.dept_name,
    task.dept,
    task.collegeName,
    task.college_name,
    task.orgName,
    task.org_name
  )
  const roomNum = pickValue(task.roomNum, task.room_num)
  /**
   * 检查点名称 = 学院 · 楼宇 · 房间号。
   * ★ roomNum 缺失时用 checkpointName 顶末段：formatCheckpointAddress 只在三段全空时
   *   才回退 checkpointName，若这里不顶位，会出现「有学院有楼宇、房间名却整段消失」。
   */
  const composedCheckpoint = formatCheckpointAddress({
    unitName,
    buildingName,
    roomNum: roomNum || checkpointName,
    checkpointName
  })
  const checkpoint = pickValue(
    composedCheckpoint,
    task.buildingCheckpointName,
    task.checkpointFullName,
    checkpointName,
    task.checkpointLocation,
    task.location
  )
  const location = pickValue(task.location, task.checkpointLocation, checkpointName)
  const replyText = pickValue(task.replyText, task.replyContent, task.finishDesc, task.finishRemark, task.handleRemark)
  const replyImages = normalizeReplyImages(task)
  const noHazard = isNoHazardTask(task)
  const verifyResult = normalizeVerifyResult(pickValue(
    task.verifyResult,
    task.auditResult,
    task.reviewResult,
    task.checkResult,
    task.approvalResult
  ))
  const verifyRemark = pickValue(
    task.verifyRemark,
    task.auditRemark,
    task.reviewRemark,
    task.checkRemark,
    task.approvalRemark,
    task.verifyOpinion,
    task.auditOpinion,
    task.reviewOpinion
  )
  const verifyTime = pickValue(task.verifyTime, task.auditTime, task.reviewTime, task.checkTime, task.approvalTime)

  const hasActualReply = task.hasReply === true || Boolean(replyText) || replyImages.length > 0
  const formattedAssignees = formatAssigneeNames(task)
  const handlerName = pickValue(task.replyUserName, task.handleUserName, task.finishUserName)
  const displayAssignees = pickValue(
    formattedAssignees,
    task.assignee,
    task.responsibleUserName,
    task.chargePersonName
  )
  const resolvedReply = {
    isNoHazard: noHazard && !hasActualReply,
    hasReply: noHazard ? true : hasActualReply,
    assignee: pickValue(handlerName, displayAssignees, '待办人'),
    content: replyText,
    images: replyImages,
    time: pickValue(task.replyTime, task.finishTime, task.completeTime, task.handleTime)
  }

  const resolvedStatus = noHazard
    ? { text: '已完成', className: 'finished' }
    : status

  return {
    ...task,
    title: pickValue(task.issueTitle, task.title, task.content, '任务详情'),
    description: pickValue(task.issueDesc, task.content, '暂无任务描述'),
    rectificationMeasures: pickValue(
      task.rectificationMeasures,
      task.rectificationMeasure,
      task.issueSol,
      task.issueSolution,
      task.solution,
      task.solutionDesc,
      task.rectification,
      '暂无整改措施'
    ),
    locationText: [buildingName, location].filter(Boolean).join(' · ') || '暂无位置信息',
    statusText: resolvedStatus.text,
    statusClass: resolvedStatus.className,
    // 以码值为准（见 utils/safety-forms.js#hazardLevelDisplay），文案仅作兜底
    levelText: hazardLevelDisplay(
      pickValue(task.issueLevel),
      pickValue(task.issueLevelDesc, task.levelText)
    ),
    issueCategory: pickValue(task.issueCategoryDesc, task.issueCategory),
    creator: pickValue(task.creator, task.discoverUserName, task.name, '未知'),
    creatorPhone: pickPhoneField(task, CREATOR_PHONE_FIELDS),
    assignee: pickValue(displayAssignees, '未知'),
    assigneePhone: pickPhoneField(task, ASSIGNEE_PHONE_FIELDS),
    assigneeUserIds: getTaskAssigneeIds(task),
    handleUserId: getTaskHandlerId(task),
    handleUserName: handlerName,
    checkpoint,
    deadline: pickValue(task.deadline, task.deadlineTime, task.time, '暂无截止时间'),
    createTime: pickValue(task.createTime, task.discoverTime, '未知'),
    images: normalizeImages(task),
    reply: resolvedReply,
    /** 本任务要填写的表：daily | weekly | monthly（'' = 未绑定表格） */
    formKey: normalizeFormKey(task),
    /** 下发关系：谁发布给谁（缺失时各字段为空串） */
    dispatch: normalizeDispatch(task),
    /**
     * 关联检查表摘要（null = 后端未下发）。
     * ★ 只做形状归一，**不含任何门禁判定** —— 判定见 utils/task-form-linkage.js。
     */
    inspectionForm: normalizeInspectionForm(task),
    verification: {
      hasVerify: Boolean(verifyResult.value || verifyRemark || verifyTime),
      result: verifyResult.value,
      statusText: verifyResult.text || (verifyRemark || verifyTime ? '已审核' : ''),
      statusClass: verifyResult.className || (verifyRemark || verifyTime ? 'verify-result__status--unknown' : ''),
      remark: verifyRemark,
      time: verifyTime
    },
    isRead: isTaskRead(task)
  }
}

export function cacheTaskDetail(task) {
  const taskId = task && (task.taskId || task.issueId)
  if (!taskId) return ''

  uni.setStorageSync(getTaskStorageKey(taskId), task)
  return taskId
}

export function getCachedTaskDetail(taskId) {
  if (!taskId) return null

  const cachedTask = uni.getStorageSync(getTaskStorageKey(taskId))
  return cachedTask ? normalizeTaskDetail(cachedTask) : null
}
