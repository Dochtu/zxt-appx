/** 安全检查 —— 归档留存与操作留痕（本地） */

import storage from '@/utils/storage'
import constant from '@/utils/constant'

// v1 缺少账号归属，保留原数据但隔离读取，避免将历史留档分配给下一位登录者。
const ARCHIVE_PREFIX = 'safety-archive:v2'

/** 记录条数上限：防止本机 storage 被无限撑大（超限时丢弃最旧的） */
const MAX_RECORDS = 200

export const ARCHIVE_SYNC_STATE = {
  /** 仅存在本机（当前所有留存的默认值） */
  LOCAL_ONLY: 'local_only',
  /** 已同步到服务端（待 B13 接口到位后由调用方传入） */
  SYNCED: 'synced',
  /** 尝试同步但失败 —— 与"仅本机"分开记，便于排查网络/权限问题 */
  FAILED: 'failed'
}

/** 某条留存是否**已同步到服务端**（只认 'synced'，其余一律按"仅本机"对待） */
export function isArchiveSynced(record) {
  return !!(record && String(record.syncState || '') === ARCHIVE_SYNC_STATE.SYNCED)
}

/** 留存同步状态的展示文案。 */
export function archiveSyncLabel(record) {
  if (!record) return ''
  if (isArchiveSynced(record)) return '已同步云端'
  const state = String(record.syncState || '').trim()
  if (state === ARCHIVE_SYNC_STATE.FAILED) return '仅本机留存（云端同步失败）'
  if (!state || state === ARCHIVE_SYNC_STATE.LOCAL_ONLY) return '仅本机留存'
  return state
}

/* ============================================================================
 * 表类型 → 该表「谁能看留存」
 * ==========================================================================*/

/** 各表类型的留存可见角色 key。 */
export const ARCHIVE_VIEW_ROLES = {
  // ★ 2026-10-26：日检表改为「提交即已确认」后，留存在**提交时**由安全员写入，
  //   故提交人本人也必须能看（否则数据落在安全员手机里、挂到安全总监名下，两边都空）。
  //   安全总监保留可见，同一账号具备该身份时也能查看自己的留档。
  // ★ 2026-11-17：网格员（原网核员）开始提交日检表，留存同样在**提交时**由提交人写入，
  //   故网格员必须能看自己那一桶（daily:network_inspector）。
  //   安全员看不到网格员的本地留存 —— 这是刻意的：本机留档按「设备 + 身份」分桶，
  //   跨人读取没有意义（对方的数据在对方手机上），跨人的汇总走服务端「下级日检表」。
  daily: ['safety_officer', 'network_inspector', 'safety_director'],
  // ★ 2026-10-28：周巡表同样改为「提交即确认」，留存在**提交时**由安全总监写入
  //   （roleKey = safety_director）。若不把提交人加进可见方，数据会落在
  //   weekly:safety_director 这个桶里、而读取只找 weekly:first_responsible —— 两边都空。
  //   第一责任人保留可见：历史（确认时写入的 confirm_archive）记录不能丢。
  weekly: ['safety_director', 'first_responsible'],
  monthly: ['first_responsible']
}

/**
 * 某表类型的留存是否对指定角色可见。
 * @param {string} formKey daily | weekly | monthly
 * @param {string} roleKey 当前身份 key
 * @returns {boolean} 未知表类型 / 无角色 → false（保守：看不见比看见错的好）
 */
export function canViewArchive(formKey, roleKey) {
  if (!formKey || !roleKey) return false
  const allowed = ARCHIVE_VIEW_ROLES[String(formKey).trim()]
  if (!Array.isArray(allowed) || !allowed.length) return false
  return allowed.indexOf(String(roleKey).trim()) !== -1
}

/**
 * 取某表类型对指定角色**应当可见**的留存（本地读取 + 可见性过滤的唯一入口）。
 * @param {string} formKey daily | weekly | monthly
 * @param {string} roleKey 当前身份 key
 * @returns {Array} 可见的留存记录（按归档时间倒序）；不可见或读失败返回 []
 */
export function listVisibleArchives(formKey, roleKey) {
  if (!canViewArchive(formKey, roleKey)) return []
  return listArchives(formKey)
}

/* ============================================================================
 * 归属范围（ownerScope）—— 决定不同人之间的数据隔离
 * ==========================================================================*/

/**
 * 构造当前账号的归属范围串。
 * @param {string} formKey 表类型
 * @param {string} roleKey 可见方角色 key
 * @returns {string} 范围串；入参缺失返回 ''（调用方据此判定不可读）
 */
export function buildArchiveOwnerScope(formKey, roleKey) {
  const form = formKey ? String(formKey).trim() : ''
  const role = roleKey ? String(roleKey).trim() : ''
  const userId = String(storage.get(constant.id) || '').trim()
  if (!form || !role || !userId) return ''
  return `${encodeURIComponent(userId)}:${form}:${role}`
}

function archiveKey(formKey, roleKey) {
  const scope = buildArchiveOwnerScope(formKey, roleKey)
  return scope ? `${ARCHIVE_PREFIX}:${scope}` : ''
}

/** 记录稳定主键：同一张表 + 同一版本只留一条（覆盖式写入） */
export function buildArchiveRecordId(formId, formKey) {
  const id = formId ? String(formId).trim() : ''
  const form = formKey ? String(formKey).trim() : ''
  if (!id) return ''
  return `${form}:${id}`
}

/* ============================================================================
 * 读写
 * ==========================================================================*/

/** 时间戳 → 'YYYY-MM-DD HH:mm:ss'（本地时区）。非法值原样透出，不伪造时间 */
export function formatArchiveTime(value) {
  if (value === undefined || value === null || value === '') return ''
  const date = value instanceof Date ? value : new Date(value)
  if (isNaN(date.getTime())) return String(value)

  const pad = n => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

/**
 * 读某表类型的全部留存记录（**不做可见性过滤**，仅供归档写入方与内部核对使用）。
 * @param {string} formKey daily | weekly | monthly
 * @returns {Array} 记录数组（按 archivedAt 倒序）；无数据 / 读失败返回 []
 */
export function listArchives(formKey) {
  const form = formKey ? String(formKey).trim() : ''
  if (!form) return []

  // 合并当前账号各可见角色的分区。
  const roles = ARCHIVE_VIEW_ROLES[form]
  const keys = Array.isArray(roles) && roles.length ? roles : []

  const merged = []
  const seen = new Set()
  keys.forEach(roleKey => {
    const storageKey = archiveKey(form, roleKey)
    if (!storageKey) return
    let payload = null
    try {
      payload = uni.getStorageSync(storageKey)
    } catch (error) {
      console.error('[safety-archive] 读取留存失败:', error)
      return
    }
    const records = payload && Array.isArray(payload.records) ? payload.records : []
    records.forEach(item => {
      if (!item || seen.has(item.recordId)) return
      seen.add(item.recordId)
      merged.push(item)
    })
  })

  // 倒序：最新归档的排在最前
  return merged.sort((a, b) => String(b.archivedAt || '').localeCompare(String(a.archivedAt || '')))
}

/**
 * 写入 / 覆盖一条留存记录。
 * @param {Object} input
 * @param {string} input.formKey       表类型（必填）
 * @param {string} input.formId        服务端表单主键（有值才做覆盖式去重）
 * @param {string} [input.title]       标题（如任务名 / 周期描述）
 * @param {string} [input.periodText]  周期文案（如「2026-10-01 ~ 2026-10-07」）
 * @param {string} [input.summary]     摘要（填写人、条数等）
 * @param {string} [input.operator]    操作人姓名
 * @param {string} [input.operatorRole] 操作人角色 key
 * @param {string} [input.action]      本次动作语义（默认 'archive'）
 * @param {string} [input.roleKey]     归属范围（可见方角色 key）；不传则按 ARCHIVE_VIEW_ROLES 推断
 * @param {string} [input.syncState]   同步状态（见 ARCHIVE_SYNC_STATE）。不传 = 沿用上一条 /
 * @param {*}      [input.payload]     附加内容（表单快照等，原样保存）
 * @returns {{ ok: boolean, recordId?: string, reason?: string }}
 */
export function saveArchive(input = {}) {
  const formKey = input.formKey ? String(input.formKey).trim() : ''
  if (!formKey) return { ok: false, reason: '缺少表类型' }

  // 归属范围：优先用调用方指定的（第一责任人存月调度表时指定自己），
  // 否则按"该表的可见方"推断 —— 提交者通常正是那个可见方的下级。
  const roleKey = input.roleKey
    ? String(input.roleKey).trim()
    : (Array.isArray(ARCHIVE_VIEW_ROLES[formKey]) ? ARCHIVE_VIEW_ROLES[formKey][0] : '')
  const storageKey = archiveKey(formKey, roleKey)
  if (!storageKey) return { ok: false, reason: '缺少归属范围' }

  const recordId = buildArchiveRecordId(input.formId, formKey)
  if (!recordId) return { ok: false, reason: '缺少表单主键' }

  const now = new Date().toISOString()
  const archivedAt = formatArchiveTime(now)

  let payload = null
  try {
    payload = uni.getStorageSync(storageKey)
  } catch (error) {
    console.error('[safety-archive] 读取既有留存失败:', error)
  }
  const existing = payload && Array.isArray(payload.records) ? payload.records : []
  const previous = existing.find(item => item && item.recordId === recordId) || null

  const trace = {
    action: input.action ? String(input.action) : 'archive',
    operator: input.operator ? String(input.operator) : '',
    operatorRole: input.operatorRole ? String(input.operatorRole) : '',
    time: archivedAt
  }

  const record = {
    recordId,
    formKey,
    formId: input.formId ? String(input.formId) : '',
    title: input.title ? String(input.title) : '',
    periodText: input.periodText ? String(input.periodText) : '',
    summary: input.summary ? String(input.summary) : '',
    roleKey,
/** 同步状态（见 ARCHIVE_SYNC_STATE）。 */
    syncState: input.syncState
      ? String(input.syncState)
      : (previous && previous.syncState ? String(previous.syncState) : ARCHIVE_SYNC_STATE.LOCAL_ONLY),
    // archivedAt = 最近一次留存的时刻（覆盖式写入时刷新）
    archivedAt,
    // firstArchivedAt = 首次留存的时刻（覆盖式写入时**保持不变**）
    //   为什么要分开：留存列表排序与"这批数据什么时候到的"应看首次时间，
    //   而"最近谁动过"看 archivedAt。合成一个字段会丢掉其中一半信息。
    firstArchivedAt: previous ? (previous.firstArchivedAt || previous.archivedAt || archivedAt) : archivedAt,
    payload: input.payload === undefined ? (previous ? previous.payload : null) : input.payload,
    // history 追加而非覆盖：留痕要能回答"这张表被处理过几次、分别是谁"
    history: previous
      ? (Array.isArray(previous.history) ? previous.history.slice() : []).concat([trace])
      : [trace]
  }

  const next = existing.filter(item => item && item.recordId !== recordId).concat([record])
  // 超限丢最旧（next 里已是"旧→新"顺序，直接截尾）
  const capped = next.length > MAX_RECORDS ? next.slice(next.length - MAX_RECORDS) : next

  try {
    uni.setStorageSync(storageKey, {
      version: 1,
      updatedAt: archivedAt,
      records: capped
    })
  } catch (error) {
    console.error('[safety-archive] 写入留存失败:', error)
    return { ok: false, reason: '本机存储写入失败' }
  }

  return { ok: true, recordId }
}

/**
 * 此函数供将来"用户主动清理本机缓存"用，页面不应直接暴露。
 * @returns {boolean} 是否确实删掉了一条
 */
export function removeArchive(formKey, formId, roleKey) {
  const storageKey = archiveKey(formKey, roleKey)
  const recordId = buildArchiveRecordId(formId, formKey)
  if (!storageKey || !recordId) return false

  let payload = null
  try {
    payload = uni.getStorageSync(storageKey)
  } catch (error) {
    console.error('[safety-archive] 读取留存失败:', error)
    return false
  }
  const records = payload && Array.isArray(payload.records) ? payload.records : []
  const next = records.filter(item => !item || item.recordId !== recordId)
  if (next.length === records.length) return false

  try {
    uni.setStorageSync(storageKey, {
      version: 1,
      updatedAt: payload && payload.updatedAt ? payload.updatedAt : '',
      records: next
    })
    return true
  } catch (error) {
    console.error('[safety-archive] 删除留存失败:', error)
    return false
  }
}

/**
 * 留存条数计数（首页模块角标用）。
 * @param {string} formKey
 * @param {string} roleKey
 * @returns {number|null} 条数；不可见 / 读失败返回 null
 */
export function countVisibleArchives(formKey, roleKey) {
  if (!canViewArchive(formKey, roleKey)) return null
  const list = listArchives(formKey)
  // listArchives 读失败会返回 []，与"确实没有"无法区分 —— 故此处无法给可信数字。
  // 保守返回 null（显示 '--'），宁可少一个数字也不谎报 0。
  if (!Array.isArray(list)) return null
  return list.length
}

/* ============================================================================
 * 月度汇总：把本月留存的周巡表收成一份汇总
 * ==========================================================================*/

/** 取一个时间值的 'YYYY-MM'（供"当月"缺省值用；不依赖 Date 解析） */
function toMonthPrefix(value) {
  if (!value) return ''
  const text = String(value).trim()
  if (/^\d{4}-\d{2}/.test(text)) return text.slice(0, 7)
  const d = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(d.getTime())) return ''
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

/** 从一条留存记录上取它**归属哪个月份**（'YYYY-MM'）。 */
function recordMonthPrefix(item) {
  if (!item) return ''
  const period = String(item.periodText || '').trim()
  const matched = period.match(/(\d{4}-\d{2})/)
  if (matched) return matched[1]
  return toMonthPrefix(item.archivedAt || item.firstArchivedAt)
}

/** 取一条留存的"最近一次操作人"，用于汇总行里署谁的名字 */
function lastOperatorOf(item) {
  const history = Array.isArray(item.history) ? item.history : []
  for (let i = history.length - 1; i >= 0; i--) {
    const one = history[i]
    if (one && one.operator) return String(one.operator)
  }
  return ''
}

/**
 * 取出**某个月份**内留存的周巡表，按时间倒序 —— 第一责任人填月调度表前的输入。
 * @param {string} roleKey 调用者身份（须对 weekly 有可见权，否则返回空数组）
 * @param {string} [month] 形如 '2026-10'；缺省为当月
 * @returns {Array} 周巡表留存记录（新的在前）；不可见 / 无留存返回 []
 */
export function listMonthlyWeeklyArchives(roleKey, month) {
  if (!canViewArchive('weekly', roleKey)) return []
  const target = month ? String(month).slice(0, 7) : toMonthPrefix(new Date())
  if (!/^\d{4}-\d{2}$/.test(target)) return []

  const list = listArchives('weekly')
  if (!Array.isArray(list)) return []

  return list
    .filter((item) => {
      if (!item) return false
      // 周期与归档时间都缺 → **不计入任何月份**：宁可少算一张，
      // 也不要把它算进错误的月份去污染汇总。
      return recordMonthPrefix(item) === target
    })
    .sort((a, b) => {
      const ta = new Date(a.archivedAt || a.firstArchivedAt || 0).getTime() || 0
      const tb = new Date(b.archivedAt || b.firstArchivedAt || 0).getTime() || 0
      return tb - ta
    })
}

/**
 * 把本月周巡表汇总成一段可直接落进月调度表的文本。
 * @param {string} roleKey
 * @param {string} [month] 形如 '2026-10'
 * @returns {{ok:boolean, month:string, count:number, rows:Array<Object>, lines:Array<string>, text:string, reason?:string}}
 */
export function buildMonthlyWeeklyDigest(roleKey, month) {
  const target = month ? String(month).slice(0, 7) : toMonthPrefix(new Date())
  if (!canViewArchive('weekly', roleKey)) {
    return { ok: false, month: target, count: 0, rows: [], lines: [], text: '', reason: '当前身份不可查看周巡表留存' }
  }
  const records = listMonthlyWeeklyArchives(roleKey, target)
  if (!records.length) {
    return { ok: true, month: target, count: 0, rows: [], lines: [], text: '', reason: '本月暂无已留存的周巡表' }
  }
  const rows = records.map((item, index) => {
    const period = item.periodText || '（周期未记录）'
    const title = item.title || `第 ${index + 1} 张周巡表`
    const who = lastOperatorOf(item) || '未记录'
    return {
      recordId: item.recordId || '',
      // seq 保留两位：粘贴成文本时与 lines 完全一致，视觉上也便于对齐
      seq: String(index + 1).padStart(2, '0'),
      title,
      period,
      who,
      archivedAt: item.archivedAt || ''
    }
  })
  const lines = rows.map((row) => {
    return `${row.seq}. ${row.title}｜${row.period}｜提交人：${row.who}`
  })
  return {
    ok: true,
    month: target,
    count: records.length,
    rows,
    lines,
    text: `${target} 共留存周巡表 ${records.length} 张：\n${lines.join('\n')}`
  }
}
