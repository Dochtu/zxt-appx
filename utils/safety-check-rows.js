/** 日检表「检查记录」自动填充 —— 取数 + 归一 + 合并（唯一真源） */

import { fetchTaskPage, formatDateTime, pickValue } from '@/utils/task-list'
import { formatAssigneeNames } from '@/utils/task-assignees'
import {
  CHECK_RECORD_STATUS,
  NO_HAZARD_TEXT,
  isOwnZeroReportPlaceholderRow,
  isSubstantiveCheckRow,
  normalizeCheckRecordStatus,
  normalizeHazardLevel,
  sortDailyCheckRows
} from '@/utils/safety-forms'

/** 记录变更广播事件名：从「安全检查」发布页 / 任务详情返回后，表单据此重新取数 */
export const CHECK_ROWS_REFRESH_EVENT = 'safety-check:refresh'

/** 单次取数条数（一屏台账够用；不够时用户可下拉刷新逻辑见 reload） */
export const CHECK_ROWS_PAGE_SIZE = 50

/** 计入台账的任务状态。 */
const FILLED_STATUS_KEYS = ['unprocessed', 'pending', 'completed', 'overdue']

/** 任务状态 → 日检表状态码（同码同义） */
const ISSUE_STATUS_TO_RECORD = {
  '0': CHECK_RECORD_STATUS.UNPROCESSED,
  '1': CHECK_RECORD_STATUS.REVIEWING,
  '2': CHECK_RECORD_STATUS.COMPLETED,
  '3': CHECK_RECORD_STATUS.OVERDUE
}

/** 该行是否由安全检查任务自动填充（手工补录的行没有 recordId） */
export function isAutoRow(row) {
  return !!(row && String(row.recordId || '').trim())
}

/** 'YYYY-MM-DD HH:mm:ss' / 时间戳 → { date, time }；取不到各返回 '' */
export function splitDateTime(value) {
  const text = formatDateTime(value)
  if (!text) return { date: '', time: '' }
  const parts = String(text).split(' ')
  return { date: parts[0] || '', time: parts[1] ? parts[1].slice(0, 5) : '' }
}

/** 等级：任务给的是中文（"重大"）或码值（'major'），统一归一到 HAZARD_LEVELS 的 key */
function toLevelKey(task) {
  const raw = pickValue(task.issueLevelDesc, task.issueLevel, task.level)
  if (!raw) return ''
  return normalizeHazardLevel(raw) || String(raw)
}

/**
 * 任务条目 → 日检表行。
 * @param {Object} task fetchTaskPage 归一化后的任务条目
 * @returns {Object} 表格行
 */
export function buildCheckRow(task) {
  if (!task || typeof task !== 'object') return null
  const issueId = pickValue(task.issueId, task.taskId)
  if (!issueId) return null

  const point = pickValue(
    task.buildingCheckpointName,
    task.pointName,
    task.checkpointName,
    task.bcName,
    task.buildingName,
    task.description
  )
  const checkedAt = splitDateTime(pickValue(task.discoverTime, task.createTime))
  const status = ISSUE_STATUS_TO_RECORD[String(task.issueStatus)] || ''
  // ★ 处理时间只在办理之后才有意义：
  //   未处理的行若取 update_time，值恰好等于创建时刻，会给读者"已经处理过"的错觉；
  //   状态认不出（''）时同样留空 —— 宁可不显示，也不编一个时间出来。
  const handled = status === CHECK_RECORD_STATUS.REVIEWING || status === CHECK_RECORD_STATUS.COMPLETED
  const handledAt = handled
    ? splitDateTime(pickValue(task.verifyTime, task.handleTime, task.finishTime, task.updateTime))
    : { date: '', time: '' }

  const issueCategory = String(pickValue(task.issueCategoryDesc, task.issueCategory, '') || '').trim()
  const isNoHazard = issueCategory === '无隐患'
  const rawProblem = String(pickValue(task.issueDesc, task.description, task.issueTitle, '') || '')
  const rawHandle = String(pickValue(task.issueSol, task.handleNote, task.rectify, '') || '')

  const checkpointId = pickValue(task.checkpointId, task.checkPointId, task.pointId)
  const row = {
    // recordId 是**来源任务主键**：既用于合并去重，也是「查看任务」的跳转凭据。
    // 手工补录的行没有它，因此可以据此区分"系统记的"与"人补的"。
    recordId: String(issueId),
    point: String(point || ''),
    checkDate: checkedAt.date,
    checkTime: checkedAt.time,
    // 检查内容 / 问题描述取用户发布时填的 issueDesc（normalizeTask 已把它
    // 落到 description / issueDesc 两个键上，两个都兜住，避免归一化口径变化时丢内容）。
    // 「无隐患」记录统一归一为「无隐患」（兼容当日旧记录的「无」或空串）。
    problem: isNoHazard
      ? ((!rawProblem.trim() || rawProblem.trim() === '无') ? NO_HAZARD_TEXT : rawProblem)
      : rawProblem,
    level: isNoHazard ? '' : toLevelKey(task),
    // ★ 未处理的隐患检查还没人处置：issueSol 在发布时是「整改措施 / 整改要求」，
    //   把它直接当"处理情况"写进台账，会让待办看起来像已经闭环。故未处理隐患留空；
    //   而扫码「无隐患」不生成待整改任务，处理情况统一归一为「无隐患」。
    handle: isNoHazard
      ? ((!rawHandle.trim() || rawHandle.trim() === '无') ? NO_HAZARD_TEXT : rawHandle)
      : (status === CHECK_RECORD_STATUS.UNPROCESSED ? '' : rawHandle),
    // 负责人：已处理且返回实际办理人（多人共办中完成整改的那位）时优先展示实际办理人；
    // 未处理或无实际办理人字段时，展示全部关联负责人（如「刘泽宁、王松」或「张三、李四」）。
    handler: String(
      pickValue(
        handled ? pickValue(task.handleUserName, task.replyUserName, task.finishUserName) : '',
        formatAssigneeNames(task),
        task.chargePersonName,
        task.responsibleUserName,
        task.assigneeUserName,
        ''
      ) || ''
    ),
    handleTime: handledAt.date ? `${handledAt.date} ${handledAt.time}`.trim() : '',
    status
  }
  if (checkpointId) row.checkpointId = String(checkpointId).trim()
  if (isNoHazard) row.noHazard = true
  return row
}

async function fetchAllTasksByStatus(status, params, pageSize) {
  const collected = []
  const seen = new Set()
  for (let pageNum = 1; ; pageNum += 1) {
    const res = await fetchTaskPage({
      relation: 'creator',
      status,
      params,
      pageNum,
      pageSize,
      startIndex: collected.length
    })
    const batch = Array.isArray(res && res.list) ? res.list : []
    let added = 0
    let hasAnyId = false
    batch.forEach(task => {
      const id = pickValue(task && task.issueId, task && task.taskId)
      const key = id === undefined || id === null ? '' : String(id).trim()
      if (key) {
        hasAnyId = true
        if (seen.has(key)) return
        seen.add(key)
      }
      collected.push(task)
      added += 1
    })
    const total = res && res.total != null ? Number(res.total) : null
    const hasValidTotal = total !== null && Number.isFinite(total)
    // ① 空页或全部重复（后端忽略 pageNum / 分页重叠）必须立刻停止，防死循环
    if (!batch.length || !added) break
    // ② total 已知时以 total 为唯一依据：不能用 batch.length < pageSize 提前截断，
    //    后端对 pageSize 有上限（如默认 10 条/页，4 状态合计 40 条）时会漏掉后续分页
    if (hasValidTotal) {
      if (collected.length >= total) break
      continue
    }
    // ③ total 未知时：若有主键则继续翻页直到空页/重复页收敛；无主键时退回短页判定
    if (!hasAnyId && batch.length < pageSize) break
  }
  return collected
}

/**
 * 拉取当日的安全检查任务并翻译成表格行（每一次检查都入表，翻完所有分页不设上限）。
 * @param {Object} [options] { pageSize, range: { beginTime, endTime } }
 * @returns {Promise<{ rows: Array<Object>, error: boolean }>}
 */
export async function fetchCheckRows(options = {}) {
  const pageSize = Number(options.pageSize) > 0 ? Number(options.pageSize) : CHECK_ROWS_PAGE_SIZE
  const range = options.range && typeof options.range === 'object' ? options.range : {}
  const params = {}
  if (range.beginTime) params.beginTime = range.beginTime
  if (range.endTime) params.endTime = range.endTime

  const results = await Promise.all(
    FILLED_STATUS_KEYS.map(status =>
      fetchAllTasksByStatus(status, params, pageSize)
        .then(list => ({ ok: true, list }))
        .catch(error => {
          console.warn(`[safety-check-rows] 取「${status}」任务失败:`, error)
          return { ok: false, list: [] }
        })
    )
  )

  const error = results.some(item => !item.ok)
  const seen = new Set()
  const rows = []

  results.forEach(item => {
    item.list.forEach(task => {
      const row = buildCheckRow(task)
      if (!row) return
      if (seen.has(row.recordId)) return
      seen.add(row.recordId)
      rows.push(row)
    })
  })

  return { rows: sortRows(rows), error }
}

/** 日检表三段式排序（隐患等级+时间倒序 → 扫码无隐患时间倒序 → 零报告未填写置底） */
export function sortRows(rows) {
  return sortDailyCheckRows(rows)
}

function buildExcludedIdSet(excludedIds) {
  if (!excludedIds) return null
  const list = excludedIds instanceof Set
    ? Array.from(excludedIds)
    : (Array.isArray(excludedIds) ? excludedIds : [])
  if (!list.length) return null
  const set = new Set()
  list.forEach(id => {
    const key = id === undefined || id === null ? '' : String(id).trim()
    if (key) set.add(key)
  })
  return set.size ? set : null
}

/** 过滤用户已在当前日检表中主动移除的自动行，避免刷新/同步时重新冒出 */
export function filterExcludedCheckRows(rows, excludedIds) {
  const list = Array.isArray(rows) ? rows : []
  const excluded = buildExcludedIdSet(excludedIds)
  if (!excluded) return list
  return list.filter(row => {
    const key = String(row && row.recordId ? row.recordId : '').trim()
    return !key || !excluded.has(key)
  })
}

/**
 * 把自动行合并进现有行集合（**幂等**）。
 * @param {Array} existing 当前 model.items
 * @param {Array} incoming 本次取到的自动行
 * @param {Object} [options] { preserveMissing, excludedIds }
 * @returns {{ rows: Array, added: number, changed: boolean }}
 */
export function mergeCheckRows(existing, incoming, options = {}) {
  const current = Array.isArray(existing) ? existing : []
  const excluded = options && options.excludedIds
  const fetched = sortRows(filterExcludedCheckRows(incoming, excluded))
  const manual = current.filter(row => !isAutoRow(row))

  const before = sortRows(current.filter(isAutoRow))
  let auto = fetched
  if (options.preserveMissing) {
    const seen = new Set(fetched.map(row => String(row.recordId || '')))
    const missing = filterExcludedCheckRows(
      before.filter(row => !seen.has(String(row.recordId || ''))),
      excluded
    )
    if (missing.length) auto = sortRows(fetched.concat(missing))
  }

  const combined = auto.concat(manual)
  const hasSubstantive = combined.some(row => isSubstantiveCheckRow(row))
  const cleaned = hasSubstantive
    ? combined.filter(row => !isOwnZeroReportPlaceholderRow(row))
    : combined
  const rows = sortRows(cleaned)
  const changed = !sameRows(before, auto) || !sameRows(current, rows)
  return { rows, added: Math.max(0, auto.length - before.length), changed }
}

/**
 * ── 为什么是"更新已有行"而不只是"追加"（同日二次调整）──
 * @param {Array} existing 当前 model.items
 * @param {Array} incoming 本次取到的候选行（**当天全部任务**：未处理 / 待审核 / 已完成 / 已超时）
 * @param {Object} [options] { excludedIds }
 * @returns {{ rows: Array, added: number, updated: number, addedRows: Array, updatedRows: Array }}
 */
export function upsertCheckRows(existing, incoming, options = {}) {
  const current = Array.isArray(existing) ? existing : []
  const manual = current.filter(row => !isAutoRow(row))
  const filteredIncoming = filterExcludedCheckRows(incoming, options && options.excludedIds)

  const pool = new Map()
  filteredIncoming.forEach(row => {
    const key = String(row && row.recordId ? row.recordId : '').trim()
    if (key) pool.set(key, row)
  })

  const addedRows = []
  const updatedRows = []
  const auto = []

  current.filter(isAutoRow).forEach(row => {
    const key = String(row && row.recordId ? row.recordId : '').trim()
    const next = pool.get(key)
    if (!next) {
      auto.push(row)
      return
    }
    pool.delete(key)
    if (sameRow(row, next)) {
      auto.push(row)
      return
    }
    auto.push(next)
    updatedRows.push(next)
  })

  // 池子里剩下的 = 表里没有的任务 → 追加
  pool.forEach(row => {
    auto.push(row)
    addedRows.push(row)
  })

  if (!addedRows.length && !updatedRows.length) {
    const hasSubstantive = current.some(row => isSubstantiveCheckRow(row))
    const cleaned = hasSubstantive
      ? current.filter(row => !isOwnZeroReportPlaceholderRow(row))
      : current
    const sorted = sortRows(cleaned)
    return {
      rows: sameRows(current, sorted) ? current : sorted,
      added: 0,
      updated: 0,
      addedRows,
      updatedRows
    }
  }

  const combined = auto.concat(manual)
  const hasSubstantive = combined.some(row => isSubstantiveCheckRow(row))
  const cleaned = hasSubstantive
    ? combined.filter(row => !isOwnZeroReportPlaceholderRow(row))
    : combined

  return {
    rows: sortRows(cleaned),
    added: addedRows.length,
    updated: updatedRows.length,
    addedRows,
    updatedRows
  }
}

/** 两批自动行是否等价（逐字段比对，避免无意义的重新赋值）。 */
const ROW_COMPARE_KEYS = [
  'recordId',
  'checkpointId',
  'sourceRecordId',
  'sourceRowId',
  'scopeRowKey',
  'fixedScope',
  'point',
  'checkDate',
  'checkTime',
  'problem',
  'level',
  'noHazard',
  'unscannedZero',
  'unscannedPending',
  'zeroReportPlaceholder',
  'handle',
  'handler',
  'handleTime',
  'status',
  'source'
]

const cellValue = row => row || {}

/** 单行是否等价（upsertCheckRows 用它判断"这一行需不需要同步"） */
function sameRow(left, right) {
  const a = cellValue(left)
  const b = cellValue(right)
  return ROW_COMPARE_KEYS.every(
    key => String(a[key] === undefined || a[key] === null ? '' : a[key]) ===
      String(b[key] === undefined || b[key] === null ? '' : b[key])
  )
}

function sameRows(left, right) {
  if (left.length !== right.length) return false
  return left.every((row, index) => sameRow(row, right[index]))
}

/** 广播"检查记录可能变了"（发布页 / 任务详情返回后调用，见两个安全员页面 onShow） */
export function notifyCheckRowsRefresh() {
  try {
    uni.$emit(CHECK_ROWS_REFRESH_EVENT)
  } catch (error) {
    console.warn('[safety-check-rows] 广播刷新事件失败:', error)
  }
}

/** 状态 → 徽章样式键（'0' unprocessed / '1' reviewing / '2' completed / '3' overdue） */
export function checkStatusTone(value) {
  const status = normalizeCheckRecordStatus(value)
  if (status === CHECK_RECORD_STATUS.COMPLETED) return 'completed'
  if (status === CHECK_RECORD_STATUS.REVIEWING) return 'reviewing'
  if (status === CHECK_RECORD_STATUS.OVERDUE) return 'overdue'
  if (status === CHECK_RECORD_STATUS.UNPROCESSED) return 'unprocessed'
  return 'none'
}

const pad2 = value => String(value).padStart(2, '0')

/** 今天（YYYY-MM-DD）—— 手工补录行的默认检查日期 */
export function todayDate(date = new Date()) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

/** 现在（HH:mm）—— 手工补录行的默认检查时间 */
export function nowTime(date = new Date()) {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}
