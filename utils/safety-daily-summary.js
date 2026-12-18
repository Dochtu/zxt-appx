
import { getSubordinateInspectionForms, getInspectionFormDetail } from '@/api/inspectionForm'
import { getIssueDetail } from '@/api/issue'
import { FORM_KEY, FORM_STATUS, isValidFormKey } from '@/utils/inspection-constant'
import {
  CHECK_RECORD_STATUS,
  ISSUE_STATUS,
  ZERO_REPORT_UNFILLED_TEXT,
  createSafetyFormModel,
  createZeroReportPlaceholderRow,
  getSafetyForm,
  isEffectiveHazardRow,
  isNoHazardCheckRow,
  isTableRowEmpty,
  isUnscannedPendingRow,
  isUnscannedZeroRow,
  isZeroReportPlaceholderRow,
  normalizeCheckRecordStatus,
  normalizeHazardLevel,
  sortDailyCheckRows
} from '@/utils/safety-forms'
import { buildCheckRow } from '@/utils/safety-check-rows'
import { parseSafetyForm } from '@/utils/inspection-serialize'
import { applyScopeSnapshotToDailyModel } from '@/utils/safety-grid-scope'
import { dayKey, weekKey } from '@/utils/safety-form-period'
import { latestDailyRecords, dailyTaskId, dailySubmissionTime } from '@/utils/safety-daily-records'

/** 上级视野内"已提交"的表状态：草稿不进上级视野，驳回的也不该被当成有效来源 */
export const SUBMITTED_STATUSES = [
  FORM_STATUS.SUBMITTED,
  FORM_STATUS.CONFIRMED,
  FORM_STATUS.ARCHIVED
]

/** 「已确认」的表状态 —— 一键填充**只**消费这一档（未确认的表内容未被上级认可） */
export const CONFIRMED_STATUSES = [
  FORM_STATUS.CONFIRMED,
  FORM_STATUS.ARCHIVED
]

/** 单次汇总最多读取的来源表数；支持同日多张，超过上限明确停止。 */
export const MAX_SUMMARY_FORMS = 500

/**
 * 某个时刻所在的**自然周**窗口（周一 00:00:00 ~ 周日 23:59:59）。
 * @param {Date} [date]
 * @returns {{ startDate: string, endDate: string, beginTime: string, endTime: string }}
 */
export function weekWindow(date = new Date()) {
  const current = date instanceof Date ? date : new Date(date)
  const safe = isNaN(current.getTime()) ? new Date() : current
  const startDate = weekKey(safe)
  const base = new Date(`${startDate}T00:00:00`)
  const endDate = isNaN(base.getTime())
    ? startDate
    : dayKey(new Date(base.getFullYear(), base.getMonth(), base.getDate() + 6))
  return {
    startDate,
    endDate,
    beginTime: `${startDate} 00:00:00`,
    endTime: `${endDate} 23:59:59`
  }
}

/** 行的 formId（后端可能叫 formId，也可能叫 id —— 两处都认，取不到返回 ''） */
export function readFormId(row) {
  if (!row || typeof row !== 'object') return ''
  const raw = row.formId !== undefined && row.formId !== null ? row.formId : row.id
  if (raw === undefined || raw === null || raw === '') return ''
  return String(raw).trim()
}

/** 该行是否是"已提交"的日检表（状态缺失时按已提交处理 —— 宁可多读一份，也别漏掉来源） */
export function isSubmittedRow(row) {
  const status = row && row.formStatus !== undefined && row.formStatus !== null
    ? String(row.formStatus).trim()
    : ''
  if (!status) return true
  return SUBMITTED_STATUSES.indexOf(status) !== -1
}

/**
 * 该行是否已「已确认」（上级已签收）。
 * ★ 状态缺失按**未确认**处理：一键填充只认明确已确认的表，
 *   宁可少填一份让用户核对，也不要把未审核的内容汇总进上报件。
 */
export function isConfirmedRow(row) {
  const status = row && row.formStatus !== undefined && row.formStatus !== null
    ? String(row.formStatus).trim()
    : ''
  return CONFIRMED_STATUSES.indexOf(status) !== -1
}

/** 行的提交人展示名（三级兜底，绝不返回空串 —— 列表里出现一行没有人名的记录最难解释） */
export function submitterNameOf(row) {
  const candidates = [
    row && row.submitUserName,
    row && row.createByName,
    row && row.submitByName,
    row && row.createUserName,
    row && row.nickName,
    row && row.userName,
    row && row.createBy
  ]
  for (let i = 0; i < candidates.length; i += 1) {
    const value = candidates[i]
    if (value !== undefined && value !== null && String(value).trim() !== '') {
      return String(value).trim()
    }
  }
  return '安全员'
}

function text(value) {
  return value === undefined || value === null ? '' : String(value).trim()
}

/**
 * 拉取「我下属在本周期已提交的表单」（通用版：日检表 / 周巡表 / 月调度表）。
 * @param {Object} [options] { formKey, beginTime, endTime, pageSize, pageNum, onlyConfirmed, allTime }
 *   onlyConfirmed = true 时只返回「已确认」的行（一键填充用）；
 *   allTime = true 时不带时间窗口（「查看巡检表」选「全部时间」）
 *   ★ formKey 现在按 isValidFormKey 放行三张表：第一责任人 / 管理员要能查下级的月调度表
 * @returns {Promise<{ rows: Array, total: number|null }>}
 */
export async function fetchSubordinateForms(options = {}) {
  // 认不出的表类型回落日检表（调用方已按权限挑过，这里只防脏值）
  const formKey = isValidFormKey(options.formKey) ? String(options.formKey).trim() : FORM_KEY.DAILY
  let window = weekWindow()
  if (options.allTime === true) window = {}
  else if (options.beginTime && options.endTime) {
    window = { beginTime: options.beginTime, endTime: options.endTime }
  }
  const pageSize = Number(options.pageSize) > 0 ? Number(options.pageSize) : 50
  const pageNum = Number(options.pageNum) > 0 ? Number(options.pageNum) : 1

  const params = { formKey, pageNum, pageSize }
  if (window.beginTime) params.beginTime = window.beginTime
  if (window.endTime) params.endTime = window.endTime

  const res = await getSubordinateInspectionForms(params, { silent: true })
  if (!res || !Array.isArray(res.rows)) throw new Error('日检表列表返回格式不完整')

  const filter = options.onlyConfirmed === true ? isConfirmedRow : isSubmittedRow
  const rawRows = Array.isArray(res && res.rows) ? res.rows : []
  return { rows: rawRows.filter(filter), total: res ? res.total : null, pageCount: rawRows.length }
}

/** 汇总必须翻完来源列表；读取失败时停止，不能拿部分数据冒充完整统计。 */
async function fetchAllSummaryDaily(options) {
  const rows = []
  const seen = new Set()
  let received = 0
  for (let pageNum = 1; ; pageNum += 1) {
    const res = await fetchSubordinateDaily({ ...options, pageNum, pageSize: 50 })
    received += res.pageCount
    for (const row of res.rows) {
      const id = readFormId(row)
      if (id && seen.has(id)) throw new Error('日检表分页记录重复，请刷新后重试')
      if (id) seen.add(id)
      rows.push(row)
    }
    const total = res.total == null ? null : Number(res.total)
    if (total !== null && Number.isFinite(total) && received >= total) return rows
    if (!res.pageCount) {
      if (total !== null && received < total) throw new Error('日检表分页数据不完整')
      return rows
    }
  }
}

/**
 * 拉取「下属本周已提交的日检表」（周巡表汇总的专用入口）。
 * @param {Object} [options] { beginTime, endTime, pageSize }
 * @returns {Promise<{ rows: Array, total: number|null }>}
 */
export function fetchSubordinateDaily(options = {}) {
  return fetchSubordinateForms({ ...options, formKey: FORM_KEY.DAILY })
}

/**
 * 逐份拉明细并解析成日检表模型。
 * @param {Array} rows
 * @param {Object} [options] { max }
 * @returns {Promise<{ items: Array<{ row: Object, model: Object }>, warnings: Array<string> }>}
 */
export async function loadDailyModels(rows, options = {}) {
  const list = Array.isArray(rows) ? rows.slice() : []
  const max = Number(options.max) > 0 ? Number(options.max) : Infinity
  const warnings = []

  if (Number.isFinite(max) && list.length > max) {
    warnings.push(`本周期共 ${list.length} 份日检表，本次只汇总前 ${max} 份，其余请手工核对。`)
  }

  const items = []
  const picked = Number.isFinite(max) ? list.slice(0, max) : list

  for (let i = 0; i < picked.length; i += 1) {
    const row = picked[i]
    const formId = readFormId(row)
    const who = submitterNameOf(row)
    const day = text(row && (row.periodStart || row.periodText)) || ''

    if (!formId) {
      warnings.push(`${who}${day ? `（${day}）` : ''}的日检表缺少主键，已跳过。`)
      continue
    }

    try {
      const detail = await getInspectionFormDetail(formId, { silent: true })
      let model = parseSafetyForm(FORM_KEY.DAILY, detail && detail.contentJson)
      if (!model && detail && Array.isArray(detail.scopePoints) && detail.scopePoints.length > 0) {
        model = createSafetyFormModel(FORM_KEY.DAILY)
      }
      if (!model) {
        warnings.push(`${who}${day ? `（${day}）` : ''}的日检表内容无法解析，已跳过。`)
        continue
      }
      applyScopeSnapshotToDailyModel(model, detail)
      items.push({ row, detail: detail || {}, model })
    } catch (error) {
      console.warn('[safety-daily-summary] 读取日检表失败:', formId, error)
      warnings.push(`${who}${day ? `（${day}）` : ''}的日检表读取失败，已跳过。`)
    }
  }

  return { items, warnings }
}

/* =====================================================================
 * 日检表 ← 各网格员的日检表（逐行合并）
 * ===================================================================== */

/**
 * 某个时刻所在的**自然日**窗口（00:00:00 ~ 23:59:59）。
 * @param {Date} [date]
 * @returns {{ startDate: string, endDate: string, beginTime: string, endTime: string }}
 */
export function dayWindow(date = new Date()) {
  const current = date instanceof Date ? date : new Date(date)
  const safe = isNaN(current.getTime()) ? new Date() : current
  const startDate = dayKey(safe)
  return {
    startDate,
    endDate: startDate,
    beginTime: `${startDate} 00:00:00`,
    endTime: `${startDate} 23:59:59`
  }
}

const MAX_LIVE_TASK_ENRICH = 20

function submitterBucketKey(row) {
  if (!row || typeof row !== 'object') return ''
  const uid = text(row.submitUserId || row.userId || row.createById || row.submitById || row.createUserId)
  if (uid) return 'uid:' + uid
  return 'name:' + submitterNameOf(row)
}

function extractSubordinateZeroReports(entries) {
  const list = (Array.isArray(entries) ? entries : []).slice().sort((a, b) => {
    const left = dailySubmissionTime(a)
    const right = dailySubmissionTime(b)
    if (left !== right) return right.localeCompare(left)
    return readFormId(b.row).localeCompare(readFormId(a.row))
  })

  const scannedCpIds = new Set()
  list.forEach(entry => {
    const rows = Array.isArray(entry && entry.model && entry.model.items) ? entry.model.items : []
    rows.forEach(item => {
      if (!item || typeof item !== 'object' || isTableRowEmpty(item)) return
      if (isUnscannedZeroRow(item) || isUnscannedPendingRow(item) || isZeroReportPlaceholderRow(item)) return
      const cpId = text(item.checkpointId)
      if (cpId) scannedCpIds.add(cpId)
    })
  })

  const seenSubmitters = new Set()
  const zeroIds = []
  const seenZeroIds = new Set()
  const zeroTimes = {}

  list.forEach(entry => {
    const bucketKey = submitterBucketKey(entry && entry.row)
    if (bucketKey) {
      if (seenSubmitters.has(bucketKey)) return
      seenSubmitters.add(bucketKey)
    }
    const model = (entry && entry.model) || {}
    const submitTime = dailySubmissionTime(entry)
    const modelTimes = model.zeroReportCheckpointTimes && typeof model.zeroReportCheckpointTimes === 'object'
      ? model.zeroReportCheckpointTimes
      : {}
    const modelFallbackTime = text(model.zeroReportTime) || submitTime

    const recordZeroCp = (rawId, rowTime) => {
      const cpId = text(rawId)
      if (!cpId || scannedCpIds.has(cpId) || seenZeroIds.has(cpId)) return
      seenZeroIds.add(cpId)
      zeroIds.push(cpId)
      const stamp = text(modelTimes[cpId]) || text(rowTime) || modelFallbackTime
      if (stamp) zeroTimes[cpId] = stamp
    }

    if (Array.isArray(model.zeroReportCheckpointIds)) {
      model.zeroReportCheckpointIds.forEach(id => recordZeroCp(id, ''))
    }
    const rows = Array.isArray(model.items) ? model.items : []
    rows.forEach(item => {
      if (!item || typeof item !== 'object' || !isUnscannedZeroRow(item)) return
      const rowStamp = [text(item.checkDate), text(item.checkTime)].filter(Boolean).join(' ') || text(item.handleTime)
      recordZeroCp(item.checkpointId, rowStamp)
    })
  })

  return { zeroReportCheckpointIds: zeroIds, zeroReportCheckpointTimes: zeroTimes }
}

function applyLiveRowToSubordinateRow(subRow, liveRow) {
  if (!subRow || !liveRow) return subRow
  const next = { ...subRow }
  if (liveRow.checkpointId && !next.checkpointId) next.checkpointId = liveRow.checkpointId
  if (liveRow.status) next.status = liveRow.status
  if (liveRow.noHazard === true) {
    next.noHazard = true
    next.level = ''
    next.problem = liveRow.problem || next.problem
    next.handle = liveRow.handle || next.handle
  } else {
    if (liveRow.problem) next.problem = liveRow.problem
    if (liveRow.level) next.level = liveRow.level
    if (liveRow.status === CHECK_RECORD_STATUS.UNPROCESSED || liveRow.status === CHECK_RECORD_STATUS.OVERDUE) {
      next.handle = ''
      next.handleTime = ''
    } else {
      if (liveRow.handle) next.handle = liveRow.handle
      if (liveRow.handleTime) next.handleTime = liveRow.handleTime
    }
  }
  if (liveRow.handler) next.handler = liveRow.handler
  return next
}

async function enrichSubordinateRowsWithLiveTasks(rows, options = {}) {
  const list = Array.isArray(rows) ? rows : []
  if (!list.length) return list

  const knownMap = new Map()
  if (Array.isArray(options.knownTaskRows)) {
    options.knownTaskRows.forEach(r => {
      const tid = text(r && (r.recordId || r.sourceRecordId))
      if (tid) knownMap.set(tid, r)
    })
  }

  if (options.enrichLiveTasks === true) {
    const detailFetcher = typeof options.fetchTaskDetail === 'function' ? options.fetchTaskDetail : getIssueDetail
    const toFetch = []
    const queued = new Set()
    for (let i = 0; i < list.length && toFetch.length < MAX_LIVE_TASK_ENRICH; i += 1) {
      const tid = text(list[i] && list[i].sourceRecordId)
      if (!tid || knownMap.has(tid) || queued.has(tid)) continue
      queued.add(tid)
      toFetch.push(tid)
    }
    if (toFetch.length && typeof detailFetcher === 'function') {
      await Promise.all(
        toFetch.map(tid =>
          Promise.resolve()
            .then(() => detailFetcher(tid, { silent: true }))
            .then(res => {
              const detail = res && res.data !== undefined ? res.data : res
              const built = buildCheckRow(detail)
              if (built) knownMap.set(tid, built)
            })
            .catch(() => {})
        )
      )
    }
  }

  if (!knownMap.size) return list
  return list.map(row => {
    const tid = text(row && row.sourceRecordId)
    if (!tid || !knownMap.has(tid)) return row
    return applyLiveRowToSubordinateRow(row, knownMap.get(tid))
  })
}

/**
 * 拉取「我下属（网格员）当天提交的日检表」，逐行合并成一份可填入本表的数据。
 *
 * 与周巡表/月调度表的汇总差异（重要）：
 *  · 那两张表是**指标汇总**（发现几项、整改几项），走 buildWeeklyMetrics 那套统计；
 *  · 日检表是**记录明细**，汇总语义是"把几个人的记录拼成一张表"，
 *    所以这里返回的是可直接追加到 `items` 的行数组，不做任何聚合计算。
 *
 * @param {Object} [options] { beginTime, endTime, max, allowPartial?, enrichLiveTasks?, knownTaskRows?, fetchTaskDetail? }
 * @returns {Promise<{ rows: Array, zeroReportCheckpointIds: Array<string>, zeroReportCheckpointTimes: Object, formCount: number, sourceCount: number, duplicates: number, warnings: Array<string> }>}
 */
export async function fetchDailySummaryFromSubordinates(options = {}) {
  const window = options.beginTime && options.endTime
    ? { beginTime: options.beginTime, endTime: options.endTime }
    : dayWindow()

  // ★ 只搬「日检表记录块里真实存在的列」，不能整行 Object.keys 复制。
  //   原因：下级那份表的行带 `recordId`（来源任务主键），复制过来会让本表把这一行
  //   当成**自动行** —— 界面上不可删除、下次拉检查记录时还会被当成"已不存在的任务"清掉。
  const dailyForm = getSafetyForm(FORM_KEY.DAILY)
  const itemsBlock = ((dailyForm && dailyForm.blocks) || [])
    .find(block => block.type === 'table' && block.key === 'items')
  const copyKeys = ((itemsBlock && itemsBlock.columns) || [])
    .map(col => col.key)
    .filter(key => key && key !== 'source')

  // 草稿不进汇总视野：未提交的表可能还在改，合并进来等于把半成品当结果
  const sourceRows = await fetchAllSummaryDaily({
    beginTime: window.beginTime,
    endTime: window.endTime
  })

  const loaded = await loadDailyModels(sourceRows, { max: options.max })
  if (loaded.warnings.length && options.allowPartial !== true) {
    throw new Error('部分日检表明细读取失败，请重试')
  }
  const warnings = (loaded.warnings || []).slice()
  const merged = []
  let duplicates = 0
  const sources = []

  // 兼容旧版网格员零报告（zeroReport === true 且 items 为空）：汇总前先补入 1 条「未填写」占位行
  const normalizedEntries = loaded.items.map(entry => {
    const rawItems = Array.isArray(entry.model && entry.model.items) ? entry.model.items : []
    const hasAnyRow = rawItems.some(row => row && typeof row === 'object' && !isTableRowEmpty(row))
    if (!hasAnyRow && entry.model && entry.model.zeroReport === true) {
      return {
        ...entry,
        model: {
          ...entry.model,
          items: [createZeroReportPlaceholderRow({ sourceRowId: `${readFormId(entry.row)}:zero` })]
        }
      }
    }
    return entry
  })

  const zeroMeta = extractSubordinateZeroReports(normalizedEntries)

  latestDailyRecords(normalizedEntries).forEach(entry => {
    const who = submitterNameOf(entry.row)
    if (sources.indexOf(who) === -1) sources.push(who)
    const list = Array.isArray(entry.model && entry.model.items) ? entry.model.items : []
    list.forEach((item, index) => {
      if (!item || typeof item !== 'object' || isTableRowEmpty(item)) return
      if (isUnscannedPendingRow(item)) return
      const row = {}
      copyKeys.forEach(key => {
        row[key] = text(item[key])
      })
      const cpId = text(item.checkpointId)
      if (cpId) row.checkpointId = cpId
      if (item.noHazard === true || isNoHazardCheckRow(item)) row.noHazard = true
      if (isUnscannedZeroRow(item)) row.unscannedZero = true
      if (isZeroReportPlaceholderRow(item)) row.zeroReportPlaceholder = true
      const taskId = dailyTaskId(item)
      if (taskId) row.sourceRecordId = taskId
      else row.sourceRowId = text(item.sourceRowId) || `${readFormId(entry.row)}:${index}`
      row.sourceSubmitTime = dailySubmissionTime(entry)
      row.sourceFormId = readFormId(entry.row)
      // 来源只写人名，不加前缀：列名已经说明了这一列是什么，值里再拼「网格员 ·」是同义重复
      row.source = who
      merged.push(row)
    })
  })

  const enrichedRows = await enrichSubordinateRowsWithLiveTasks(merged, options)

  const totalSourceRows = normalizedEntries.reduce(
    (count, entry) => count + ((entry.model && entry.model.items) || [])
      .filter(row => !isTableRowEmpty(row) && !isUnscannedPendingRow(row)).length,
    0
  )
  duplicates = Math.max(0, totalSourceRows - enrichedRows.length)

  if (!loaded.items.length) {
    warnings.push('当天暂无可汇总的网格员日检表（草稿不计入）。')
  }

  return {
    rows: sortDailyCheckRows(enrichedRows),
    zeroReportCheckpointIds: zeroMeta.zeroReportCheckpointIds,
    zeroReportCheckpointTimes: zeroMeta.zeroReportCheckpointTimes,
    formCount: loaded.items.length,
    sourceCount: sources.length,
    duplicates,
    warnings
  }
}

/**
 * 安全员日检表静默自动同步入口：拉取当日下属网格员已提交记录并对齐任务实时状态，异常时不阻断主流程。
 */
export async function fetchSubordinateDailySync(options = {}) {
  try {
    const res = await fetchDailySummaryFromSubordinates({
      ...options,
      allowPartial: true,
      enrichLiveTasks: options.enrichLiveTasks !== false
    })
    return {
      rows: Array.isArray(res && res.rows) ? res.rows : [],
      zeroReportCheckpointIds: Array.isArray(res && res.zeroReportCheckpointIds) ? res.zeroReportCheckpointIds : [],
      zeroReportCheckpointTimes: (res && res.zeroReportCheckpointTimes) || {},
      formCount: Number(res && res.formCount) || 0,
      error: false
    }
  } catch (error) {
    console.warn('[safety-daily-summary] 自动同步下级网格员记录失败:', error)
    return {
      rows: [],
      zeroReportCheckpointIds: [],
      zeroReportCheckpointTimes: {},
      formCount: 0,
      error: true
    }
  }
}


/** 单条检查记录是否计入周巡表隐患统计（严格排除扫码「无隐患」行与零报告「未填写」占位行） */
function isHazardRow(item) {
  return isEffectiveHazardRow(item)
}

/** 已完成（安全员审核通过、已入表） */
function isCompletedRow(item) {
  const status = normalizeCheckRecordStatus(item && item.status)
  return status === CHECK_RECORD_STATUS.COMPLETED
}

/** 该行处理完成的时间是否落在窗口内（只比日期部分，后端时间串格式不统一） */
function inWindow(value, window) {
  const day = text(value).slice(0, 10)
  if (!day) return false
  return day >= window.startDate && day <= window.endDate
}

/** 是否"当场整改"：完成日期 = 检查日期（同日处理完，业务上即当场整改） */
function isFixedOnSite(item) {
  if (!isCompletedRow(item)) return false
  const checkDate = text(item && item.checkDate).slice(0, 10)
  const handleDate = text(item && item.handleTime).slice(0, 10)
  return !!checkDate && checkDate === handleDate
}

/** 日检表记录状态 → 周巡表「销号情况」（周巡表用 ISSUE_STATUS 三档） */
function toIssueStatus(item) {
  if (isCompletedRow(item)) return ISSUE_STATUS.CLOSED
  const status = normalizeCheckRecordStatus(item && item.status)
  if (status === CHECK_RECORD_STATUS.REVIEWING) return ISSUE_STATUS.DOING
  if (status === CHECK_RECORD_STATUS.OVERDUE) return ISSUE_STATUS.DOING
  return ISSUE_STATUS.PENDING
}

/**
 * 汇总指标（键必须与 utils/safety-forms.js#WEEKLY_FORM 的 metrics 逐字一致）。
 * @param {Array<{ row, model }>} items
 * @param {Object} window weekWindow() 的返回
 * @returns {{ metrics: Object<string,string>, warnings: Array<string> }}
 */
export function buildWeeklyMetrics(items, window) {
  const list = latestDailyRecords(items)
  const warnings = []

  let foundTotal = 0
  let generalCount = 0
  let majorCount = 0
  let fixedOnSite = 0
  let reportedPending = 0
  let closedCount = 0
  let weekClosedCount = 0
  let unknownLevel = 0

  list.forEach(entry => {
    const rows = Array.isArray(entry && entry.model && entry.model.items) ? entry.model.items : []
    rows.forEach(item => {
      if (!isHazardRow(item)) return
      foundTotal += 1

      const level = normalizeHazardLevel(item.level)
      if (level === 'general' || level === 'relatively_major') generalCount += 1
      else if (level === 'major' || level === 'especially_major') majorCount += 1
      else unknownLevel += 1

      if (isFixedOnSite(item)) fixedOnSite += 1
      if (isCompletedRow(item)) {
        closedCount += 1
        if (inWindow(item.handleTime, window)) weekClosedCount += 1
      } else {
        reportedPending += 1
      }
    })
  })

  if (foundTotal && generalCount + majorCount < foundTotal) {
    warnings.push(
      `有 ${foundTotal - generalCount - majorCount} 条隐患未选隐患等级，因此"一般/重大"两项合计小于发现总数，请核对日检表。`
    )
  }
  if (unknownLevel && !generalCount && !majorCount) {
    warnings.push('日检表的隐患等级普遍未填写，"其中：一般 / 重大"无法自动分类，请手工核对。')
  }

  // ★ 上周未完成整改**算不出来**：跨周数据不在本周窗口内。
  //   这里刻意写 ''（不写 0）—— 写成 0 会让用户以为"上周一条都没欠着"，
  //   而事实是"没查"。未知 ≠ 0，与本项目既有铁律一致。

  return {
    metrics: {
      foundTotal: String(foundTotal),
      generalCount: String(generalCount),
      majorCount: String(majorCount),
      fixedOnSite: String(fixedOnSite),
      reportedPending: String(reportedPending),
      closedCount: String(closedCount),
      weekClosedCount: String(weekClosedCount),
      lastWeekPending: ''
    },
    warnings
  }
}

/**
 * 汇总问题清单（周巡表 issues 块的列）。
 * @returns {Array<Object>} 行对象（键与 issues 块 column.key 一致）
 */
export function buildWeeklyIssues(items, options = {}) {
  const list = latestDailyRecords(items)
  const limit = Number(options.limit) > 0 ? Number(options.limit) : Infinity
  const issues = []

  list.forEach(entry => {
    const model = (entry && entry.model) || {}
    const rows = Array.isArray(model.items) ? model.items : []
    rows.forEach(item => {
      if (!isHazardRow(item)) return
      if (issues.length >= limit) return
      const level = normalizeHazardLevel(item.level)
      issues.push({
        point: text(item.point),
        problem: text(item.problem),
        // ★ 等级识别不出时留空（不默认成"一般"）：这是要送上级看的报告，
        //   给一个猜出来的等级比空着更糟 —— 空着用户会去补，猜错没人发现。
        level: level || '',
        rectify: '',
        // 责任人只认日检表里真的填了的那一列；不拿提交人顶替（整改责任人 ≠ 检查人）
        owner: text(item.handler),
        closed: toIssueStatus(item)
      })
    })
  })

  return issues
}

/**
 * 可自动带出的表头/说明字段（第一部分「本人调度和检查情况」）。
 * @returns {Object<string,string>} 只含需要写入的键
 */
export function buildWeeklyFields(items) {
  const list = Array.isArray(items) ? items : []
  const people = []
  const places = []

  list.forEach(entry => {
    const who = submitterNameOf(entry && entry.row)
    if (who && people.indexOf(who) === -1) people.push(who)

    const rows = Array.isArray(entry && entry.model && entry.model.items) ? entry.model.items : []
    rows.forEach(item => {
      if (isZeroReportPlaceholderRow(item)) return
      const point = text(item && item.point)
      if (!point || point === ZERO_REPORT_UNFILLED_TEXT || places.indexOf(point) !== -1) return
      if (places.length < 4) places.push(point)
    })
  })

  const fields = {}
  if (people.length) fields.participants = people.join('、')
  if (places.length) fields.checkScope = `${places.join('、')}${places.length >= 4 ? ' 等' : ''}`
  return fields
}

/**
 * 一次性拿到周巡表可用的汇总结果（与后端 aggregate 返回**同构**，便于复用 applyAggregate）。
 * ★ 只消费「已确认」的日检表：未确认的表内容还没被上级签收，不能汇总进上报件。
 * @param {Object} [options] { beginTime, endTime }
 */
export async function fetchWeeklySummaryFromSubordinates(options = {}) {
  const window = options.beginTime && options.endTime
    ? {
        ...weekWindow(),
        // 周期边界跟随传入的窗口（用户可能手改了报告周期），否则"本周整改销号"仍按当前自然周算
        startDate: String(options.beginTime).slice(0, 10),
        endDate: String(options.endTime).slice(0, 10),
        beginTime: options.beginTime,
        endTime: options.endTime
      }
    : weekWindow()

  const rows = await fetchAllSummaryDaily({ ...window, onlyConfirmed: true })
  const loaded = await loadDailyModels(rows)
  if (loaded.warnings.length) throw new Error('部分日检表明细读取失败，请重试')
  const { metrics, warnings: metricWarnings } = buildWeeklyMetrics(loaded.items, window)

  const warnings = loaded.warnings.concat(metricWarnings)
  if (!loaded.items.length) {
    warnings.unshift(
      `本周期（${window.startDate} 至 ${window.endDate}）没有已确认的日检表，指标与清单均为空，请手工填写。`
    )
  }

  // ★ 未确认份数：提交周巡表前必须让填表人知道"还有几份没算进来"。
  //   汇总只消费已确认的表（这是对的取向），但只给一句 warning 不足以阻止
  //   用户交出一份系统性偏小的周报 —— 数字要能被看见，才谈得上二次确认。
  const pendingCount = await countPendingDaily(window)

  return {
    metrics,
    issues: buildWeeklyIssues(loaded.items),
    fields: buildWeeklyFields(loaded.items),
    sourceCount: loaded.items.length,
    pendingCount,
    warnings
  }
}

/**
 * 本周期内「已提交但未确认」的日检表份数（formStatus='1'）。
 * 失败一律返回 0：这是提示用的辅助数字，不能因为它让整个一键填充失败。
 * @param {Object} window weekWindow() 形状的时间窗
 * @returns {Promise<number>}
 */
async function countPendingDaily(window) {
  try {
    const { rows } = await fetchSubordinateDaily({ ...window, onlyConfirmed: false })
    return (Array.isArray(rows) ? rows : []).filter(row => {
      const status = row && row.formStatus !== undefined && row.formStatus !== null
        ? String(row.formStatus).trim()
        : ''
      return status === FORM_STATUS.SUBMITTED
    }).length
  } catch (error) {
    console.warn('[safety-daily-summary] 统计未确认日检表份数失败（忽略）:', error)
    return 0
  }
}

/**
 * 某时刻所在**自然月**的窗口（1 日 00:00:00 ~ 月末 23:59:59）。
 * @param {Date} [date]
 */
export function monthWindow(date = new Date()) {
  const current = date instanceof Date ? date : new Date(date)
  const safe = isNaN(current.getTime()) ? new Date() : current
  const startDate = dayKey(new Date(safe.getFullYear(), safe.getMonth(), 1))
  const endDate = dayKey(new Date(safe.getFullYear(), safe.getMonth() + 1, 0))
  return {
    startDate,
    endDate,
    beginTime: `${startDate} 00:00:00`,
    endTime: `${endDate} 23:59:59`
  }
}

/** 周巡表模型里的一个数字字段（空值 / 非数字返回 null —— Number('') 是 0，不能直接判） */
function numOf(model, key) {
  const raw = model ? model[key] : ''
  const str = raw === undefined || raw === null ? '' : String(raw).trim()
  if (!str) return null
  const value = Number(str)
  return Number.isFinite(value) ? value : null
}

/**
 * 把本月**已确认**的周巡表收成月调度表的输入。
 * @param {Object} [options] { beginTime, endTime }
 * @returns {Promise<{ fields: Object, texts: Object, sourceCount: number, warnings: Array<string> }>}
 */
export async function fetchMonthlySummaryFromSubordinates(options = {}) {
  const window = options.beginTime && options.endTime
    ? { ...monthWindow(), beginTime: options.beginTime, endTime: options.endTime }
    : monthWindow()

  const { rows } = await fetchSubordinateForms({
    formKey: FORM_KEY.WEEKLY,
    beginTime: window.beginTime,
    endTime: window.endTime,
    onlyConfirmed: true
  })

  const warnings = []
  const loaded = []

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i]
    const formId = readFormId(row)
    if (!formId) {
      warnings.push(`${submitterNameOf(row)}的周巡表缺少主键，已跳过。`)
      continue
    }
    try {
      const detail = await getInspectionFormDetail(formId, { silent: true })
      const model = parseSafetyForm(FORM_KEY.WEEKLY, detail && detail.contentJson)
      if (!model) {
        warnings.push(`${submitterNameOf(row)}的周巡表内容无法解析，已跳过。`)
        continue
      }
      loaded.push({ row, model })
    } catch (error) {
      console.warn('[safety-daily-summary] 读取周巡表失败:', formId, error)
      warnings.push(`${submitterNameOf(row)}的周巡表读取失败，已跳过。`)
    }
  }

  if (!loaded.length) {
    warnings.unshift(
      `本月（${window.startDate} 至 ${window.endDate}）没有已确认的周巡表，会议纪要需手工填写。`
    )
    return { fields: {}, texts: {}, sourceCount: 0, warnings }
  }

  const people = []
  const lines = []
  let foundTotal = 0
  let closedTotal = 0
  let unknown = 0

  loaded.forEach((entry, index) => {
    const model = entry.model || {}
    const period = [text(model.reportStart), text(model.reportEnd)].filter(Boolean).join(' ~ ')
    const found = numOf(model, 'foundTotal')
    const closed = numOf(model, 'closedCount')
    if (found !== null) foundTotal += found
    else unknown += 1
    if (closed !== null) closedTotal += closed

    const who = [text(model.organizer), text(model.participants)]
      .filter(Boolean)
      .join('、')
    who.split(/[、,，]/).forEach(name => {
      const value = name.trim()
      if (value && people.indexOf(value) === -1) people.push(value)
    })

    const parts = [`第 ${index + 1} 周${period ? `（${period}）` : ''}`]
    if (found !== null) parts.push(`发现隐患 ${found} 项`)
    if (closed !== null) parts.push(`整改销号 ${closed} 项`)
    if (text(model.analysis)) parts.push(`分析：${text(model.analysis)}`)
    lines.push(parts.join('，'))
  })

  const fields = {}
  if (people.length) fields.attendees = people.join('、')

  const summary = [
    `本月共汇总已确认周巡表 ${loaded.length} 份。`,
    foundTotal ? `累计发现隐患 ${foundTotal} 项，已整改销号 ${closedTotal} 项。` : '',
    unknown ? `有 ${unknown} 份周巡表未填隐患总数，合计值偏小，请手工核对。` : '',
    lines.join('\n')
  ]
    .filter(Boolean)
    .join('\n')

  return {
    fields,
    texts: { secSituation: summary },
    sourceCount: loaded.length,
    warnings
  }
}
