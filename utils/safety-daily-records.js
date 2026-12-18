import {
  isOwnZeroReportPlaceholderRow,
  isSubstantiveCheckRow,
  isTableRowEmpty,
  sortDailyCheckRows
} from '@/utils/safety-forms'

const text = value => value == null ? '' : String(value).trim()

/** 汇总行使用独立来源字段，不冒充本人的自动任务行。 */
export function dailyTaskId(row) {
  return text(row && (row.sourceRecordId || row.recordId))
}

export function dailyRecordKey(row) {
  const taskId = dailyTaskId(row)
  if (taskId) return 'task:' + taskId
  const sourceRowId = text(row && row.sourceRowId)
  return sourceRowId ? 'manual:' + sourceRowId : ''
}

export function dailySubmissionTime(entry) {
  return text((entry.detail && entry.detail.submitTime) || (entry.row && entry.row.submitTime))
}

/** 无时区的服务端时间按业务时区（中国）解释；带偏移的时间保留其真实时刻。 */
function instant(value) {
  let source = text(value).replace(' ', 'T')
  if (/^\d{4}-\d{2}-\d{2}$/.test(source)) source += 'T00:00:00'
  if (source && !/(Z|[+-]\d{2}:?\d{2})$/i.test(source)) source += '+08:00'
  const result = Date.parse(source)
  return Number.isFinite(result) ? result : Number.NEGATIVE_INFINITY
}

/** 每个任务独立取最新已提交快照；无任务编号的补录行逐条保留。输入及历史表不变。 */
export function latestDailyRecords(items) {
  const entries = (Array.isArray(items) ? items : []).slice().sort((a, b) => {
    const left = instant(dailySubmissionTime(a))
    const right = instant(dailySubmissionTime(b))
    if (left !== right) return left < right ? 1 : -1
    const aId = text(a.row && (a.row.formId || a.row.id))
    const bId = text(b.row && (b.row.formId || b.row.id))
    return aId === bId ? 0 : (aId < bId ? 1 : -1)
  })
  const seen = new Set()
  return entries.map(entry => ({
    ...entry,
    model: {
      ...entry.model,
      items: (Array.isArray(entry.model && entry.model.items) ? entry.model.items : []).map((row, index) => {
        if (!row || isTableRowEmpty(row) || dailyTaskId(row)) return row
        return { ...row, sourceRowId: text(row.sourceRowId) || `${text(entry.row && (entry.row.formId || entry.row.id))}:${index}` }
      }).filter(row => {
        if (!row || isTableRowEmpty(row)) return false
        const taskId = dailyTaskId(row)
        // 同一来源补录被复制进多份上级表只计一次；独立补录的表号+行号各不相同。
        const key = taskId ? 'task:' + taskId : 'manual:' + row.sourceRowId
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
    }
  }))
}

const SUMMARY_ROW_COMPARE_KEYS = [
  'point',
  'checkDate',
  'checkTime',
  'problem',
  'level',
  'handle',
  'handler',
  'handleTime',
  'status',
  'source',
  'checkpointId',
  'noHazard',
  'unscannedZero',
  'zeroReportPlaceholder'
]

function sameSummaryRowContent(left, right) {
  const a = left || {}
  const b = right || {}
  return SUMMARY_ROW_COMPARE_KEYS.every(key => text(a[key]) === text(b[key]))
}

/** 重复点汇总只更新有来源的任务；本人自动行仍由任务接口维护，手工行不按文字合并。 */
export function mergeDailySummaryRows(existing, incoming, limit) {
  const cap = Number.isFinite(limit) && limit > 0 ? limit : Infinity
  const incomingList = Array.isArray(incoming) ? incoming : []
  const hasIncomingSubstantive = incomingList.some(row => isSubstantiveCheckRow(row))
  const rows = (Array.isArray(existing) ? existing : [])
    .filter(row => !(hasIncomingSubstantive && isOwnZeroReportPlaceholderRow(row)))
  const positions = new Map()
  rows.forEach((row, index) => {
    const key = dailyRecordKey(row)
    if (key) positions.set(key, index)
  })
  let added = 0
  let updated = 0
  let skipped = 0
  let overflow = 0
  incomingList.forEach(row => {
    const key = dailyRecordKey(row)
    const index = key ? positions.get(key) : undefined
    if (index !== undefined) {
      const previous = rows[index]
      const leftTime = instant(row.sourceSubmitTime)
      const rightTime = instant(previous.sourceSubmitTime)
      const newer = leftTime > rightTime
        || (leftTime === rightTime && text(row.sourceFormId) > text(previous.sourceFormId))
      const sameSnapshotChanged = leftTime === rightTime
        && text(row.sourceFormId) === text(previous.sourceFormId)
        && !sameSummaryRowContent(previous, row)
      if (!previous.recordId && ((row.sourceRecordId && newer) || sameSnapshotChanged)) {
        rows[index] = row
        updated += 1
      } else skipped += 1
      return
    }
    if (rows.length >= cap) { overflow += 1; return }
    if (key) positions.set(key, rows.length)
    rows.push(row)
    added += 1
  })
  return { rows: sortDailyCheckRows(rows), added, updated, skipped, overflow }
}
