/** 安全检查全流程 —— 三张表模型 ⇄ contentJson（唯一真源的序列化层） */

import {
  getSafetyForm,
  createSafetyFormModel,
  createZeroReportPlaceholderRow,
  hasCompletedDailySafetyCheck,
  isEffectiveHazardRow,
  isOwnZeroReportPlaceholderRow,
  isTableRowEmpty,
  normalizeIssueStatus,
  normalizeCheckRecordStatus,
  getCheckRecordStatusLabel,
  getIssueStatusLabel,
  parseZeroReportDateTime,
  sortDailyCheckRows,
  ISSUE_STATUS,
  ZERO_REPORT_UNFILLED_TEXT
} from '@/utils/safety-forms'

/** contentJson 的结构版本号。便于将来 schema 演进时后端识别，不影响 issues */
export const CONTENT_JSON_VERSION = 1

/** 派生隐患的来源块标识（后端对账时用它区分"隐患从哪张表来的"） */
export const ISSUE_SOURCE = {
  /** 日检表「需上报及待办隐患登记表」 */
  HAZARDS: 'hazards',
  /** 日检表「巡查记录」 */
  ITEMS: 'items',
  /** 周巡表「本周检查发现问题清单」 */
  ISSUES: 'issues'
}

/** 是否计入后端闭环统计。 */
export const ITEMS_HAZARD_TRACKED = true

/** 统一元素形态的键（顺序即输出顺序）。每个元素**一定**包含全部键，缺的给 '' */
const ISSUE_FIELDS = ['point', 'problem', 'level', 'rectify', 'owner', 'closed']

/** 进 contentJson 时必须**剔除**的键 —— 它们是本地/流程元信息，不是表格内容。 */
const MANAGEMENT_KEYS = [
  'version',
  'formStatus',
  'clientSubmissionContent',
  'removedRecordIds',
  'scopeConfigured',
  'scopePoints',
  'scopeSummary',
  '_hasZeroReportCheckpointIds',
  '_syncedSubordinateZeroIds'
]

/** 空串安全取值 */
function text(value) {
  return value === undefined || value === null ? '' : String(value).trim()
}

/** 统一元素骨架：先铺满空字段，再由各来源填值 —— 保证每个元素形状完全一致 */
function emptyIssue() {
  const issue = {}
  ISSUE_FIELDS.forEach(key => {
    issue[key] = ''
  })
  return issue
}

/** 处置状态归一（返回码值 + 是否识别失败）。 */
function readStatus(raw) {
  const value = text(raw)
  if (!value) return { code: '', unrecognized: false }
  const code = normalizeIssueStatus(value)
  if (code) return { code, unrecognized: false }
  return { code: ISSUE_STATUS.PENDING, unrecognized: true }
}

/**
 * 抽出规范化隐患数组（派生视图）。
 * @returns {Array<Object>} 隐患数组（可能为空数组）
 */
export function collectIssues(formKey, model) {
  return collectIssueReport(formKey, model).issues
}

/**
 * 同 collectIssues，但额外给出 warnings 计数。
 * @returns {{ issues: Array<Object>, warnings: number }}
 */
export function collectIssueReport(formKey, model) {
  const form = getSafetyForm(formKey)
  const empty = { issues: [], warnings: 0 }
  if (!form || !model || typeof model !== 'object') return empty

  if (form.key === 'monthly') return empty

  const warnings = { count: 0 }
  const issues = []

  if (form.key === 'daily') {
    const itemRows = (Array.isArray(model.items) ? model.items : []).filter(row => isEffectiveHazardRow(row))
    itemRows.forEach(row => {
      issues.push({
        point: text(row.point),
        problem: text(row.problem),
        level: text(row.level),
        // 处理（整改）情况：来自任务办理时填写的整改措施（safety_issue.issue_sol）
        rectify: text(row.handle),
        owner: text(row.handler),
        closed: getCheckRecordStatusLabel(row.status),
        // ★ 与 /issue 的 issueStatus 同码同义（见 safety-forms.js#CHECK_RECORD_STATUS），
        //   认不出时按未整改计 —— 与 readStatus 的"不猜成已闭环"同一取向。
        issueStatus: normalizeCheckRecordStatus(row.status) || ISSUE_STATUS.PENDING,
        source: ISSUE_SOURCE.ITEMS,
        tracked: ITEMS_HAZARD_TRACKED,
        // 台账行自带的时间戳，后端对账时可直接用（不必再回查任务）
        checkDate: text(row.checkDate),
        checkTime: text(row.checkTime),
        handleTime: text(row.handleTime),
        recordId: text(row.sourceRecordId || row.recordId)
      })
    })

    const hazardRows = (Array.isArray(model.hazards) ? model.hazards : [])
      .filter(row => !isTableRowEmpty(row))
    hazardRows.forEach(row => {
      const status = readStatus(row.recheck)
      if (status.unrecognized) warnings.count += 1
      issues.push({
        point: '',
        problem: text(row.desc),
        level: text(row.level),
        rectify: text(row.rectify),
        // 该块没有责任人列（责任信息混在自由文本 rectify 里），故落"上报时间及对象"
        owner: text(row.reportTo),
        // 可读文字（识别不出则原样透出原始文字，见"不猜"）
        closed: getIssueStatusLabel(row.recheck),
        issueStatus: status.code || ISSUE_STATUS.PENDING,
        source: ISSUE_SOURCE.HAZARDS,
        tracked: true
      })
    })

    return { issues, warnings: warnings.count }
  }

  // weekly：表格块 key 就叫 issues，逐行补齐派生字段即可 ——
  // 不另造数组，避免同名键互相覆盖。
  const weeklyRows = (Array.isArray(model.issues) ? model.issues : []).filter(row => !isTableRowEmpty(row))
  weeklyRows.forEach(row => {
    const status = readStatus(row.closed)
    if (status.unrecognized) warnings.count += 1
    const issue = emptyIssue()
    ISSUE_FIELDS.forEach(key => {
      issue[key] = text(row[key])
    })
    issue.closed = getIssueStatusLabel(row.closed)
    issue.issueStatus = status.code || ISSUE_STATUS.PENDING
    issue.source = ISSUE_SOURCE.ISSUES
    issue.tracked = true
    issues.push(issue)
  })

  return { issues, warnings: warnings.count }
}

/** 该表的 schema 里是否有一个**名为 issues 的表格块**（周巡表才有） */
function hasIssuesTableBlock(form) {
  return (form.blocks || []).some(block => block.type === 'table' && block.key === 'issues')
}

/** 周巡表专用：把派生字段并进表格行，并**保留空行**。 */
function mergeIssueFieldsIntoTable(sourceRows, derived) {
  const rows = Array.isArray(sourceRows) ? sourceRows : []
  let cursor = 0
  return rows.map(row => {
    if (isTableRowEmpty(row)) return { ...row }
    const issue = derived[cursor] || {}
    cursor += 1
    return {
      ...row,
      issueStatus: issue.issueStatus,
      source: issue.source,
      tracked: issue.tracked
    }
  })
}

function resolveSerializedDailyItems(model) {
  const current = Array.isArray(model && model.items) ? model.items : []
  const withoutOwnPlaceholder = current.filter(row => !isOwnZeroReportPlaceholderRow(row))
  if (model && model.scopeConfigured === true) {
    return sortDailyCheckRows(withoutOwnPlaceholder)
  }
  const hasSubstantive = withoutOwnPlaceholder.some(row => !isTableRowEmpty(row))
  if (model && model.zeroReport === true && !hasSubstantive && !hasCompletedDailySafetyCheck(model)) {
    const existingOwn = current.find(row => isOwnZeroReportPlaceholderRow(row))
    if (existingOwn) return [existingOwn]
    const parsedTime = parseZeroReportDateTime(model.zeroReportTime)
    const overrides = parsedTime.date
      ? {
          checkDate: parsedTime.date,
          checkTime: parsedTime.time || ZERO_REPORT_UNFILLED_TEXT,
          handleTime: parsedTime.full || parsedTime.date
        }
      : {}
    return [createZeroReportPlaceholderRow(overrides)]
  }
  return sortDailyCheckRows(withoutOwnPlaceholder)
}

/**
 * 模型 → contentJson 字符串。
 * @param {string} formKey daily | weekly | monthly
 * @param {Object} model   createSafetyFormModel() 的结果（可含 formId / formStatus）
 * @returns {string} JSON 字符串；无法序列化时返回 ''
 */
export function serializeSafetyForm(formKey, model) {
  const form = getSafetyForm(formKey)
  if (!form || !model || typeof model !== 'object') return ''

  const report = collectIssueReport(form.key, model)

  // 先放元信息，再按模型自身顺序铺开字段
  const payload = {
    version: CONTENT_JSON_VERSION,
    formKey: text(model.formKey) || form.key,
    updatedAt: text(model.updatedAt)
  }

  Object.keys(model).forEach(key => {
    // formKey / updatedAt / issues 在上面或下面单独写，避免被覆盖
    if (key === 'formKey' || key === 'updatedAt' || key === 'issues') return
    if (MANAGEMENT_KEYS.indexOf(key) !== -1) return
    payload[key] = model[key]
  })

  if (form.key === 'daily') {
    payload.items = resolveSerializedDailyItems(model)
    if (payload.zeroReport === true && hasCompletedDailySafetyCheck(model)) {
      payload.zeroReport = false
    }
  }

  // 周巡表的 model.issues 就是表格行（上面已被跳过）。派生数组**不能**直接顶上去：
  // 它会丢掉空行，进而把回显的表格行数改短（详见 mergeIssueFieldsIntoTable 的注释）。
  payload.issues = hasIssuesTableBlock(form)
    ? mergeIssueFieldsIntoTable(model.issues, report.issues)
    : report.issues

  try {
    return JSON.stringify(payload)
  } catch (error) {
    console.error('[inspection-serialize] contentJson 序列化失败:', error)
    return ''
  }
}

/** 派生视图的键：parse 时必须剥掉，不能并进模型。 */
const DERIVED_KEYS = ['version']

/**
 * @param {string} formKey
 * @param {string|Object} raw contentJson（字符串，或已是对象的兼容形态）
 * @returns {Object|null} 模型；无法解析时 null
 */
export function parseSafetyForm(formKey, raw) {
  const form = getSafetyForm(formKey)
  if (!form) return null
  if (raw === undefined || raw === null) return null

  let parsed = raw
  if (typeof raw === 'string') {
    const source = raw.trim()
    if (!source) return null
    try {
      parsed = JSON.parse(source)
    } catch (error) {
      console.warn('[inspection-serialize] contentJson 不是合法 JSON:', error)
      return null
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null

  const skeleton = createSafetyFormModel(form.key)
  const hasIssuesBlock = hasIssuesTableBlock(form)

  Object.keys(parsed).forEach(key => {
    if (DERIVED_KEYS.indexOf(key) !== -1) return
    if (key === 'issues' && !hasIssuesBlock) return
    skeleton[key] = parsed[key]
  })

  if (form.key === 'daily' && Object.prototype.hasOwnProperty.call(parsed, 'zeroReportCheckpointIds')) {
    skeleton.zeroReportCheckpointIds = Array.isArray(parsed.zeroReportCheckpointIds)
      ? parsed.zeroReportCheckpointIds
      : []
    skeleton._hasZeroReportCheckpointIds = true
  }

  if (form.key === 'daily' && Array.isArray(skeleton.items) && skeleton.items.length > 1) {
    skeleton.items = sortDailyCheckRows(skeleton.items)
  }

  return skeleton
}
