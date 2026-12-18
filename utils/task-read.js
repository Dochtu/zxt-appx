/**
 * 任务（安全检查 / 隐患整改）已读状态单一真源。
 *
 * 业务规则（核心）：
 *   任务上的「未读 / 已读」标识反映的是 **待办人（责任人）是否已点击查看该任务**：
 *   1. 发布安全检查后，初始为「未读」；
 *   2. **非待办人**（如任务发起人本人、二级责任人、学院领导、管理员）点击进入详情查看时，
 *      **绝不消除「未读」标识** —— 详情页与列表卡片均保持「未读」；
 *   3. 只有**该任务的待办人**（含多人共办中的任意一位待办人，或自派自办时兼具待办人身份的账号）
 *      点击查看任务（详情页 / 办理页 / 填表页）或已提交整改后，「未读」标识才消除并变为「已读」；
 *   4. 若发起人审核驳回（退回「未处理」重办），重置已读状态为「未读」，须待办人再次点击查看后才消除。
 */

import storage from '@/utils/storage'
import constant from '@/utils/constant'
import { extractTaskAssignees, normalizeSafeUserId } from '@/utils/task-assignees'

export const TASK_READ_STORAGE_KEY = 'task_assignee_read_state'
export const TASK_READ_STATUS_EVENT = 'task-read-status-changed'

const LEGACY_TASK_READ_PREFIX = 'task_read_state'
const MAX_STORED_TASKS = 500

/** 待办人单值 ID 候选字段（严禁混入发起人、二级责任人、学院领导字段） */
const DIRECT_ASSIGNEE_ID_KEYS = [
  'assigneeUserId',
  'assignee_user_id',
  'assigneeId',
  'assignee_id',
  'todoUserId',
  'todo_user_id',
  'responsibleUserId',
  'responsible_user_id',
  'chargePerson',
  'charge_person'
]

let tickReadMap = null
let tickClearScheduled = false

function pickValue(...values) {
  const found = values.find(value => value !== undefined && value !== null && value !== '')
  return found === undefined ? '' : found
}

function looksLikeNumericId(value) {
  return /^\d+$/.test(String(value == null ? '' : value).trim())
}

function readCurrentUserFromStorage() {
  let userId = ''
  let userName = ''
  try {
    userId = normalizeSafeUserId(storage.get(constant.id))
  } catch (e) {
    userId = ''
  }
  try {
    userName = String(storage.get(constant.name) || '').trim()
  } catch (e) {
    userName = ''
  }
  return { userId, userName }
}

function resolveActor(currentUser) {
  const fromStorage = readCurrentUserFromStorage()
  if (!currentUser || typeof currentUser !== 'object') return fromStorage
  const uid = normalizeSafeUserId(currentUser.userId !== undefined ? currentUser.userId : currentUser.id)
  const uname = String(currentUser.userName !== undefined ? currentUser.userName : (currentUser.name || '')).trim()
  return {
    userId: uid || fromStorage.userId,
    userName: uname || fromStorage.userName
  }
}

function scheduleTickCacheClear() {
  if (tickClearScheduled) return
  tickClearScheduled = true
  Promise.resolve().then(() => {
    tickReadMap = null
    tickClearScheduled = false
  })
}

function getStoredTaskReadMap() {
  if (tickReadMap !== null) return tickReadMap

  let raw = null
  try {
    raw = uni.getStorageSync(TASK_READ_STORAGE_KEY)
  } catch (e) {
    raw = null
  }

  const map = raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...raw } : {}
  tickReadMap = map
  scheduleTickCacheClear()
  return map
}

function pruneTaskReadMap(map) {
  const keys = Object.keys(map)
  if (keys.length <= MAX_STORED_TASKS) return map

  const sorted = keys.sort((a, b) => {
    const atA = Number((map[a] && map[a].at) || 0)
    const atB = Number((map[b] && map[b].at) || 0)
    return atA - atB
  })
  const dropCount = keys.length - MAX_STORED_TASKS
  for (let i = 0; i < dropCount; i++) {
    delete map[sorted[i]]
  }
  return map
}

function saveStoredTaskReadMap(map) {
  const cleaned = pruneTaskReadMap(map)
  try {
    uni.setStorageSync(TASK_READ_STORAGE_KEY, cleaned)
  } catch (e) {
    // 存储空间不足时仍保留当前帧内存态
  }
  tickReadMap = cleaned
  scheduleTickCacheClear()
}

/** 提取任务主键 ID（支持直接传字符串/数字 ID 或任务对象） */
export function extractTaskId(taskOrId) {
  if (taskOrId === undefined || taskOrId === null) return ''
  if (typeof taskOrId === 'string' || typeof taskOrId === 'number') {
    return String(taskOrId).trim()
  }
  if (typeof taskOrId !== 'object') return ''
  const id = pickValue(
    taskOrId.issueId,
    taskOrId.issue_id,
    taskOrId.taskId,
    taskOrId.task_id
  )
  return String(id || '').trim()
}

function isNoHazardTask(task) {
  if (!task || typeof task !== 'object') return false
  const category = String(pickValue(task.issueCategoryDesc, task.issueCategory) || '').trim()
  return category === '无隐患' || Boolean(task.reply && task.reply.isNoHazard === true)
}

/**
 * 归一任务的业务阶段签名：
 *   - '0'：未处理 / 待处理 / 超时（'0' 与 '3' 属于同一待办阶段，自然超时不重置已读态）
 *   - '1'：待审核
 *   - '2'：已完成（含「无隐患」直结记录）
 *   - '' ：阶段字段缺失
 */
export function resolveTaskStage(task) {
  if (!task || typeof task !== 'object') return ''

  if (isNoHazardTask(task)) {
    return '2'
  }

  const rawStatus = task.issueStatus
  if (rawStatus !== undefined && rawStatus !== null && String(rawStatus).trim() !== '') {
    const code = String(rawStatus).trim()
    if (code === '1') return '1'
    if (code === '2') return '2'
    if (code === '0' || code === '3') return '0'
  }

  const hint = String(pickValue(task.statusKey, task.statusClass, task.statusText) || '').trim()
  if (!hint) return ''
  if (['pending', 'review', 'pendingReview', 'verifying', '待审核'].includes(hint)) return '1'
  if (['completed', 'finished', '已完成'].includes(hint)) return '2'
  if (['unprocessed', 'overdue', 'unfinished', '未处理', '待处理', '超时'].includes(hint)) return '0'
  return ''
}

function extractVerifyTime(task) {
  if (!task || typeof task !== 'object') return ''
  const nestedTime = task.verification && typeof task.verification === 'object' ? task.verification.time : ''
  return String(
    pickValue(
      task.verifyTime,
      task.auditTime,
      task.reviewTime,
      task.checkTime,
      task.approvalTime,
      nestedTime
    ) || ''
  ).trim()
}

/**
 * 提取任务的全部待办人数字 ID 集合（不含发起人、二级责任人、学院领导；不回退 handleUserId 以免语义混淆）。
 */
function collectNumericAssigneeIds(task) {
  const ids = []
  const pushId = raw => {
    const safe = normalizeSafeUserId(raw)
    if (looksLikeNumericId(safe) && ids.indexOf(safe) < 0) {
      ids.push(safe)
    }
  }

  const sourceForAssignees = { ...task, handleUserId: undefined, handle_user_id: undefined }
  const assignees = extractTaskAssignees(sourceForAssignees)
  for (let i = 0; i < assignees.length; i++) {
    pushId(assignees[i] && assignees[i].userId)
  }
  for (let j = 0; j < DIRECT_ASSIGNEE_ID_KEYS.length; j++) {
    pushId(task[DIRECT_ASSIGNEE_ID_KEYS[j]])
  }
  return ids
}

/**
 * 判定当前登录用户是否为该任务的「待办人」。
 *
 * ★ 严格拒绝「未知即放行」：缺少待办人信息（如仅有一个裸 `{ issueId }`）时必须返回 false，
 *   防止发起人打开详情页首帧（详情尚未拉回时）误把任务标为已读。
 */
export function isCurrentUserTaskAssignee(task, currentUser) {
  if (!task || typeof task !== 'object') return false

  const actor = resolveActor(currentUser)
  const selfId = actor.userId
  const selfName = actor.userName
  if (!selfId && !selfName) return false

  // 1. 有明确的待办人数字 ID 集合时，以 ID 精确命中为最高准则（天然覆盖单人、多人共办、自派自办，且排除管理员/领导误命中）
  const numericAssigneeIds = collectNumericAssigneeIds(task)
  if (looksLikeNumericId(selfId) && numericAssigneeIds.length > 0) {
    return numericAssigneeIds.indexOf(selfId) >= 0
  }

  // 2. 后端未下发待办人数字 ID 时，读后端针对当前登录态计算的权威归属字段
  const explicitRelation = String(pickValue(task.myRelation, task.relation) || '').trim().toLowerCase()
  if (explicitRelation === 'creator') return false

  if (typeof task.canOperate === 'boolean') {
    if (task.canOperate === true) return true
    if (task.canOperate === false && resolveTaskStage(task) === '0') return false
  }

  if (explicitRelation === 'assignee' || explicitRelation === 'both') {
    return true
  }

  // 3. 旧版接口或固定路由仅返回待办人姓名（无 ID）时，按姓名精确匹配兜底
  if (selfName && numericAssigneeIds.length === 0) {
    const sourceForAssignees = { ...task, handleUserId: undefined, handle_user_id: undefined }
    const assignees = extractTaskAssignees(sourceForAssignees)
    for (let i = 0; i < assignees.length; i++) {
      if (assignees[i] && assignees[i].userName === selfName) return true
    }
  }

  return false
}

/**
 * 提取服务端任务对象显式下发的已读状态：
 *   true = 服务端明确待办人已读；false = 服务端明确未读；null = 未下发。
 */
export function extractBackendTaskReadStatus(task) {
  if (!task || typeof task !== 'object') return null
  const raw = pickValue(
    task.assigneeRead,
    task.assignee_read,
    task.assigneeIsRead,
    task.assignee_is_read,
    task.isRead,
    task.is_read,
    task.readFlag,
    task.read_flag,
    task.readStatus,
    task.read_status
  )
  if (raw === '' || raw === undefined || raw === null) return null
  if (typeof raw === 'boolean') return raw
  if (raw === 1) return true
  if (raw === 0) return false

  const text = String(raw).trim().toLowerCase()
  if (['1', 'true', 'read', 'yes', 'y', '已读'].includes(text)) return true
  if (['0', 'false', 'unread', 'no', 'n', '未读'].includes(text)) return false
  return null
}

/**
 * 有隐患任务若已进入「待审核（1）」或「已完成（2）」，说明待办人必定已查看并提交过整改处理，
 * 即使跨设备查看也应直接判定为已读（「无隐患」发布即 '2'，不适用此条，仍须待办人点击查看）。
 */
function hasAssigneeHandledTask(task) {
  if (!task || typeof task !== 'object') return false
  if (isNoHazardTask(task)) return false
  const stage = resolveTaskStage(task)
  return stage === '1' || stage === '2'
}

/** 仅判定本机是否已记录「待办人已查看该任务当前阶段」 */
export function isTaskReadLocally(taskOrId) {
  const taskId = extractTaskId(taskOrId)
  if (!taskId) return false

  const map = getStoredTaskReadMap()
  const entry = map[taskId]
  if (!entry) return false
  if (entry === true) return true

  const currentStage = typeof taskOrId === 'object' && taskOrId ? resolveTaskStage(taskOrId) : ''
  if (entry.status && currentStage && entry.status !== currentStage) {
    return false
  }

  const incomingVerifyTime = typeof taskOrId === 'object' && taskOrId ? extractVerifyTime(taskOrId) : ''
  if (incomingVerifyTime && entry.fromDetail === true && String(entry.verifyTime || '') !== incomingVerifyTime) {
    return false
  }

  return true
}

/**
 * 判定任务是否已读（列表与详情共用唯一口径）：
 *   服务端显式已读 ∪ 待办人已提交整改 ∪ 本机记录待办人已查看当前阶段。
 */
export function isTaskRead(taskOrId) {
  if (taskOrId && typeof taskOrId === 'object') {
    if (extractBackendTaskReadStatus(taskOrId) === true) return true
    if (hasAssigneeHandledTask(taskOrId)) return true
  }
  return isTaskReadLocally(taskOrId)
}

/**
 * 记录「待办人已查看该任务」（仅当当前用户是该任务待办人，或显式 `force: true` 如提交整改成功时才生效）。
 * @param {Object} task 任务对象（必须包含待办人归属信息）
 * @param {{fromDetail?: boolean, currentUser?: Object, force?: boolean}} [options]
 * @returns {boolean} 是否确实记录为已读（非待办人点击时返回 false）
 */
export function markTaskReadLocal(task, options = {}) {
  const taskId = extractTaskId(task)
  if (!taskId) return false

  const force = options.force === true
  if (!force && !isCurrentUserTaskAssignee(task, options.currentUser)) {
    return false
  }

  const isObj = Boolean(task && typeof task === 'object')
  const stage = isObj ? resolveTaskStage(task) : ''
  const verifyTime = isObj ? extractVerifyTime(task) : ''
  const fromDetail = options.fromDetail === true
  const actor = resolveActor(options.currentUser)

  const map = getStoredTaskReadMap()
  const prev = map[taskId]

  if (stage && prev && typeof prev === 'object' && prev.status === stage && prev.fromDetail === true && !fromDetail) {
    map[taskId] = {
      status: stage,
      verifyTime: String(prev.verifyTime || ''),
      fromDetail: true,
      readBy: actor.userId || actor.userName || prev.readBy || '',
      at: Date.now()
    }
  } else {
    map[taskId] = {
      status: stage,
      verifyTime,
      fromDetail,
      readBy: actor.userId || actor.userName || '',
      at: Date.now()
    }
  }

  saveStoredTaskReadMap(map)
  return true
}

/** 广播任务已读状态变更事件（供首页 / 任务中心对已挂载列表做即时同步） */
export function emitTaskReadChanged(payload = {}) {
  try {
    if (typeof uni !== 'undefined' && typeof uni.$emit === 'function') {
      uni.$emit(TASK_READ_STATUS_EVENT, payload)
    }
  } catch (e) {
    // 事件广播失败不影响主流程
  }
}

/**
 * 待办人查看任务时标记为已读并广播变更事件；非待办人调用时不做任何修改并返回 false。
 */
export function markTaskRead(task, options = {}) {
  const taskId = extractTaskId(task)
  if (!taskId) return false
  const ok = markTaskReadLocal(task, options)
  if (ok) {
    const stage = task && typeof task === 'object' ? resolveTaskStage(task) : ''
    emitTaskReadChanged({ taskId, stage, isRead: true })
  }
  return ok
}

/**
 * 发起人审核驳回退回重办时，重置该任务的待办人已读记录为未读，须待办人再次查看后才消除。
 */
export function resetTaskRead(taskOrId) {
  const taskId = extractTaskId(taskOrId)
  if (!taskId) return false
  const map = getStoredTaskReadMap()
  if (Object.prototype.hasOwnProperty.call(map, taskId)) {
    delete map[taskId]
    saveStoredTaskReadMap(map)
  }
  emitTaskReadChanged({ taskId, isRead: false })
  return true
}

/** 清空本机全部任务已读缓存 */
export function clearTaskReadState() {
  tickReadMap = null
  try {
    uni.removeStorageSync(TASK_READ_STORAGE_KEY)
    const info = typeof uni.getStorageInfoSync === 'function' ? uni.getStorageInfoSync() : null
    const keys = (info && info.keys) || []
    keys
      .filter(key => key === LEGACY_TASK_READ_PREFIX || key.indexOf(LEGACY_TASK_READ_PREFIX + ':') === 0)
      .forEach(key => uni.removeStorageSync(key))
  } catch (e) {
    console.warn('[task-read] 清除任务已读缓存失败:', e)
  }
}
