/** 「安全检查任务 → 检查表」联动的门禁唯一真源。 */

import {
  COMPLETABLE_STATUS,
  canCompleteTask,
  getTaskAssigneeId,
  getTaskCreatorId,
  getTaskReviewerId,
  isSelfDispatchedTask
} from '@/utils/task-detail'
// ★ 只为拿「待审核」这一个码值常量（不复制 string '1'，也不在此重写审核状态机）
import { REVIEW_STATUS } from '@/utils/task-verify'
import { FORM_STATUS, normalizeFormStatus, needsUpperConfirm } from '@/utils/inspection-constant'
import { getFormByRoleKey, getSafetyForm, isCardOnlyRole } from '@/utils/safety-forms'
import {
  getDirectSubordinateRoles,
  getSafetyRole,
  getSupervisorRoleKey,
  hasSafetyAdminRole,
  normalizeRole
} from '@/utils/safety-role'

/* ============================================================================
 * ctx 归一：把「账号唯一身份」并进「当前用户」
 * ==========================================================================*/

/**
 * 「填完这张表之后做什么」的提示短语（拼在"请填写X"之后）。
 * @param {string} formKey daily | weekly | monthly | ''
 * @returns {string} 提示短语（不含前导"请填写X"）
 */
function formSubmitTip(formKey) {
  return needsUpperConfirm(formKey)
    ? '并提交给上级确认'
    : '并提交（提交后本环节即完成，无需上级确认）'
}

/**
 * 把 ctx.accountRoleKey 并进 ctx.currentUser，供 canCompleteTask 使用。
 * @param {{accountRoleKey?: string, currentUser?: Object}} ctx
 * @returns {Object} 合并后的用户上下文
 */
function mergeGateUser(ctx = {}) {
  const user = ctx.currentUser && typeof ctx.currentUser === 'object' ? ctx.currentUser : {}
  if (user.accountRoleKey) return user
  return { ...user, accountRoleKey: ctx.accountRoleKey || '' }
}

/* ============================================================================
 * 门禁枚举
 * ==========================================================================*/

/** 门禁的六种结果。页面**只消费枚举**，不自行拼装条件。 */
export const LINKAGE_GATE = {
  /** 可办理任务：任务未处理或超时，等下级去完成（对应 issueStatus '0' / '3'） */
  CAN_HANDLE: 'can_handle',
  /** 待审核：下级已提交，等任务发起人审核（对应 issueStatus '1'） */
  AWAIT_VERIFY: 'await_verify',
  /** 可提交检查表：任务已审核通过，且关联表尚未提交/确认 ★ 门禁打开 */
  CAN_SUBMIT_FORM: 'can_submit_form',
  /** 关联表已提交 / 已确认 / 已归档：只读（此时任务侧状态已无意义） */
  FORM_DONE: 'form_done',
  /** ★ 只填任务卡片的角色任务已审核通过：卡片流程已闭环，无表单可填 */
  CARD_CLOSED: 'card_closed',
  /** ★ v1.1 新增｜我是**审核人**：下级提交的卡片任务已审核通过 → 解锁我自己的岗位表 */
  SUPERVISOR_UNLOCKED: 'supervisor_unlocked',
  /** 数据异常或业务上无动作可做（如「无隐患」任务） */
  BLOCKED: 'blocked'
}

/**
 * 需要「先审核下级卡片任务、才能填写本岗位表」的序列门禁名单。
 *
 * ★ 2026-11-11 业务决定：**全部账号、全部身份一律取消该门禁**。
 *   安全处巡查（安全员）、学院领导（安全总监 / 第一责任人）、网格员，
 *   以及其余任何账号，进入「安全管理」后都不再要求先审核下级提交的任务卡片，
 *   本人身份对应的表可直接填写。
 *   这里保留常量与 {@link requiresSupervisorGate} 的开关语义（而不是删掉函数），
 *   是因为页面只认这一个判据；将来若要恢复，把角色 key 填回数组即可。
 */
export const SUPERVISOR_GATED_ROLES = []

/** 当前身份是否属于「需要序列门禁」的角色（供页面决定"是否要拦"）。 */
export function requiresSupervisorGate(accountRoleKey) {
  if (!accountRoleKey) return false
  // 名单为空 → 恒为 false（见 SUPERVISOR_GATED_ROLES 的 2026-11-11 说明）
  if (!SUPERVISOR_GATED_ROLES.length) return false
  return SUPERVISOR_GATED_ROLES.indexOf(normalizeRole(accountRoleKey)) !== -1
}

/** 不可操作时给用户的兜底原因。★ 任何 reason 为空的情况都回退到它，绝不返回空串 */
const FALLBACK_REASON = '当前任务暂无可执行的操作'

/** 已进入不可逆流程的表状态：这些状态下检查表不再接受提交 */
const FORM_LOCKED_STATUSES = [FORM_STATUS.SUBMITTED, FORM_STATUS.CONFIRMED, FORM_STATUS.ARCHIVED]

/* ============================================================================
 * URL 构造（调用点与推送契约共用，避免各页手拼路径）
 * ==========================================================================*/

/**
 * 检查表填写落地页路径。
 * @param {string} taskId 任务主键（issueId）
 * @returns {string} 无 taskId 时返回空串（调用方据此不渲染入口，而不是给一个坏链接）
 */
export function buildFillPageUrl(taskId) {
  const id = taskId === undefined || taskId === null ? '' : String(taskId).trim()
  if (!id) return ''
  return `/pages/safety/fill/index?taskId=${encodeURIComponent(id)}`
}

/** 任务详情页路径（审核视角入参见 pages/taskView 的 onLoad） */
export function buildTaskDetailUrl(taskId) {
  const id = taskId === undefined || taskId === null ? '' : String(taskId).trim()
  if (!id) return ''
  return `/pages/taskView/index?issueId=${encodeURIComponent(id)}`
}

/** 检查表详情页路径（入参名 formId，与 pages/safety/formDetail 的 onLoad 一致） */
export function buildFormDetailUrl(formId) {
  const id = formId === undefined || formId === null ? '' : String(formId).trim()
  if (!id) return ''
  return `/pages/safety/formDetail/index?formId=${encodeURIComponent(id)}`
}

/* ============================================================================
 * 本机上下文桥（tab 页无法收参的兜底通道）
 * ==========================================================================*/

/** 「带任务进入检查表」的上下文桥存储键。 */
export const PENDING_FORM_TASK_KEY = 'pending_form_task:v1'

/**
 * 把「要填哪个任务」写进上下文桥，供「安全检查管理处」tab 页在 onShow 时消费。
 * @param {string} taskId 任务主键
 * @returns {boolean} 是否写入成功（无 taskId 或本机存储不可用时返回 false）
 */
export function setPendingFormTask(taskId) {
  const id = taskId === undefined || taskId === null ? '' : String(taskId).trim()
  if (!id) return false
  try {
    uni.setStorageSync(PENDING_FORM_TASK_KEY, { taskId: id })
    return true
  } catch (e) {
    console.error('[task-form-linkage] 写入待填任务上下文失败:', e)
    return false
  }
}

/* ============================================================================
 * 主入口
 * ==========================================================================*/

/**
 * 取任务的稳定主键（与 utils/task-list.js#getTaskKey 同一口径：优先 issueId 再 taskId）。
 * @returns {string} 无主键返回 ''
 */
export function getLinkageTaskId(task) {
  if (!task) return ''
  return String(task.issueId || task.taskId || '')
}

/** 任务状态归一：缺失返回 ''（不折叠成 '0' —— 折叠会把"后端漏下发"误判成"未处理"） */
function readIssueStatus(task) {
  const value = task && task.issueStatus
  if (value === undefined || value === null) return ''
  return String(value).trim()
}

/**
 * 「这条任务是否**有可能**打开检查表门禁」—— 门禁的**必要条件**，不是判定本身。
 * @param {Object} task 已归一化或原始的任务载荷
 * @returns {boolean}
 */
export function isFormGateCandidate(task) {
  if (!task) return false
  // ④/⑥/⑦ 各档都不产生 canSubmitForm，只有 ③（审核通过）会产生 → 状态必须是 '2'
  if (readIssueStatus(task) !== '2') return false
  // ③ 内还有「未绑定检查表的老任务」分支，同样不产生 canSubmitForm
  return String(task.formKey || '') !== ''
}

/**
 * 当前身份是否为「只填任务卡片、不填固定表格」的角色。
 * @param {string} accountRoleKey 当前身份
 * @returns {boolean} true = 该身份只填任务卡片，无固定表格岗位
 */
export function isTaskCardOnlyRole(accountRoleKey) {
  if (!accountRoleKey) return false
  return isCardOnlyRole(normalizeRole(accountRoleKey))
}

/** 任务上的时间字段 → 毫秒（取不到返回 0）。用于"取最新一条解锁信号"，排序不确定时仍稳定 */
function taskTimeValue(task) {
  if (!task) return 0
  const raw = task.createTime || task.discoverTime || task.updateTime || task.submitTime || ''
  if (!raw) return 0
  // 与 utils/task-list.js#parseDate 同一处理：'YYYY-MM-DD HH:mm:ss' 在部分引擎上直接
  // new Date() 会得到 Invalid Date，故先换成 '/' 分隔。
  const parsed = new Date(String(raw).replace(/-/g, '/')).getTime()
  return Number.isFinite(parsed) ? parsed : 0
}

/** 任务上的"接收角色 key"：优先下发关系，其次 targetRoleKey（后端两种写法都出现过） */
function readTargetRoleKey(task) {
  if (!task) return ''
  const fromDispatch = task.dispatch && task.dispatch.toRole
  return normalizeRole(fromDispatch || task.targetRoleKey || '')
}

/** 任务上的"发布角色 key"：优先下发关系，其次 publishRoleKey。 */
function readPublisherRoleKey(task) {
  if (!task) return ''
  const fromDispatch = task.dispatch && task.dispatch.fromRole
  return normalizeRole(fromDispatch || task.publishRoleKey || '')
}

/* ============================================================================
 * 审核模式：谁有权审这条任务
 * ==========================================================================*/

/**
 * 审核模式枚举 —— 与后端 `verifyMode` 逐字对应
 * （契约见 deliverables/自派自办免审核-后端契约-20261025.md §2）。
 */
export const VERIFY_MODE = {
  /** 发起人审核：发起人 ≠ 处理人，由发起那条任务的人验收 */
  CREATOR: 'creator',
  /**
   * 上级审核：**仅兼容保留**。
   * ★ 2026-10-25 二次调整后，自派自办一律走 `none`（提交即完成），
   *   前端不再推导出 supervisor；只有当后端显式下发该值时才生效（灰度期兼容）。
   */
  SUPERVISOR: 'supervisor',
  /** 无需审核：发起人 == 处理人（自己派给自己），提交即完成 */
  NONE: 'none'
}

/** 审核模式的展示名（唯一来源，页面不要各写一套） */
export const VERIFY_MODE_LABEL = {
  [VERIFY_MODE.CREATOR]: '发起人',
  [VERIFY_MODE.SUPERVISOR]: '上级',
  [VERIFY_MODE.NONE]: '无需审核'
}

/** 纯数字 ID 判定（与 utils/task-detail.js#looksLikeId 同口径，此处不导出） */
function looksLikeNumericId(value) {
  return /^\d+$/.test(String(value == null ? '' : value).trim())
}

/**
 * 解析这条任务走哪种审核模式。
 *
 * 后端下发 `verifyMode` 时**直接采信**（服务端才是判权的主人）；
 * 未下发时才按"发起人是否等于处理人"推导，用于后端未上线阶段的降级。
 *
 * ★ 2026-10-25 规则调整：**自派自办一律免审核**
 *   自己是发起人、又是处理人时，"自己验收自己的活"没有业务意义，
 *   也不该把皮球踢给上级（上级没有参与这条任务的派发决策）。
 *   这类任务在 `/issue/handle` 提交后直接置「已完成」，永远不会进「待审核」。
 *
 * @param {Object} task 任务载荷
 * @returns {string} VERIFY_MODE 之一；任务为空返回 ''
 */
export function resolveVerifyMode(task, ctx = {}) {
  if (!task) return ''
  const actorUserId = ctx && ctx.actorUserId != null ? String(ctx.actorUserId).trim() : ''
  // 多人共办任务在未办理前服务端可能静态标为 creator；若当前操作人本人就是发起人且在待办人中，本次提交免审
  if (actorUserId && isSelfDispatchedTask(task, actorUserId)) {
    return VERIFY_MODE.NONE
  }
  const serverMode = String(task.verifyMode || '').trim().toLowerCase()
  if (
    serverMode === VERIFY_MODE.CREATOR ||
    serverMode === VERIFY_MODE.SUPERVISOR ||
    serverMode === VERIFY_MODE.NONE
  ) {
    return serverMode
  }
  // 自派自办：发起人就是处理人 → 免审核，提交即完成
  if (isSelfDispatchedTask(task, actorUserId)) return VERIFY_MODE.NONE
  return VERIFY_MODE.CREATOR
}

/**
 * 自派自办时的「上级审核」解析 —— **仅灰度期兼容**。
 *
 * 当前规则下自派自办恒为 `none`，本函数只有一种情况会被走到：
 * 后端仍显式下发 `verifyMode = 'supervisor'`（旧口径未清理完）。
 * 那时按"我是不是处理人的直接上级"判定，绝不允许发起人本人自审自批。
 *
 * ★ 这里**不做"我的唯一直接下级"兜底**：凭"我在链上有下级"就放行，
 *   等于让安全员审自己提交的整改 —— 这正是要堵掉的漏洞。
 *
 * @returns {Object} 与 resolveCardReviewer 同构的结论
 */
function resolveSupervisorReview(scoped, task, key, role) {
  const noSelfAudit = '发起人与处理人相同，不能自审自批，需由发起人的直接上级审核'
  const targetKey = readTargetRoleKey(task)

  // 处理人角色明确就是我 → 我绝不可能是自己的上级
  if (targetKey && key && normalizeRole(targetKey) === key) {
    return { ...scoped, applicable: true, allowed: false, reason: noSelfAudit }
  }

  // 处理人角色明确是我的直接下级 → 我确实是"处理人的上级"，可审
  if (targetKey && key && getSupervisorRoleKey(targetKey) === key) {
    const sub = getSafetyRole(targetKey)
    return {
      ...scoped,
      applicable: true,
      allowed: true,
      derived: true,
      subordinateRoleKey: targetKey,
      subordinateRoleName: sub ? sub.name : targetKey,
      reason: ''
    }
  }

  if (!role) {
    return {
      ...scoped,
      reason: '发起人与处理人相同，不能自审自批；当前身份不在安全检查四级链条内，无审核权'
    }
  }

  // 处理人角色未下发 / 与链不符 → 无法证明我是上级，明确拒绝（附排查口径）
  return {
    ...scoped,
    applicable: true,
    allowed: false,
    reason: noSelfAudit
  }
}

/**
 * 这条任务由谁审核 —— 本项目的**唯一判定入口**。
 *
 * 判定阶梯：
 *   ⓪ 免审核（自派自办 → verifyMode = none）→ 任何人都不出审核按钮；
 *   ① 后端直出 `reviewerUserId` → 只允许本人，管理员放行；
 *   ② 后端直出 `creatorUserId` → 发起人本人可审；
 *   ③ 灰度期兼容：后端仍下发 `verifyMode = supervisor` 时按"我是不是处理人的上级"判；
 *   ④ 人级字段全缺 → 退回角色链推导（历史行为，保证后端未上线时不会坏）。
 *
 * ★ 2026-10-25 两次调整叠加后的最终口径：
 *   · 审核权从「上级角色」收窄到「发起人本人」（同角色多账号不再都能批）；
 *   · 发起人 == 处理人时不进入审核环节，提交即完成（不踢给上级）。
 *
 * 为什么必须收窄到"人"：角色级判定下，同角色的多个账号都能审同一条任务
 * （两个安全员都能批），而"谁发起、谁验收"是业务上的责任绑定。
 *
 * @param {Object} task 已归一化（utils/task-detail.js#normalizeTaskDetail 输出）或原始载荷
 * @param {Object} [ctx]
 * @param {string} [ctx.accountRoleKey] 当前身份（useUserStore().accountRoleKey）
 * @param {Array<string>} [ctx.roles] 当前账号角色列表 —— **仅**用于识别管理员
 * @param {string|number} [ctx.userId] 当前登录用户 ID（人级判定必需）
 */
export function resolveCardReviewer(task, ctx = {}) {
  const base = {
    applicable: false,
    allowed: false,
    isAdmin: false,
    mode: '',
    modeLabel: '',
    roleKey: '',
    roleName: '',
    subordinateRoleKey: '',
    subordinateRoleName: '',
    creatorId: '',
    assigneeId: '',
    reviewerId: '',
    selfDispatched: false,
    derived: false,
    explicit: false,
    reason: ''
  }

  if (!task) return { ...base, reason: '任务不存在，无法判定审核权' }

  const roles = Array.isArray(ctx.roles) ? ctx.roles : []
  const isAdmin = hasSafetyAdminRole(roles)
  const key = normalizeRole(ctx.accountRoleKey || '')
  const role = key ? getSafetyRole(key) : null
  const mode = resolveVerifyMode(task)

  const scoped = {
    ...base,
    mode,
    modeLabel: VERIFY_MODE_LABEL[mode] || '',
    roleKey: key,
    roleName: role ? role.name : '',
    creatorId: getTaskCreatorId(task),
    assigneeId: getTaskAssigneeId(task),
    reviewerId: getTaskReviewerId(task),
    selfDispatched: isSelfDispatchedTask(task)
  }

  // ⓪ 无需审核：发起人 == 处理人，提交即完成 —— 任何身份（含管理员）都不出审核动作
  if (mode === VERIFY_MODE.NONE) {
    return {
      ...scoped,
      applicable: true,
      allowed: false,
      reason: '本任务由你自行办理（发起人即处理人），提交后自动完成，无需审核'
    }
  }

  const selfId = String(ctx.userId == null ? '' : ctx.userId).trim()

  // ① 后端直出的审核人 ID（人级权威，最高优先级）
  if (looksLikeNumericId(scoped.reviewerId) && looksLikeNumericId(selfId)) {
    if (isAdmin) {
      return { ...scoped, applicable: true, allowed: true, isAdmin: true, explicit: true, reason: '' }
    }
    const allowed = scoped.reviewerId === selfId
    return {
      ...scoped,
      applicable: true,
      allowed,
      explicit: true,
      reason: allowed ? '' : '这条任务不由你审核，只有任务发起人可以审核'
    }
  }

  // ② 后端直出的发起人 ID（人级）：只有发起人本人可审
  //    （自派自办本应已在上面的 ⓪ 返回；能走到这里说明后端显式下发了 supervisor，按灰度兼容处理）
  if (looksLikeNumericId(scoped.creatorId) && looksLikeNumericId(selfId)) {
    if (isAdmin) {
      return { ...scoped, applicable: true, allowed: true, isAdmin: true, explicit: true, reason: '' }
    }
    if (scoped.selfDispatched) return resolveSupervisorReview(scoped, task, key, role)
    if (scoped.creatorId === selfId) {
      return { ...scoped, applicable: true, allowed: true, explicit: true, reason: '' }
    }
    return {
      ...scoped,
      applicable: true,
      allowed: false,
      explicit: true,
      reason: '只有任务发起人可以审核'
    }
  }

  // ③ 灰度期兼容：后端明确下发 supervisor 且本地没有用户 ID → 按角色判"我是不是处理人的上级"
  if (scoped.selfDispatched) return resolveSupervisorReview(scoped, task, key, role)

  // ④ 人级字段全缺 → 角色链兜底（后端未上线阶段的历史行为，不得改变结论口径）
  if (!role) {
    if (isAdmin) return { ...scoped, applicable: true, allowed: true, isAdmin: true, reason: '' }
    return { ...scoped, reason: '当前身份不在安全检查四级链条内，无法判定任务审核权' }
  }

  scoped.applicable = true

  const subordinates = getDirectSubordinateRoles(key)
  if (!subordinates.length) {
    return {
      ...scoped,
      reason: `「${role.name}」在流程链上没有直接下级，不存在需要你审核的任务卡片`
    }
  }

  // 本级直接下级（严格单链下恒为 1 个；仍按数组语义书写，链一旦放宽不必回头改）
  const subKeys = subordinates.map(item => item.key)
  const subNames = subordinates.map(item => item.name).join('、')
  const withSub = { ...scoped, subordinateRoleKey: subKeys[0], subordinateRoleName: subNames }

  const targetKey = readTargetRoleKey(task)
  const publisherKey = readPublisherRoleKey(task)
  const formKey = String(task.formKey || '')

  // ③ 接收角色显式下发 → 必须命中我的直接下级
  if (targetKey) {
    if (subKeys.indexOf(targetKey) !== -1) {
      return { ...withSub, allowed: true, explicit: true, reason: '' }
    }
    const target = getSafetyRole(targetKey)
    return {
      ...withSub,
      reason: `该任务下发给「${target ? target.name : targetKey}」，不由你审核`
    }
  }

  // ④ 接收角色未下发，但下发了发布者 → 发布者必须是我
  if (publisherKey && publisherKey !== key) {
    const publisher = getSafetyRole(publisherKey)
    return {
      ...withSub,
      reason: `该任务由「${publisher ? publisher.name : publisherKey}」发起，只有发起人可以审核`
    }
  }

  if (formKey !== '') {
    return {
      ...withSub,
      reason: '该任务绑定了检查表，不是任务卡片，不适用"审核卡片解锁岗位表"规则'
    }
  }
  if (!(subKeys.length === 1 && isTaskCardOnlyRole(subKeys[0]))) {
    return {
      ...withSub,
      reason: `「${subNames || '直接下级'}」本身有岗位表，本任务不构成任务卡片审核信号`
    }
  }

  return {
    ...withSub,
    allowed: true,
    derived: true,
    explicit: Boolean(publisherKey),
    reason: ''
  }
}


/**
 * ── 为什么必须逐行 ──
 * @param {Object} task 已归一化或原始任务条目
 * @param {{accountRoleKey?:string, roles?:Array<string>, userId?:string|number}} [ctx]
 * @returns {boolean}
 */
export function canReviewTaskCard(task, ctx = {}) {
  if (!task) return false

  const status = task.issueStatus == null ? '' : String(task.issueStatus)
  // 有码值就用码值；没有才退到文案（与 utils/task-verify.js#isReviewTask 同口径）
  const isReviewing = status ? status === REVIEW_STATUS : task.statusText === '待审核'
  if (!isReviewing) return false

  // ★ 免审核任务（自派自办 + 链上无上级）即便因为数据滞后停在「待审核」，
  //   也不该长出审核按钮 —— 没有人的身份是它的审核人。
  if (resolveVerifyMode(task) === VERIFY_MODE.NONE) return false

  if (typeof task.canVerify === 'boolean') return task.canVerify

  const review = resolveCardReviewer(task, ctx)
  if (review.applicable) return review.allowed === true

  return true
}

/**
 * 这条任务**是否有可能**构成一次"审核人解锁"信号 —— 廉价前置判定。
 * @param {Object} task 已归一化或原始的任务载荷
 * @param {string} accountRoleKey 当前身份
 * @returns {boolean}
 */
export function isSupervisorGateCandidate(task, accountRoleKey) {
  if (!task) return false
  // 只有"已审核通过"才产生解锁信号（'0'/'1'/'3' 都不产生）
  if (readIssueStatus(task) !== '2') return false
  return resolveCardReviewer(task, { accountRoleKey }).allowed === true
}

/**
 * 单条任务视角的解锁判定（供 resolveLinkageGate 的 ③ 分支调用）。
 * @returns {Object|null} 解锁结果；不适用时返回 null（交回调用方走原有兜底）
 */
function resolveSupervisorUnlock(task, ctx) {
  const accountKey = normalizeRole((ctx && ctx.accountRoleKey) || '')
  if (!accountKey) return null

  const review = resolveCardReviewer(task, { accountRoleKey: accountKey })
  if (!review.allowed) return null

  const myForm = getFormByRoleKey(accountKey)
  if (!myForm) return null

  const targetName = review.subordinateRoleName || '下级'
  const label = myForm.name || myForm.title || '检查表'
  const taskId = getLinkageTaskId(task)

  return {
    gate: LINKAGE_GATE.SUPERVISOR_UNLOCKED,
    canHandleTask: false,
    canSubmitForm: true,
    formKey: myForm.key,
    // 该任务没有关联表摘要（卡片任务本就不该有），状态一律按"未知"处理 —— 与项目
    // 「状态未知 ⇒ 视为可编辑」的口径一致；真正的只读判定交给 SafetyRoleForm 自己
    // 读到的 remoteFormStatus，以及后端 submit 的 C5 校验。
    formStatus: '',
    formId: '',
    reason: `你审核通过的「${targetName}」任务卡片已闭环，请填写${label}${formSubmitTip(myForm.key)}`,
    actionText: `去填写${label}`,
    actionUrl: buildFillPageUrl(taskId)
  }
}

/**
 * 列表视角的解锁判定 —— 首页 / 工作台「待填检查表」的唯一入口。
 * @param {Array} publishedTasks 我发起的任务（fetchTaskPage({ relation:'creator', status:'completed' }) 的 list）
 * @param {Object} [ctx]
 * @param {string} [ctx.accountRoleKey] 当前身份
 * @param {string} [ctx.formStatus]    我本周期这张表的服务端状态（'' = 未知 → 视为可编辑）
 */
export function resolveSupervisorFormGate(publishedTasks, ctx = {}) {
  const accountKey = normalizeRole(ctx.accountRoleKey || '')
  if (!accountKey) return null
  // ★ 2026-11-11：序列门禁已全局关闭（SUPERVISOR_GATED_ROLES 为空）。
  //   调用方 pages/work/index.uvue 已按 requiresSupervisorGate 判断过，这里再判一次是
  //   失败安全：即便将来新增调用点，也不会在门禁关闭期间返回 BLOCKED 把用户挡在表外。
  if (!requiresSupervisorGate(accountKey)) return null
  // 该身份本就没有岗位表（如管理员 / 未分配）→ 本规则不适用，交回页面显示"卡片已闭环"
  const myForm = getFormByRoleKey(accountKey)
  if (!myForm) return null

  const label = myForm.name || myForm.title || '检查表'

  // ① 我本周期这张表已进入不可逆流程 → 只读，不再给录入口。
  //    ★ 必须排在"找解锁信号"之前：表已交出去还在催填，是典型的状态倒挂。
  const formStatus = normalizeFormStatus(ctx.formStatus)
  if (FORM_LOCKED_STATUSES.indexOf(formStatus) !== -1) {
    return {
      gate: LINKAGE_GATE.FORM_DONE,
      unlocked: false,
      formKey: myForm.key,
      taskId: '',
      taskTitle: '',
      reason: `${label}已提交，当前无需重复填写`,
      actionText: '',
      actionUrl: ''
    }
  }

  const list = Array.isArray(publishedTasks) ? publishedTasks : []
  const hits = list.filter(item => isSupervisorGateCandidate(item, accountKey))

  // ② 没有解锁信号 → 明确说"差什么"，而不是给一个空入口
  //   ★ 2026-11-11 起本函数在门禁关闭时已提前 return null，本分支不可达；
  //     文案保留原样，仅为将来恢复 SUPERVISOR_GATED_ROLES 时仍然是正确的。
  if (!hits.length) {
    const subordinates = getDirectSubordinateRoles(accountKey)
    const subName = subordinates.length ? subordinates[0].name : '下级'
    return {
      gate: LINKAGE_GATE.BLOCKED,
      unlocked: false,
      formKey: myForm.key,
      taskId: '',
      taskTitle: '',
      reason: `请先完成并审核通过「${subName}」提交的任务卡片，之后才能填写${label}`,
      actionText: '',
      actionUrl: ''
    }
  }

  // ③ 命中 → 取最新一条作为解锁依据（列表顺序可能被后端改，这里自己兜一次时间比较）
  const latest = hits.reduce((acc, item) => (taskTimeValue(item) > taskTimeValue(acc) ? item : acc), hits[0])
  const targetRole = getSafetyRole(readTargetRoleKey(latest))
  // 接收方角色未下发时退回"我的直接下级"（与 isSupervisorGateCandidate 的推导同一前提），
  // 让提示文案仍然说得出"谁提的卡片"，而不是一句含糊的"下级"。
  const targetName = (targetRole || getDirectSubordinateRoles(accountKey)[0] || {}).name || '下级'
  const taskId = getLinkageTaskId(latest)
  const title = String(latest.issueTitle || latest.title || latest.description || latest.issueDesc || '')

  return {
    gate: LINKAGE_GATE.SUPERVISOR_UNLOCKED,
    unlocked: true,
    formKey: myForm.key,
    taskId,
    taskTitle: title,
    reason: `你审核通过的「${targetName}」任务卡片已闭环，请填写${label}${formSubmitTip(myForm.key)}`,
    actionText: `去填写${label}`,
    actionUrl: buildFillPageUrl(taskId)
  }
}

/** 是否是「无隐患」任务 —— **与 utils/task-detail.js#isNoHazardTask 逐字同口径**（只看隐患类别）。 */
function isNoHazard(task) {
  if (!task) return false
  const category = task.issueCategoryDesc || task.issueCategory || ''
  return String(category).trim() === '无隐患'
}

/** 不可操作结果的统一构造器：保证 reason 恒为非空串（页面直接展示，不再兜底） */
function blocked(reason, formKey, formStatus) {
  return {
    gate: LINKAGE_GATE.BLOCKED,
    canHandleTask: false,
    canSubmitForm: false,
    formKey: formKey || '',
    formStatus: formStatus || '',
    reason: reason || FALLBACK_REASON,
    actionText: '',
    actionUrl: ''
  }
}

/**
 * 解析某任务对当前用户的联动门禁 —— 本联动的**唯一判定入口**。
 * @param {Object} task 已归一化的任务（utils/task-detail.js#normalizeTaskDetail 的输出）或原始载荷
 * @param {Object} [ctx]
 * @param {string} [ctx.accountRoleKey] 当前身份（useUserStore().accountRoleKey）
 * @param {Object} [ctx.form] 后端回下的关联表摘要 { formId, formStatus, formKey, canSubmitForm, formLockedReason }
 * @param {Object} [ctx.currentUser] 当前登录用户 { userId, userName }，用于转交 canCompleteTask 的身份比对。
 */
export function resolveLinkageGate(task, ctx = {}) {
  // ① 任务与主键
  if (!task) return blocked('任务不存在')
  const taskId = getLinkageTaskId(task)
  if (!taskId) return blocked('任务缺少主键（issueId），无法判断流转状态，请联系管理员')

  // 任务绑定的表：归一化后的 task.formKey，认不出时为空串（= 未绑定表格的老任务）
  const taskFormKey = String(task.formKey || '')
  const form = ctx.form && typeof ctx.form === 'object' ? ctx.form : null
  const formStatus = form ? normalizeFormStatus(form.formStatus) : ''
  const formId = form && form.formId ? String(form.formId) : ''

  // ② 表已进入不可逆流程 → 只读（必须排在任务状态之前）
  if (FORM_LOCKED_STATUSES.indexOf(formStatus) !== -1) {
    const meta = formStatus === FORM_STATUS.CONFIRMED
      ? '检查表已确认'
      : (formStatus === FORM_STATUS.ARCHIVED
          ? '检查表已归档'
          : (needsUpperConfirm(taskFormKey)
              ? '检查表已提交，等待上级签字确认'
              : '检查表已提交，本环节即完成'))
    return {
      gate: LINKAGE_GATE.FORM_DONE,
      canHandleTask: false,
      canSubmitForm: false,
      formKey: taskFormKey,
      formStatus,
      formId,
      reason: `${meta}，可在「我的记录」中查看流转状态`,
      actionText: formId ? '查看检查表' : '',
      actionUrl: formId ? buildFormDetailUrl(formId) : ''
    }
  }

  const issueStatus = readIssueStatus(task)

  // ③ 任务已审核通过 → 门禁打开
  if (issueStatus === '2') {
    if (isTaskCardOnlyRole(ctx.accountRoleKey)) {
      return {
        gate: LINKAGE_GATE.CARD_CLOSED,
        canHandleTask: false,
        canSubmitForm: false,
        formKey: taskFormKey,
        formStatus,
        formId,
        reason: '整改任务已完成，本环节已闭环。日检表由网格员本人填报、交安全员汇总',
        actionText: '',
        actionUrl: ''
      }
    }

    // 后端下发的 canSubmitForm 是权威；未下发时按「状态 + 身份一致」降级判定（见函数头）
    const hasServerFlag = form && form.hasGateFlag === true
    if (hasServerFlag && form.canSubmitForm !== true) {
      return blocked(form.formLockedReason || '当前不可提交检查表', taskFormKey, formStatus)
    }

    if (!taskFormKey) {
      const unlock = resolveSupervisorUnlock(task, ctx)
      if (unlock) return unlock
      return blocked('该任务未绑定检查表，无需填写', '', formStatus)
    }

    // 身份-表一致性（见函数头「身份-表一致性」）
    const roleForm = getFormByRoleKey(ctx.accountRoleKey)
    if (!roleForm) {
      return blocked('当前身份未配置对应的检查表，请联系管理员', taskFormKey, formStatus)
    }
    if (roleForm.key !== taskFormKey) {
      const target = getSafetyForm(taskFormKey)
      const targetName = target ? (target.title || target.name) : taskFormKey
      // ★ 身份名取 safety-role.js（roleForm 是**表**的定义，它的 name 是表名不是角色名 —— 混用会写出"身份（日检表）"这种自相矛盾的文案）
      const role = getSafetyRole(ctx.accountRoleKey)
      const roleName = role ? role.name : '当前身份'
      return blocked(
        `本任务要求填写「${targetName}」，与当前身份（${roleName}）的岗位表不一致，请联系管理员`,
        taskFormKey,
        formStatus
      )
    }

    const url = buildFillPageUrl(taskId)
    if (!url) return blocked('任务缺少主键，无法打开填写页', taskFormKey, formStatus)

    return {
      gate: LINKAGE_GATE.CAN_SUBMIT_FORM,
      canHandleTask: false,
      canSubmitForm: true,
      formKey: taskFormKey,
      formStatus,
      formId,
      // 草稿(0) / 已驳回(3) 是"继续填"，其余（无记录）是"新建"
      reason: formStatus === FORM_STATUS.REJECTED
        ? '检查表曾被驳回，请修改后重新提交'
        : '任务已通过审核，请填写并提交检查表',
      actionText: formStatus === FORM_STATUS.DRAFT || formStatus === FORM_STATUS.REJECTED
        ? '继续填写检查表'
        : '去填写检查表',
      actionUrl: url
    }
  }

  if (canCompleteTask(task, mergeGateUser(ctx))) {
    return {
      gate: LINKAGE_GATE.CAN_HANDLE,
      canHandleTask: true,
      canSubmitForm: false,
      formKey: taskFormKey,
      formStatus,
      formId,
      reason: taskFormKey
        ? '请先完成任务办理，发起人审核通过后可填写检查表'
        : '请先完成任务办理',
      actionText: '去完成',
      actionUrl: `/pages/taskReply/index?issueId=${encodeURIComponent(taskId)}`
    }
  }

  if (COMPLETABLE_STATUS.indexOf(issueStatus) !== -1) {
    if (isNoHazard(task)) {
      // ⚠️ 业务待确认项：无隐患任务是否应免门禁直接填表？
      //    在后端确认前不擅自放开 —— 放开会产生"前端能填、后端按 issueStatus !== '2' 拒绝"的错位。
      return blocked('该任务为「无隐患」，无需办理整改', taskFormKey, formStatus)
    }
    return blocked('该任务未指派给你，无法办理', taskFormKey, formStatus)
  }

  // ⑥ 待审核
  if (issueStatus === '1') {
    // ★ 自派自办的任务本不该停在这里：提交整改时应由后端直接置「已完成」。
    //   仍看到 '1' 说明后端未启用自动完成（或历史脏数据），必须说清而不是只说"等待审核" ——
    //   否则用户等一个永远不会来的审核。
    const noVerify = resolveVerifyMode(task) === VERIFY_MODE.NONE
    return {
      gate: LINKAGE_GATE.AWAIT_VERIFY,
      canHandleTask: false,
      canSubmitForm: false,
      formKey: taskFormKey,
      formStatus,
      formId,
      reason: noVerify
        ? '本任务由你自行办理（发起人即处理人），提交后应自动完成。当前仍停在「待审核」，请联系管理员核验自动完成是否已启用'
        : '任务已提交，等待发起人审核，审核通过后任务完成',
      actionText: '',
      actionUrl: ''
    }
  }

  // ⑦ 其余情况：把原始状态值透出，便于实施排查（不折叠成"未知"）
  if (!issueStatus) {
    // ★ 2026-10-26：原文案「任务状态未下发，或该任务未指派给你」把两种病因塞进一句，
    //   用户看到后无法判断是"没取到数"还是"任务不属于我"（排查时误以为是审核问题）。
    //   此处条件就是 issueStatus 为空 —— 病因只有一个：状态没下发。归属另由 ⑤ 分支负责。
    return blocked('任务状态未下发，暂不可操作（可能是数据未刷新，或该任务不在你名下）', taskFormKey, formStatus)
  }
  if (isNoHazard(task)) {
    return blocked('该任务为「无隐患」，无需办理整改', taskFormKey, formStatus)
  }
  return blocked(`任务当前状态（${issueStatus}）无可执行的操作`, taskFormKey, formStatus)
}
