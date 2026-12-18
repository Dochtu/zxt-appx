import storage from '@/utils/storage'
import constant from '@/utils/constant'

const NOTICE_READ_KEYS_STORAGE = 'notice_read_keys'
export const NOTICE_READ_STATUS_EVENT = 'notice-read-status-changed'
/** 未读脏序号：推送到达等「未读可能变了」的场景写它，消费者各记各的已处理序号。 */
export const NOTICE_DIRTY_SEQ_KEY = 'notice_dirty_seq'
export const NOTICE_DIRTY_EVENT = 'notice-dirty-seq-changed'

let dirtySeqLoaded = false
let cachedDirtySeq = 0

import { getNoticeList, markNotifyRead } from '@/api/notice'
import { getToken, getSessionVersion } from '@/utils/auth'
import { extractRows } from '@/utils/notice-payload'

/**
 * 标记「未读可能变了」。
 * 为什么用只增序号而不是布尔标记 + 谁读谁删：旧实现由 AppHeader 负责清除，
 * 一旦某个页面（如独立打开的工作台）没有 AppHeader，标记就永远清不掉，
 * 其 2s 检查会退化成永久轮询重拉全量统计。序号方案下所有消费者互不干扰。
 */
export function bumpNoticeDirty() {
  const seq = Date.now()
  cachedDirtySeq = seq
  dirtySeqLoaded = true
  try {
    uni.setStorageSync(NOTICE_DIRTY_SEQ_KEY, seq)
  } catch (e) {
    // 存储写入失败不影响主流程
  }
  try {
    if (typeof uni !== 'undefined' && typeof uni.$emit === 'function') {
      uni.$emit(NOTICE_DIRTY_EVENT, seq)
    }
  } catch (e) {
    // 事件广播失败不影响主流程
  }
}

/** 读取脏序号；兼容升级前的布尔标记 `notice_dirty`。 */
export function readNoticeDirtySeq() {
  if (dirtySeqLoaded) return cachedDirtySeq
  try {
    const seq = Number(uni.getStorageSync(NOTICE_DIRTY_SEQ_KEY))
    if (Number.isFinite(seq) && seq > 0) {
      cachedDirtySeq = seq
      dirtySeqLoaded = true
      return seq
    }
    if (uni.getStorageSync('notice_dirty')) {
      // 一次性迁移：读到旧标记就删除，并返回一个"立刻处理一次"的序号
      uni.removeStorageSync('notice_dirty')
      cachedDirtySeq = Date.now()
      dirtySeqLoaded = true
      return cachedDirtySeq
    }
  } catch (e) {
    // 读取失败按"无脏标记"处理
  }
  cachedDirtySeq = 0
  dirtySeqLoaded = true
  return 0
}

function parsePayload(payload) {
  if (!payload) return {}
  if (typeof payload === 'object') return payload

  try {
    return JSON.parse(payload)
  } catch (e) {
    return {}
  }
}

/** 取第一个「有效」值（非 undefined / null / 空串）。 */
function pickValue(...values) {
  const found = values.find(value => value !== undefined && value !== null && value !== '')
  return found === undefined ? '' : found
}

/**
 * ★ 数值型已读标记的含义（待后端书面确认，见后端清单 B5）：
 *   当前按「0 = 已读、1 = 未读」处理 —— 与历史 isRead 字段的判定保持一致，
 *   保证这次收敛不改变线上已能正常工作的那条链路。
 *
 * 历史问题：isRead 分支按「0=已读」，而 read/readFlag/isread 等兜底字段按「1=已读」，
 * 同一份数据走不同字段名会得出相反结论（红点时而全灭、时而永不消）。
 * 现在统一收敛到这一个常量，后端确认语义后**只改这一行**，不要再去别处改映射。
 */
const NUMERIC_READ_VALUE = 0

/** 统一「已读标记」映射：返回 true=已读 / false=未读 / null=无法判断。 */
function toReadFlag(value) {
  if (value === undefined || value === null || value === '') return null
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value === NUMERIC_READ_VALUE : null

  const text = String(value).trim().toLowerCase()
  if (text === '') return null
  if (['read', 'yes', 'y', '已读'].includes(text)) return true
  if (['unread', 'no', 'n', '未读'].includes(text)) return false
  // '0' / '1' 等数字字符串与数值同口径
  const number = Number(text)
  if (Number.isFinite(number)) return number === NUMERIC_READ_VALUE
  return null
}

/** 解析通知已读状态；后端未返回可识别字段时返回 null（交由本地缓存兜底）。 */
function extractBackendReadStatus(notice = {}) {
  // 优先匹配 isRead（API 实际字段名），兼容其他可能命名
  const primary = pickValue(
    notice.isRead,
    notice.is_read,
    notice.notifyIsread,
    notice.notify_isread,
    notice.notifyRead,
    notice.notify_read
  )
  const fromPrimary = toReadFlag(primary)
  if (fromPrimary !== null) return fromPrimary

  // 兜底字段。★ 不包含 notice.status：
  //   status 在多数后端语义里是「记录状态」而非「已读标记」（如 '0'=正常），
  //   把它当已读标记会让整批通知被误判为已读、红点凭空消失。
  const fallback = pickValue(
    notice.read,
    notice.readFlag,
    notice.read_flag,
    notice.readStatus,
    notice.read_status,
    notice.isread,
    notice.is_read_status
  )
  return toReadFlag(fallback)
}

/** 已读 key 按账号隔离：同一台设备换账号登录，不会继承上一个账号的已读记录。 */
function currentReadStorageKey() {
  let userId = ''
  try {
    userId = String(storage.get(constant.id) || '')
  } catch (e) {
    userId = ''
  }
  return userId ? `${NOTICE_READ_KEYS_STORAGE}:${userId}` : NOTICE_READ_KEYS_STORAGE
}

let tickReadKey = ''
let tickReadSet = null
let tickClearScheduled = false
const migratedReadKeys = new Set()

function scheduleTickCacheClear() {
  if (tickClearScheduled) return
  tickClearScheduled = true
  Promise.resolve().then(() => {
    tickReadKey = ''
    tickReadSet = null
    tickClearScheduled = false
  })
}

function getStoredReadKeySet() {
  const key = currentReadStorageKey()
  if (tickReadSet !== null && tickReadKey === key) return tickReadSet
  let keys = uni.getStorageSync(key)
  // 旧版本只有不带账号前缀的 key：首次读到新 key 为空时迁移一次，避免升级后已读记录全部丢失
  if (!Array.isArray(keys) && key !== NOTICE_READ_KEYS_STORAGE && !migratedReadKeys.has(key)) {
    migratedReadKeys.add(key)
    const legacy = uni.getStorageSync(NOTICE_READ_KEYS_STORAGE)
    if (Array.isArray(legacy) && legacy.length) {
      uni.setStorageSync(key, legacy)
      uni.removeStorageSync(NOTICE_READ_KEYS_STORAGE)
      keys = legacy
    }
  }
  const set = new Set(Array.isArray(keys) ? keys.filter(Boolean) : [])
  tickReadKey = key
  tickReadSet = set
  scheduleTickCacheClear()
  return set
}

function saveReadKeySet(keySet) {
  const key = currentReadStorageKey()
  uni.setStorageSync(key, Array.from(keySet))
  tickReadKey = key
  tickReadSet = keySet
  scheduleTickCacheClear()
}

/** 清空当前账号的已读缓存（一键全部已读时用）。 */
export function clearNoticeReadKeys() {
  tickReadKey = ''
  tickReadSet = null
  try {
    const key = currentReadStorageKey()
    uni.removeStorageSync(key)
    if (key !== NOTICE_READ_KEYS_STORAGE) {
      uni.removeStorageSync(NOTICE_READ_KEYS_STORAGE)
    }
  } catch (e) {
    console.warn('[notice-read] 清除已读缓存失败:', e)
  }
}

/**
 * 注：登出/鉴权失效时的「清空全部账号前缀」逻辑写在 utils/session.js#clearLoginState 里，
 * 不在这里实现 —— session 是 base 模块，被 api/notice → request 反向依赖，
 * 若让它 import 本文件会形成循环依赖。
 */

/**
 * 确保 notice 对象能提取出 issueId 和 notifyId，用于 getNoticeReadKeys 生成一致的 key
 */
function normalizeNoticeForRead(notice = {}) {
  const payload = parsePayload(notice.payload || notice.params)
  const issueId = pickValue(
    notice.issueId,
    notice.issue_id,
    notice.taskId,
    notice.task_id,
    payload.issueId,
    payload.issue_id,
    payload.taskId,
    payload.task_id
  )
  const notifyId = pickValue(
    notice.notifyId,
    notice.noticeId,
    notice.notifyLogId,
    notice.logId,
    notice.id,
    payload.notifyId,
    payload.noticeId,
    payload.notifyLogId,
    payload.logId,
    payload.id
  )
  const result = { ...notice }
  if (issueId) result.issueId = issueId
  if (notifyId) result.notifyId = notifyId
  return result
}

export function getNoticeReadKeys(notice = {}) {
  const payload = parsePayload(notice.payload || notice.params)
  const noticeId = pickValue(
    notice.notifyId,
    notice.noticeId,
    notice.notifyLogId,
    notice.logId,
    notice.messageId,
    notice.msgId,
    notice.id,
    payload.notifyId,
    payload.noticeId,
    payload.notifyLogId,
    payload.logId,
    payload.messageId,
    payload.msgId,
    payload.id
  )
  const issueId = pickValue(
    notice.issueId,
    notice.issue_id,
    notice.taskId,
    notice.task_id,
    payload.issueId,
    payload.issue_id,
    payload.taskId,
    payload.task_id
  )

  return [
    noticeId ? `notice:${noticeId}` : '',
    issueId ? `issue:${issueId}` : ''
  ].filter(Boolean)
}

export function isNoticeRead(notice = {}, preloadedKeySet = null) {
  const backendRead = extractBackendReadStatus(notice)
  // 后端明确返回 → 以后端为准
  if (backendRead === true) return true   // 后端明确已读
  if (backendRead === false) return false // 后端明确未读，不信任本地缓存
  // 后端无 isRead 字段 → 降级使用本地缓存
  const readKeySet = preloadedKeySet instanceof Set ? preloadedKeySet : getStoredReadKeySet()
  const keys = getNoticeReadKeys(notice)
  return keys.some(key => readKeySet.has(key))
}

/**
 * 只写本地已读缓存，不打接口、不发事件。
 * 供批量已读（utils/notice-batch.js）复用：一批只发一次事件，避免角标被刷新 N 次。
 */
export function markNoticeReadLocal(notice = {}) {
  const normalized = normalizeNoticeForRead(notice)
  const keys = getNoticeReadKeys(normalized)
  if (!keys.length) return false
  const readKeySet = getStoredReadKeySet()
  keys.forEach(key => readKeySet.add(key))
  saveReadKeySet(readKeySet)
  return true
}

/** 广播「已读状态变了」：角标、工作台 Tab、统计缓存都靠它刷新。 */
export function emitNoticeReadChanged() {
  if (typeof uni !== 'undefined' && typeof uni.$emit === 'function') {
    uni.$emit(NOTICE_READ_STATUS_EVENT)
  }
}

export function markNoticeRead(notice = {}) {
  const normalized = normalizeNoticeForRead(notice)
  const hasKey = markNoticeReadLocal(normalized)

  const notifyId = normalized.notifyId
  if (notifyId) {
    markNotifyRead(notifyId, { silent: true }).catch(() => {})
  }

  emitNoticeReadChanged()
  return hasKey
}

const syncedIssueNoticeSet = new Set()

/**
 * 从任务详情 / 办理页打开某条任务时，同步将该任务关联的未读通知标为已读（静默、单会话按任务去重）。
 * @param {string|number} issueId
 * @returns {Promise<boolean>}
 */
export function syncNoticeReadByIssueId(issueId) {
  const targetId = String(issueId == null ? '' : issueId).trim()
  if (!targetId) return Promise.resolve(false)

  markNoticeReadLocal({ issueId: targetId })

  if (!getToken()) return Promise.resolve(false)
  const sessionVersion = getSessionVersion()
  const dedupeKey = `${sessionVersion}:${targetId}`
  if (syncedIssueNoticeSet.has(dedupeKey)) return Promise.resolve(false)
  syncedIssueNoticeSet.add(dedupeKey)
  if (syncedIssueNoticeSet.size > 200) {
    syncedIssueNoticeSet.delete(syncedIssueNoticeSet.values().next().value)
  }

  return getNoticeList({ pageNum: 1, pageSize: 20 }, { silent: true })
    .then(res => {
      if (sessionVersion !== getSessionVersion()) return false
      const rows = extractRows(res)
      let changed = false
      rows.forEach(item => {
        const normalized = normalizeNoticeForRead(item)
        if (String(normalized.issueId || '').trim() !== targetId) return
        if (isNoticeRead(normalized)) return
        markNoticeReadLocal(normalized)
        if (normalized.notifyId) {
          markNotifyRead(normalized.notifyId, { silent: true }).catch(() => {})
        }
        changed = true
      })
      if (changed) emitNoticeReadChanged()
      return changed
    })
    .catch(() => {
      syncedIssueNoticeSet.delete(dedupeKey)
      return false
    })
}

export function getUnreadNoticeCount(notices = []) {
  const items = Array.isArray(notices) ? notices : []
  let sharedSet = null
  return items.filter((item) => {
    const normalized = normalizeNoticeForRead(item)
    const backendRead = extractBackendReadStatus(normalized)
    if (backendRead === true) return false
    if (backendRead === false) return true
    if (!sharedSet) sharedSet = getStoredReadKeySet()
    return !isNoticeRead(normalized, sharedSet)
  }).length
}
