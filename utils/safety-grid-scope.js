/**
 * 固定检查范围（grid-scope）与四态日检表数据转换层（唯一真源）。
 *
 * 职责：
 *   1) 归一后端 `GET /safety/grid-scope/today-checklist` 与用户主动勾选的 `zeroReportCheckpointIds`，
 *      产出负责检查点的四态：`SCANNED_HAZARD` / `SCANNED_SAFE` / `UNSCANNED_ZERO` / `UNSCANNED_PENDING`；
 *   2) 将固定检查点列表按后端顺序转换为日检表 9/10 列台账行（含同点多条隐患 `issues[]` 展开）；
 *   3) 合并固定检查点之外通过「＋ 安全检查」新增的额外任务行，去重且保持固定点位顺序不变；
 *   4) 为实时编辑、草稿恢复、历史详情及周巡表汇总统一应用检查范围与零报告点位选择。
 */

import { formatCheckpointAddress } from '@/utils/checkpoint-normalizer'
import { formatDateTime, pickValue } from '@/utils/task-list'
import { formatAssigneeNames } from '@/utils/task-assignees'
import { filterExcludedCheckRows, isAutoRow, splitDateTime } from '@/utils/safety-check-rows'
import {
  CHECK_RECORD_STATUS,
  NO_HAZARD_TEXT,
  PENDING_SCOPE_TEXT,
  ZERO_REPORT_SCOPE_TEXT,
  currentZeroReportTimestamp,
  hasCompletedDailySafetyCheck,
  hasDailyFormHazards,
  isEffectiveHazardRow,
  isFixedScopeRow,
  isOwnZeroReportPlaceholderRow,
  isTableRowEmpty,
  isUnscannedPendingRow,
  isUnscannedZeroRow,
  isZeroReportPlaceholderRow,
  normalizeCheckRecordStatus,
  normalizeHazardLevel,
  sortDailyCheckRows
} from '@/utils/safety-forms'

/** 从日检表负责检查点点击「安全检查」跳往 `publishtask` 时的本地启动载荷存储键 */
export const PUBLISH_TASK_CHECKPOINT_PREFILL_KEY = 'publish_task_startup_checkpoint'

/** 负责检查点四态枚举 */
export const SCOPE_CHECK_MODE = Object.freeze({
  HAZARD: 'SCANNED_HAZARD',
  SAFE: 'SCANNED_SAFE',
  ZERO: 'UNSCANNED_ZERO',
  PENDING: 'UNSCANNED_PENDING'
})

function cleanText(value) {
  if (value === undefined || value === null) return ''
  const str = String(value).trim()
  return (str === 'null' || str === 'undefined') ? '' : str
}

/**
 * 将前端表单身份转换为后端 `grid-scope` 接口识别的 `roleKey`：
 *   - network_inspector / school_grid_member / grid_member → 'grid_member'
 *   - safety_officer / school_safety_officer → 'safety_officer'
 */
export function normalizeScopeRoleKey(roleKey) {
  const raw = cleanText(roleKey).toLowerCase().replace(/^role_/, '')
  if (!raw) return ''
  if (raw === 'network_inspector' || raw === 'grid_member' || raw === 'school_grid_member') {
    return 'grid_member'
  }
  if (raw === 'safety_officer' || raw === 'school_safety_officer') {
    return 'safety_officer'
  }
  return raw
}

/** 当前表单视角是否为安全员（决定是否在台账与卡片展示所属网格员 `assignedUserName`） */
export function isSafetyOfficerScopeRole(roleKey) {
  return normalizeScopeRoleKey(roleKey) === 'safety_officer'
}

/** 判断单个点位在服务端是否已完成当日现场安全检查（有隐患或无隐患） */
export function isScopePointScanned(item) {
  if (!item || typeof item !== 'object') return false
  const rawMode = cleanText(item.checkMode).toUpperCase()
  if (rawMode === 'SCANNED_HAZARD' || rawMode === 'SCANNED_SAFE') return true
  if (item.hasHazard === true || item.scanned === true) return true
  if (Array.isArray(item.issues) && item.issues.length > 0) return true
  return false
}

/** 读取检查点对象的唯一主键（兼容 checkpointId / pointId / id） */
export function resolveScopeCheckpointId(item) {
  if (!item || typeof item !== 'object') return ''
  return cleanText(pickValue(item.checkpointId, item.pointId, item.id))
}

/**
 * 提取当前负责检查点清单中所有未完成现场安全检查（可自动设为零报告）的检查点 ID 列表。
 * @param {Array<Object>} points
 * @returns {Array<string>}
 */
export function collectUnscannedScopeCheckpointIds(points) {
  const list = Array.isArray(points) ? points : []
  const seen = new Set()
  const ids = []
  for (let i = 0; i < list.length; i += 1) {
    const pt = list[i]
    if (!pt || typeof pt !== 'object') continue
    if (isScopePointScanned(pt)) continue
    const cpId = resolveScopeCheckpointId(pt)
    if (!cpId || seen.has(cpId)) continue
    seen.add(cpId)
    ids.push(cpId)
  }
  return ids
}

function toIdSet(ids) {
  if (!ids) return null
  if (ids instanceof Set) return ids
  if (!Array.isArray(ids)) return null
  const set = new Set()
  for (let i = 0; i < ids.length; i += 1) {
    const id = cleanText(ids[i])
    if (id) set.add(id)
  }
  return set
}

/**
 * 清洗并自愈用户已选的零报告检查点 ID 列表：
 *   - 去空、去重；
 *   - 当传入当前负责检查点清单 `points` 时，自动剔除不在清单内或已完成现场安全检查（`scanned === true`）的点位。
 * @param {Array<string>|Set<string>} rawIds
 * @param {Array<Object>|null} [points]
 * @returns {Array<string>}
 */
/**
 * 归一化并补齐各零报告检查点的点击时间映射 `{ [checkpointId]: 'YYYY-MM-DD HH:mm:ss' }`：
 *   - 已勾选的检查点若已有历史点击时间则保留原时间，新勾选的检查点自动写入 `fallbackTime`；
 *   - 已取消零报告或已转为现场检查的检查点自动剔除。
 */
export function sanitizeZeroReportCheckpointTimes(rawTimes, zeroIds, fallbackTime = '') {
  const ids = Array.isArray(zeroIds) ? zeroIds : []
  if (!ids.length) return {}
  const src = rawTimes && typeof rawTimes === 'object' && !Array.isArray(rawTimes) ? rawTimes : {}
  const defaultStamp = formatDateTime(fallbackTime) || cleanText(fallbackTime) || currentZeroReportTimestamp()
  const map = {}
  for (let i = 0; i < ids.length; i += 1) {
    const id = cleanText(ids[i])
    if (!id) continue
    const prev = cleanText(src[id])
    map[id] = (prev ? (formatDateTime(prev) || prev) : '') || defaultStamp
  }
  return map
}

export function sanitizeZeroReportCheckpointIds(rawIds, points = null) {
  const source = rawIds instanceof Set
    ? Array.from(rawIds)
    : (Array.isArray(rawIds) ? rawIds : [])
  let eligible = null
  if (Array.isArray(points)) {
    eligible = new Set()
    for (let i = 0; i < points.length; i += 1) {
      const pt = points[i]
      if (!pt || typeof pt !== 'object') continue
      if (isScopePointScanned(pt)) continue
      const cpId = resolveScopeCheckpointId(pt)
      if (cpId) eligible.add(cpId)
    }
  }
  const seen = new Set()
  const result = []
  for (let i = 0; i < source.length; i += 1) {
    const id = cleanText(source[i])
    if (!id || seen.has(id)) continue
    if (eligible && !eligible.has(id)) continue
    seen.add(id)
    result.push(id)
  }
  return result
}

/**
 * 归一单个固定检查点的当日四态：
 *   - 已现场检查有隐患 → `SCANNED_HAZARD`
 *   - 已现场检查无隐患 → `SCANNED_SAFE`
 *   - 未现场检查且用户勾选进 `zeroReportCheckpointIds`（或历史快照回退）→ `UNSCANNED_ZERO`
 *   - 未现场检查且尚未勾选零报告 → `UNSCANNED_PENDING`
 */
export function normalizeScopeCheckMode(item, options = {}) {
  if (!item || typeof item !== 'object') return SCOPE_CHECK_MODE.PENDING
  const rawMode = cleanText(item.checkMode).toUpperCase()
  if (rawMode === 'SCANNED_HAZARD' || item.hasHazard === true) {
    return SCOPE_CHECK_MODE.HAZARD
  }
  if (Array.isArray(item.issues) && item.issues.length > 0) {
    return SCOPE_CHECK_MODE.HAZARD
  }
  if (rawMode === 'SCANNED_SAFE' || (item.scanned === true && item.hasHazard !== true)) {
    return SCOPE_CHECK_MODE.SAFE
  }

  const opts = options && typeof options === 'object' ? options : {}
  const zeroSet = toIdSet(opts.zeroReportCheckpointIds)
  const cpId = resolveScopeCheckpointId(item)
  if (zeroSet !== null) {
    if (cpId) {
      return zeroSet.has(cpId) ? SCOPE_CHECK_MODE.ZERO : SCOPE_CHECK_MODE.PENDING
    }
    if (opts.defaultUnscannedZero === true) {
      return SCOPE_CHECK_MODE.ZERO
    }
    return SCOPE_CHECK_MODE.PENDING
  }
  if (typeof item.zeroReported === 'boolean') {
    return item.zeroReported ? SCOPE_CHECK_MODE.ZERO : SCOPE_CHECK_MODE.PENDING
  }
  if (opts.defaultUnscannedZero === true) {
    return SCOPE_CHECK_MODE.ZERO
  }
  return SCOPE_CHECK_MODE.PENDING
}

/** 格式化固定检查点的标准展示名称（单位名称·所属楼宇·房间号，兜底点位名称） */
export function formatScopePointName(item) {
  if (!item || typeof item !== 'object') return ''
  const pointName = cleanText(pickValue(item.pointName, item.checkpointName, item.name))
  const formatted = formatCheckpointAddress({
    unitName: cleanText(item.unitName),
    deptName: cleanText(item.deptName),
    buildingName: cleanText(pickValue(item.buildingName, item.bcName, item.bCName)),
    roomNum: cleanText(item.roomNum),
    checkpointName: pointName
  })
  return formatted || pointName
}

function resolvePointOwnerNames(item) {
  if (!item || typeof item !== 'object') return ''
  const fromList = Array.isArray(item.responsibleUsers) && item.responsibleUsers.length
    ? formatAssigneeNames(item.responsibleUsers)
    : ''
  return cleanText(pickValue(fromList, item.responsibleName, item.chargePersonName, item.responsibleUserName))
}

function normalizeScopeIssueItem(issue, parentPoint) {
  const src = issue && typeof issue === 'object' ? issue : {}
  const parent = parentPoint && typeof parentPoint === 'object' ? parentPoint : {}
  const issueId = cleanText(pickValue(src.issueId, src.taskId))
  const discoverTime = formatDateTime(pickValue(src.discoverTime, src.scanTime, src.createTime, parent.scanTime))
  const handleTime = formatDateTime(pickValue(
    src.verifyTime,
    src.handleTime,
    src.replyTime,
    src.finishTime,
    src.completeTime,
    src.updateTime
  ))
  const rawLevel = cleanText(pickValue(src.issueLevel, src.issueLevelDesc, parent.issueLevel, parent.issueLevelDesc))
  const levelKey = rawLevel ? (normalizeHazardLevel(rawLevel) || rawLevel) : ''
  const status = normalizeCheckRecordStatus(pickValue(src.issueStatus, parent.issueStatus, '0'))
    || CHECK_RECORD_STATUS.UNPROCESSED
  const assignees = Array.isArray(src.assignees) ? src.assignees : []
  const assigneeNames = cleanText(pickValue(formatAssigneeNames(src), src.assigneeNames, src.chargePersonName))
  const actualReply = cleanText(pickValue(
    src.handleRemark,
    src.replyText,
    src.replyContent,
    src.finishDesc,
    src.finishRemark,
    src.handleNote,
    src.rectify
  ))
  return {
    issueId,
    issueDesc: cleanText(pickValue(src.issueDesc, src.resultText, src.description)),
    issueCategory: cleanText(src.issueCategory),
    issueLevel: rawLevel,
    issueLevelDesc: cleanText(src.issueLevelDesc),
    levelKey,
    issueStatus: status,
    handleRemark: cleanText(pickValue(actualReply, src.issueSol)),
    handleTime,
    discoverTime,
    assignees,
    assigneeUserIds: Array.isArray(src.assigneeUserIds) ? src.assigneeUserIds.map(id => cleanText(id)).filter(Boolean) : [],
    assigneeNames,
    handleUserId: cleanText(src.handleUserId),
    handleUserName: cleanText(pickValue(src.handleUserName, src.replyUserName, src.finishUserName))
  }
}

/**
 * 归一化单个负责检查点模型（供检查表格、零报告选择弹层与跳转发布页预填共用）。
 * @param {Object} raw 原始点位对象（来自 today-checklist.items 或 detail.scopePoints）
 * @param {Object} [options] { zeroReportCheckpointIds?, defaultUnscannedZero? }
 * @returns {Object}
 */
export function normalizeScopePointCard(raw, options = {}) {
  const item = raw && typeof raw === 'object' ? raw : {}
  const checkMode = normalizeScopeCheckMode(item, options)
  const checkpointId = resolveScopeCheckpointId(item)
  const displayName = formatScopePointName(item)
  const pointName = cleanText(pickValue(item.pointName, item.checkpointName, item.roomNum))
  const unitName = cleanText(pickValue(item.unitName, item.deptName))
  const deptName = cleanText(pickValue(item.deptName, item.unitName))
  const buildingName = cleanText(pickValue(item.buildingName, item.bcName, item.bCName))
  const roomNum = cleanText(item.roomNum)
  const roomPurpose = cleanText(pickValue(item.roomPurpose, item.pointPurpose))
  const responsibleUsers = Array.isArray(item.responsibleUsers)
    ? item.responsibleUsers.map(u => ({
        userId: cleanText(u && u.userId),
        userName: cleanText(u && (u.userName || u.nickName)),
        phonenumber: cleanText(u && (u.phonenumber || u.phone))
      })).filter(u => u.userId || u.userName)
    : []
  const responsibleName = resolvePointOwnerNames(item)
  const responsiblePhone = cleanText(pickValue(
    item.responsiblePhone,
    item.chargePersonPhone,
    item.responsibleUserPhone,
    responsibleUsers[0] && responsibleUsers[0].phonenumber
  ))
  const responsibleUserId = cleanText(pickValue(
    item.responsibleUserId,
    responsibleUsers[0] && responsibleUsers[0].userId
  ))
  const assignedUserId = cleanText(item.assignedUserId)
  const assignedUserName = cleanText(item.assignedUserName)
  const scanTime = formatDateTime(item.scanTime)
  const topIssueId = cleanText(item.issueId)

  let issues = []
  if (checkMode === SCOPE_CHECK_MODE.HAZARD) {
    if (Array.isArray(item.issues) && item.issues.length > 0) {
      issues = item.issues.map(iss => normalizeScopeIssueItem(iss, item))
    } else {
      issues = [normalizeScopeIssueItem(item, item)]
    }
  }

  let resultText = PENDING_SCOPE_TEXT
  if (checkMode === SCOPE_CHECK_MODE.ZERO) {
    resultText = ZERO_REPORT_SCOPE_TEXT
  } else if (checkMode === SCOPE_CHECK_MODE.SAFE) {
    resultText = NO_HAZARD_TEXT
  } else if (checkMode === SCOPE_CHECK_MODE.HAZARD) {
    const descriptions = issues.map(iss => iss.issueDesc).filter(Boolean)
    resultText = cleanText(pickValue(
      descriptions.length > 1 ? descriptions.join('；') : descriptions[0],
      item.resultText,
      item.issueDesc,
      '发现隐患'
    ))
  }

  const scanned = checkMode === SCOPE_CHECK_MODE.HAZARD || checkMode === SCOPE_CHECK_MODE.SAFE
  const zeroReported = checkMode === SCOPE_CHECK_MODE.ZERO
  const optsObj = options && typeof options === 'object' ? options : {}
  const timeMap = optsObj.zeroReportCheckpointTimes && typeof optsObj.zeroReportCheckpointTimes === 'object'
    ? optsObj.zeroReportCheckpointTimes
    : null
  const rawZeroTime = zeroReported
    ? pickValue(
        checkpointId && timeMap ? timeMap[checkpointId] : '',
        item.zeroReportTime,
        optsObj.zeroReportTime
      )
    : ''
  const zeroReportTime = rawZeroTime ? (formatDateTime(rawZeroTime) || cleanText(rawZeroTime)) : ''

  return {
    checkpointId,
    displayName,
    pointName,
    unitId: cleanText(item.unitId),
    unitName,
    deptName,
    buildingName,
    roomNum,
    roomPurpose,
    responsibleName,
    responsiblePhone,
    responsibleUserId,
    responsibleUsers,
    assignedUserId,
    assignedUserName,
    checkMode,
    scanned,
    hasHazard: checkMode === SCOPE_CHECK_MODE.HAZARD,
    zeroReported,
    zeroReportTime,
    scanTime,
    issueId: topIssueId || (issues[0] ? issues[0].issueId : ''),
    issueCount: checkMode === SCOPE_CHECK_MODE.HAZARD ? Math.max(1, issues.length) : 0,
    issues,
    resultText
  }
}

/**
 * 计算固定检查点四态汇总指标：
 *   - `scannedCount`: 已现场安全检查数（有隐患 + 无隐患）
 *   - `zeroReportCount`: 已主动勾选零报告数
 *   - `pendingCount`: 尚未处理（既未检查也未选零报告）的待检查数
 *   - `handledCount`: 已处理总数（`scannedCount + zeroReportCount`）
 *   - `progressPercent`: 已处理完成度百分比
 */
export function computeScopeSummary(points, rawSummary = null, options = {}) {
  const hasExplicitZeroOption = options && options.zeroReportCheckpointIds !== undefined
  const list = Array.isArray(points)
    ? points.map(pt => (
      !hasExplicitZeroOption
      && pt
      && typeof pt.zeroReported === 'boolean'
      && Array.isArray(pt.issues)
        ? pt
        : normalizeScopePointCard(pt, options)
    ))
    : []

  if (list.length > 0) {
    let scannedHazardCount = 0
    let scannedSafeCount = 0
    let zeroReportCount = 0
    let pendingCount = 0
    for (let i = 0; i < list.length; i += 1) {
      const mode = list[i].checkMode
      if (mode === SCOPE_CHECK_MODE.HAZARD) scannedHazardCount += 1
      else if (mode === SCOPE_CHECK_MODE.SAFE) scannedSafeCount += 1
      else if (mode === SCOPE_CHECK_MODE.ZERO) zeroReportCount += 1
      else pendingCount += 1
    }
    const totalCount = list.length
    const scannedCount = scannedHazardCount + scannedSafeCount
    const handledCount = scannedCount + zeroReportCount
    const progressPercent = totalCount > 0 ? Math.min(100, Math.round((handledCount / totalCount) * 100)) : 0
    return {
      totalCount,
      scannedCount,
      scannedHazardCount,
      scannedSafeCount,
      zeroReportCount,
      pendingCount,
      handledCount,
      progressPercent
    }
  }

  const raw = rawSummary && typeof rawSummary === 'object' ? rawSummary : {}
  const totalCount = Math.max(0, Number(raw.totalCount) || 0)
  const scannedHazardCount = Math.max(0, Number(raw.scannedHazardCount) || 0)
  const scannedSafeCount = Math.max(0, Number(raw.scannedSafeCount) || 0)
  const scannedCount = scannedHazardCount + scannedSafeCount
  const restCount = Math.max(0, totalCount - scannedCount)
  const zeroReportCount = raw.handledCount != null
    ? Math.max(0, Math.min(restCount, Number(raw.zeroReportCount) || 0))
    : 0
  const pendingCount = Math.max(0, restCount - zeroReportCount)
  const handledCount = scannedCount + zeroReportCount
  const progressPercent = totalCount > 0 ? Math.min(100, Math.round((handledCount / totalCount) * 100)) : 0
  return {
    totalCount,
    scannedCount,
    scannedHazardCount,
    scannedSafeCount,
    zeroReportCount,
    pendingCount,
    handledCount,
    progressPercent
  }
}

/**
 * 将固定检查点列表按后端配置顺序展开为日检表 9/10 列台账行。
 * @param {Array} rawPoints today-checklist.items 或 detail.scopePoints
 * @param {Object} [options] { roleKey?, zeroReportCheckpointIds?, defaultUnscannedZero? }
 * @returns {Array<Object>}
 */
export function buildRowsFromScopePoints(rawPoints, options = {}) {
  const list = Array.isArray(rawPoints) ? rawPoints : []
  const opts = options && typeof options === 'object' ? options : {}
  const includeSource = isSafetyOfficerScopeRole(opts.roleKey)
  const hasExplicitZeroOption = opts.zeroReportCheckpointIds !== undefined
    || opts.defaultUnscannedZero === true
    || opts.zeroReportTime !== undefined
    || opts.zeroReportCheckpointTimes !== undefined
  const rows = []

  list.forEach((raw, pointIdx) => {
    const card = (
      !hasExplicitZeroOption
      && raw
      && raw.displayName !== undefined
      && typeof raw.zeroReported === 'boolean'
      && Array.isArray(raw.issues)
    )
      ? raw
      : normalizeScopePointCard(raw, opts)
    const point = card.displayName || card.pointName || ''
    const checkpointId = card.checkpointId
    const ownerNames = card.responsibleName || ''
    const source = includeSource ? card.assignedUserName : ''

    if (card.checkMode === SCOPE_CHECK_MODE.HAZARD) {
      const issues = card.issues.length ? card.issues : [normalizeScopeIssueItem(raw, raw)]
      issues.forEach((iss, issIdx) => {
        const checkedAt = splitDateTime(pickValue(iss.discoverTime, card.scanTime))
        const status = iss.issueStatus || CHECK_RECORD_STATUS.UNPROCESSED
        const handled = status === CHECK_RECORD_STATUS.REVIEWING || status === CHECK_RECORD_STATUS.COMPLETED
        const handledAt = handled ? splitDateTime(iss.handleTime) : { date: '', time: '' }
        const handler = cleanText(pickValue(
          handled ? iss.handleUserName : '',
          iss.assigneeNames,
          ownerNames
        ))
        rows.push({
          recordId: iss.issueId || '',
          checkpointId,
          fixedScope: true,
          scopeRowKey: iss.issueId
            ? `issue:${iss.issueId}`
            : `cp:${checkpointId || pointIdx}:hazard:${issIdx}`,
          point,
          checkDate: checkedAt.date,
          checkTime: checkedAt.time,
          problem: iss.issueDesc || card.resultText || '',
          level: iss.levelKey || '',
          handle: status === CHECK_RECORD_STATUS.UNPROCESSED ? '' : (iss.handleRemark || ''),
          handler,
          handleTime: handledAt.date ? `${handledAt.date} ${handledAt.time}`.trim() : '',
          status,
          source
        })
      })
      return
    }

    if (card.checkMode === SCOPE_CHECK_MODE.SAFE) {
      const checkedAt = splitDateTime(card.scanTime)
      const status = CHECK_RECORD_STATUS.COMPLETED
      rows.push({
        recordId: card.issueId || '',
        checkpointId,
        fixedScope: true,
        noHazard: true,
        scopeRowKey: card.issueId
          ? `issue:${card.issueId}`
          : `cp:${checkpointId || pointIdx}:safe`,
        point,
        checkDate: checkedAt.date,
        checkTime: checkedAt.time,
        problem: NO_HAZARD_TEXT,
        level: '',
        handle: NO_HAZARD_TEXT,
        handler: ownerNames,
        handleTime: checkedAt.date ? `${checkedAt.date} ${checkedAt.time}`.trim() : '',
        status,
        source
      })
      return
    }

    if (card.checkMode === SCOPE_CHECK_MODE.ZERO) {
      const timeMap = opts.zeroReportCheckpointTimes && typeof opts.zeroReportCheckpointTimes === 'object'
        ? opts.zeroReportCheckpointTimes
        : null
      const zeroAt = splitDateTime(pickValue(
        card.zeroReportTime,
        checkpointId && timeMap ? timeMap[checkpointId] : '',
        opts.zeroReportTime
      ))
      rows.push({
        recordId: '',
        checkpointId,
        fixedScope: true,
        unscannedZero: true,
        scopeRowKey: `cp:${checkpointId || pointIdx}:zero`,
        point,
        checkDate: zeroAt.date,
        checkTime: zeroAt.time,
        problem: ZERO_REPORT_SCOPE_TEXT,
        level: '',
        handle: ZERO_REPORT_SCOPE_TEXT,
        handler: ownerNames,
        handleTime: zeroAt.date ? `${zeroAt.date} ${zeroAt.time}`.trim() : '',
        status: '',
        source
      })
      return
    }

    // 尚未现场检查、也尚未在「零报告」中勾选的点位 → 记为「待检查」
    rows.push({
      recordId: '',
      checkpointId,
      fixedScope: true,
      unscannedPending: true,
      scopeRowKey: `cp:${checkpointId || pointIdx}:pending`,
      point,
      checkDate: '',
      checkTime: '',
      problem: '',
      level: '',
      handle: '',
      handler: ownerNames,
      handleTime: '',
      status: '',
      source
    })
  })

  return rows
}

/**
 * 合并固定检查点台账行与范围外「＋ 安全检查」新增的额外任务行。
 *   - 固定检查点行严格保留后端顺序，不被删除、不重复出现；
 *   - 额外任务行（recordId 与 checkpointId 均未命中固定清单，且不在 excludedIds 中）按隐患优先追加在末尾。
 */
export function mergeScopeAndExtraTaskRows(scopeRows, candidateRows, options = {}) {
  const fixedList = Array.isArray(scopeRows) ? scopeRows : []
  const seenRecordIds = new Set()
  const seenCheckpointIds = new Set()
  const seenPointNames = new Set()

  fixedList.forEach(row => {
    const rid = cleanText(row && (row.recordId || row.sourceRecordId))
    const cid = cleanText(row && row.checkpointId)
    const pt = cleanText(row && row.point)
    if (rid) seenRecordIds.add(rid)
    if (cid) seenCheckpointIds.add(cid)
    if (pt) seenPointNames.add(pt)
  })

  const filteredCandidates = filterExcludedCheckRows(
    Array.isArray(candidateRows) ? candidateRows : [],
    options && options.excludedIds
  )

  const extra = []
  filteredCandidates.forEach(row => {
    if (!row || typeof row !== 'object' || isTableRowEmpty(row)) return
    if (
      isFixedScopeRow(row)
      || isOwnZeroReportPlaceholderRow(row)
      || isUnscannedZeroRow(row)
      || isUnscannedPendingRow(row)
    ) return
    const rid = cleanText(row.recordId || row.sourceRecordId)
    const cid = cleanText(row.checkpointId)
    const pt = cleanText(row.point)
    const hasTaskIdentity = isAutoRow(row) || Boolean(cleanText(row.sourceRecordId))
    if (rid && seenRecordIds.has(rid)) return
    // 同属固定检查点清单的任务以 today-checklist 权威聚合为准；仅保留范围外额外新增检查任务
    if (cid && seenCheckpointIds.has(cid)) return
    if (!cid && !hasTaskIdentity && pt && seenPointNames.has(pt)) return
    if (rid) seenRecordIds.add(rid)
    extra.push(row)
  })

  return fixedList.concat(sortDailyCheckRows(extra))
}

function normalizeMatchAlias(value) {
  return cleanText(value).replace(/\s+/g, ' ').toLowerCase()
}

function combineCandidateAndSubordinateRows(candidateRows, subordinateRows) {
  if (!Array.isArray(subordinateRows)) return candidateRows
  const base = Array.isArray(candidateRows)
    ? candidateRows.map(r => (r && typeof r === 'object' ? { ...r } : r))
    : []
  const byTaskId = new Map()
  base.forEach((row, idx) => {
    const tid = cleanText(row && (row.recordId || row.sourceRecordId))
    if (tid && !byTaskId.has(tid)) byTaskId.set(tid, idx)
  })

  subordinateRows.forEach(subRow => {
    if (!subRow || typeof subRow !== 'object' || isTableRowEmpty(subRow)) return
    if (isUnscannedPendingRow(subRow) || isUnscannedZeroRow(subRow) || isZeroReportPlaceholderRow(subRow)) return
    const tid = cleanText(subRow.recordId || subRow.sourceRecordId)
    if (tid && byTaskId.has(tid)) {
      const idx = byTaskId.get(tid)
      const target = base[idx]
      if (!cleanText(target.source) && cleanText(subRow.source)) target.source = cleanText(subRow.source)
      if (!cleanText(target.checkpointId) && cleanText(subRow.checkpointId)) target.checkpointId = cleanText(subRow.checkpointId)
      if (!cleanText(target.handle) && cleanText(subRow.handle) && cleanText(target.status) !== CHECK_RECORD_STATUS.UNPROCESSED) {
        target.handle = cleanText(subRow.handle)
      }
      if (!cleanText(target.handleTime) && cleanText(subRow.handleTime) && cleanText(target.status) !== CHECK_RECORD_STATUS.UNPROCESSED) {
        target.handleTime = cleanText(subRow.handleTime)
      }
      if (!cleanText(target.handler) && cleanText(subRow.handler)) target.handler = cleanText(subRow.handler)
      return
    }
    if (tid) byTaskId.set(tid, base.length)
    base.push({ ...subRow })
  })

  return base
}

function enrichExistingScopePointIssues(pt, liveRowByTaskId) {
  if (!pt || typeof pt !== 'object' || !liveRowByTaskId || !liveRowByTaskId.size) return pt
  const rawIssues = Array.isArray(pt.issues) ? pt.issues : []
  if (rawIssues.length > 0) {
    let changed = false
    const nextIssues = rawIssues.map(iss => {
      if (!iss || typeof iss !== 'object') return iss
      const id = cleanText(pickValue(iss.issueId, iss.taskId))
      const live = id ? liveRowByTaskId.get(id) : null
      if (!live) return iss
      const next = { ...iss }
      const liveStatus = normalizeCheckRecordStatus(live.status)
      if (liveStatus && liveStatus !== cleanText(iss.issueStatus)) {
        next.issueStatus = liveStatus
        changed = true
      }
      const handled = (next.issueStatus || liveStatus) === CHECK_RECORD_STATUS.REVIEWING
        || (next.issueStatus || liveStatus) === CHECK_RECORD_STATUS.COMPLETED
      if (handled) {
        if (cleanText(live.handle) && cleanText(live.handle) !== cleanText(iss.handleRemark)) {
          next.handleRemark = cleanText(live.handle)
          changed = true
        }
        if (cleanText(live.handleTime) && cleanText(live.handleTime) !== cleanText(iss.handleTime)) {
          next.handleTime = cleanText(live.handleTime)
          changed = true
        }
        if (cleanText(live.handler) && cleanText(live.handler) !== cleanText(iss.handleUserName)) {
          next.handleUserName = cleanText(live.handler)
          changed = true
        }
      }
      return changed ? next : iss
    })
    return changed ? { ...pt, issues: nextIssues } : pt
  }

  const topId = cleanText(pt.issueId)
  const live = topId ? liveRowByTaskId.get(topId) : null
  if (!live) return pt
  const liveStatus = normalizeCheckRecordStatus(live.status)
  const handled = liveStatus === CHECK_RECORD_STATUS.REVIEWING || liveStatus === CHECK_RECORD_STATUS.COMPLETED
  const next = { ...pt }
  let changed = false
  if (liveStatus && liveStatus !== cleanText(pt.issueStatus)) {
    next.issueStatus = liveStatus
    changed = true
  }
  if (handled) {
    if (cleanText(live.handle) && cleanText(live.handle) !== cleanText(pt.handleRemark)) {
      next.handleRemark = cleanText(live.handle)
      changed = true
    }
    if (cleanText(live.handleTime) && cleanText(live.handleTime) !== cleanText(pt.handleTime)) {
      next.handleTime = cleanText(live.handleTime)
      changed = true
    }
    if (cleanText(live.handler) && cleanText(live.handler) !== cleanText(pt.handleUserName)) {
      next.handleUserName = cleanText(live.handler)
      changed = true
    }
  }
  return changed ? next : pt
}

/**
 * 将当日真实发起/下级网格员提交的任务行按检查点 ID 或点位名/唯一房间号回填到负责检查点清单上：
 *   - 本地预览模式（`onlySupplementUnscanned !== true`）：全量按匹配任务驱动点位四态；
 *   - 服务端清单模式（`onlySupplementUnscanned === true`）：补充尚未标记已检点位的下级已交任务，并用实时任务详情更新既有隐患的处理进度与整改说明。
 */
export function overlayLocalPreviewTasks(rawItems, candidateRows, options = {}) {
  const points = Array.isArray(rawItems) ? rawItems : []
  const rows = Array.isArray(candidateRows) ? candidateRows : null
  if (!points.length || !rows || !rows.length) {
    return { items: points, candidateRows: rows }
  }
  const onlySupplementUnscanned = Boolean(options && options.onlySupplementUnscanned === true)

  const byCheckpointId = new Map()
  const byFullAlias = new Map()
  const roomCounts = new Map()
  const roomFirstIdx = new Map()
  const liveRowByTaskId = new Map()

  rows.forEach(row => {
    if (!row || typeof row !== 'object') return
    const tid = cleanText(row.recordId || row.sourceRecordId)
    if (tid && !liveRowByTaskId.has(tid)) liveRowByTaskId.set(tid, row)
  })

  points.forEach((pt, idx) => {
    if (!pt || typeof pt !== 'object') return
    const cpId = resolveScopeCheckpointId(pt)
    if (cpId && !byCheckpointId.has(cpId)) byCheckpointId.set(cpId, idx)

    const building = cleanText(pickValue(pt.buildingName, pt.bcName, pt.bCName))
    const room = cleanText(pt.roomNum)
    const pointName = cleanText(pickValue(pt.pointName, pt.checkpointName, room))
    const displayName = formatScopePointName(pt)

    const fullCandidates = [
      displayName,
      building && room ? `${building} ${room}` : '',
      building && room ? `${building}·${room}` : '',
      building && pointName ? `${building} ${pointName}` : '',
      building && pointName ? `${building}·${pointName}` : ''
    ]
    fullCandidates.forEach(alias => {
      const key = normalizeMatchAlias(alias)
      if (key && !byFullAlias.has(key)) byFullAlias.set(key, idx)
    })

    const shortKeys = new Set([normalizeMatchAlias(room), normalizeMatchAlias(pointName)].filter(Boolean))
    shortKeys.forEach(sk => {
      roomCounts.set(sk, (roomCounts.get(sk) || 0) + 1)
      if (!roomFirstIdx.has(sk)) roomFirstIdx.set(sk, idx)
    })
  })

  const matchedByIdx = points.map(() => [])
  const normalizedCandidates = []

  rows.forEach(row => {
    if (
      !row
      || typeof row !== 'object'
      || isTableRowEmpty(row)
      || isFixedScopeRow(row)
      || isOwnZeroReportPlaceholderRow(row)
      || isUnscannedZeroRow(row)
      || isUnscannedPendingRow(row)
    ) {
      normalizedCandidates.push(row)
      return
    }

    let hitIdx = -1
    const cid = cleanText(row.checkpointId)
    if (cid && byCheckpointId.has(cid)) {
      hitIdx = byCheckpointId.get(cid)
    } else if (!cid) {
      const ptAlias = normalizeMatchAlias(row.point)
      if (ptAlias) {
        if (byFullAlias.has(ptAlias)) {
          hitIdx = byFullAlias.get(ptAlias)
        } else if (roomCounts.get(ptAlias) === 1) {
          hitIdx = roomFirstIdx.get(ptAlias)
        }
      }
    }

    if (hitIdx >= 0) {
      matchedByIdx[hitIdx].push(row)
      const targetCpId = resolveScopeCheckpointId(points[hitIdx])
      normalizedCandidates.push(targetCpId && !cid ? { ...row, checkpointId: targetCpId } : row)
    } else {
      normalizedCandidates.push(row)
    }
  })

  const enrichedItems = points.map((pt, idx) => {
    if (onlySupplementUnscanned && isScopePointScanned(pt)) {
      return enrichExistingScopePointIssues(pt, liveRowByTaskId)
    }
    const matched = matchedByIdx[idx]
    if (!matched || !matched.length) return pt
    const fallbackInspector = cleanText(matched.find(r => cleanText(r && r.source)) && matched.find(r => cleanText(r && r.source)).source)
    const hazardRows = matched.filter(r => r.noHazard !== true && cleanText(r.problem) !== NO_HAZARD_TEXT)
    if (hazardRows.length > 0) {
      const issues = hazardRows.map(r => {
        const status = cleanText(r.status) || CHECK_RECORD_STATUS.UNPROCESSED
        const handled = status === CHECK_RECORD_STATUS.REVIEWING || status === CHECK_RECORD_STATUS.COMPLETED
        return {
          issueId: cleanText(r.recordId || r.sourceRecordId),
          issueDesc: cleanText(r.problem),
          issueLevel: cleanText(r.level),
          issueStatus: status,
          handleRemark: cleanText(r.handle),
          handleTime: cleanText(r.handleTime),
          discoverTime: [cleanText(r.checkDate), cleanText(r.checkTime)].filter(Boolean).join(' '),
          assigneeNames: cleanText(r.handler),
          handleUserName: handled ? cleanText(r.handler) : ''
        }
      })
      return {
        ...pt,
        assignedUserName: cleanText(pt.assignedUserName) || fallbackInspector,
        checkMode: SCOPE_CHECK_MODE.HAZARD,
        scanned: true,
        hasHazard: true,
        scanTime: issues[0].discoverTime,
        issueId: issues[0].issueId,
        issues
      }
    }

    const firstSafe = matched[0]
    const scanTime = [cleanText(firstSafe.checkDate), cleanText(firstSafe.checkTime)].filter(Boolean).join(' ')
    return {
      ...pt,
      assignedUserName: cleanText(pt.assignedUserName) || fallbackInspector,
      checkMode: SCOPE_CHECK_MODE.SAFE,
      scanned: true,
      hasHazard: false,
      scanTime,
      issueId: cleanText(firstSafe.recordId || firstSafe.sourceRecordId),
      issues: []
    }
  })

  return { items: enrichedItems, candidateRows: normalizedCandidates }
}

/**
 * 将实时 `today-checklist`（或既有 `model.scopePoints`）与 `zeroReportCheckpointIds` 应用到日检表模型。
 */
export function applyScopeChecklistToDailyModel(model, scopeData, candidateRows = null, options = {}) {
  if (!model || typeof model !== 'object') {
    return { cards: [], summary: computeScopeSummary([]), rows: [], zeroReportCheckpointIds: [], changed: false }
  }
  const opts = options && typeof options === 'object' ? options : {}
  const blockKey = cleanText(opts.blockKey) || 'items'
  const baseRawItems = Array.isArray(scopeData && scopeData.items)
    ? scopeData.items
    : (Array.isArray(scopeData) ? scopeData : (Array.isArray(model.scopePoints) ? model.scopePoints : []))
  const isLocalPreview = Boolean(scopeData && !Array.isArray(scopeData) && scopeData.localPreview === true)
  const hasFreshSubordinateSync = Array.isArray(opts.subordinateRows)
  const mergedInputCandidates = combineCandidateAndSubordinateRows(candidateRows, opts.subordinateRows)
  const overlaid = overlayLocalPreviewTasks(baseRawItems, mergedInputCandidates, {
    onlySupplementUnscanned: !isLocalPreview
  })
  const rawItems = overlaid.items
  const effectiveCandidateRows = overlaid.candidateRows
  const current = Array.isArray(model[blockKey]) ? model[blockKey] : []
  const retainedCurrentRows = current.filter(row => {
    if (isFixedScopeRow(row)) return false
    if (Array.isArray(effectiveCandidateRows)) {
      if (isAutoRow(row)) return false
      if (hasFreshSubordinateSync && row && (cleanText(row.sourceRecordId) || cleanText(row.sourceRowId))) {
        return false
      }
    }
    return true
  })
  const candidates = Array.isArray(effectiveCandidateRows)
    ? effectiveCandidateRows.concat(retainedCurrentRows)
    : retainedCurrentRows
  const rawHasScannedPoint = rawItems.some(pt => isScopePointScanned(pt))
  const candidateHasCheckedRow = candidates.some(row => (
    row
    && typeof row === 'object'
    && !isTableRowEmpty(row)
    && !isZeroReportPlaceholderRow(row)
    && !isUnscannedZeroRow(row)
    && !isUnscannedPendingRow(row)
  ))
  const shouldAutoExpandOuterZero = opts.zeroReportCheckpointIds === undefined
    && model.zeroReport === true
    && model._hasZeroReportCheckpointIds !== true
    && !rawHasScannedPoint
    && !candidateHasCheckedRow

  let syncedSubZeroList = Array.isArray(model._syncedSubordinateZeroIds)
    ? model._syncedSubordinateZeroIds.map(id => cleanText(id)).filter(Boolean)
    : []
  let baseModelZeroIds = Array.isArray(model.zeroReportCheckpointIds)
    ? model.zeroReportCheckpointIds.slice()
    : []
  const subZeroTimeAdditions = {}
  if (
    opts.zeroReportCheckpointIds === undefined
    && Array.isArray(opts.subordinateZeroCheckpointIds)
    && opts.subordinateZeroCheckpointIds.length > 0
  ) {
    const syncedSet = new Set(syncedSubZeroList)
    const subTimes = opts.subordinateZeroCheckpointTimes && typeof opts.subordinateZeroCheckpointTimes === 'object'
      ? opts.subordinateZeroCheckpointTimes
      : {}
    opts.subordinateZeroCheckpointIds.forEach(rawId => {
      const id = cleanText(rawId)
      if (!id || syncedSet.has(id)) return
      syncedSet.add(id)
      syncedSubZeroList.push(id)
      if (baseModelZeroIds.indexOf(id) === -1) baseModelZeroIds.push(id)
      const ts = cleanText(subTimes[id])
      if (ts) subZeroTimeAdditions[id] = ts
    })
  }

  const rawZeroIds = opts.zeroReportCheckpointIds !== undefined
    ? opts.zeroReportCheckpointIds
    : (shouldAutoExpandOuterZero ? collectUnscannedScopeCheckpointIds(rawItems) : baseModelZeroIds)
  const zeroReportCheckpointIds = sanitizeZeroReportCheckpointIds(rawZeroIds, rawItems)
  const defaultUnscannedZero = opts.defaultUnscannedZero === true || shouldAutoExpandOuterZero
  const hasAnyUnscanned = rawItems.some(pt => pt && typeof pt === 'object' && !isScopePointScanned(pt))
  const hasZeroSelection = zeroReportCheckpointIds.length > 0 || (defaultUnscannedZero && hasAnyUnscanned)
  const baseTimeMap = (opts.zeroReportCheckpointTimes && typeof opts.zeroReportCheckpointTimes === 'object')
    ? opts.zeroReportCheckpointTimes
    : (model.zeroReportCheckpointTimes && typeof model.zeroReportCheckpointTimes === 'object'
      ? model.zeroReportCheckpointTimes
      : {})
  const existingTimeMap = Object.keys(subZeroTimeAdditions).length > 0
    ? { ...subZeroTimeAdditions, ...baseTimeMap }
    : baseTimeMap
  const requestedTime = opts.zeroReportTime !== undefined
    ? cleanText(opts.zeroReportTime)
    : cleanText(model.zeroReportTime)
  const fallbackStamp = requestedTime || currentZeroReportTimestamp()
  const zeroReportCheckpointTimes = hasZeroSelection
    ? sanitizeZeroReportCheckpointTimes(existingTimeMap, zeroReportCheckpointIds, fallbackStamp)
    : {}
  let nextZeroReportTime = ''
  if (hasZeroSelection) {
    const latestMappedTime = zeroReportCheckpointIds.length > 0
      ? cleanText(zeroReportCheckpointTimes[zeroReportCheckpointIds[zeroReportCheckpointIds.length - 1]])
      : ''
    nextZeroReportTime = formatDateTime(requestedTime || latestMappedTime || fallbackStamp)
      || cleanText(requestedTime || latestMappedTime || fallbackStamp)
  }
  const cards = rawItems.map(pt => normalizeScopePointCard(pt, {
    zeroReportCheckpointIds,
    defaultUnscannedZero,
    zeroReportTime: nextZeroReportTime,
    zeroReportCheckpointTimes
  }))
  const summary = computeScopeSummary(cards, scopeData && !Array.isArray(scopeData) ? scopeData : null)
  const scopeRows = buildRowsFromScopePoints(cards, {
    roleKey: opts.roleKey,
    zeroReportCheckpointIds,
    defaultUnscannedZero,
    zeroReportTime: nextZeroReportTime,
    zeroReportCheckpointTimes
  })
  const nextRows = mergeScopeAndExtraTaskRows(scopeRows, candidates, {
    excludedIds: model.removedRecordIds
  })
  const hasHazards = summary.scannedHazardCount > 0
    || nextRows.some(row => isEffectiveHazardRow(row))
    || (Array.isArray(model.hazards) && model.hazards.some(row => !isTableRowEmpty(row)))
  const hasCompletedChecks = hasHazards
    || summary.scannedCount > 0
    || nextRows.some(row => (
      !isTableRowEmpty(row)
      && !isZeroReportPlaceholderRow(row)
      && !isUnscannedZeroRow(row)
      && !isUnscannedPendingRow(row)
    ))
  let nextZeroReport = false
  if (!hasCompletedChecks && summary.pendingCount === 0) {
    if (opts.zeroReport !== undefined) {
      nextZeroReport = Boolean(opts.zeroReport)
    } else if (summary.zeroReportCount > 0) {
      nextZeroReport = true
    } else {
      nextZeroReport = Boolean(model.zeroReport)
    }
  }

  if (nextZeroReport && !nextZeroReportTime) {
    nextZeroReportTime = formatDateTime(requestedTime) || cleanText(requestedTime) || currentZeroReportTimestamp()
  }

  const prevJson = JSON.stringify({
    scopeConfigured: Boolean(model.scopeConfigured),
    zeroIds: Array.isArray(model.zeroReportCheckpointIds) ? model.zeroReportCheckpointIds : [],
    zeroTime: cleanText(model.zeroReportTime),
    zeroTimes: model.zeroReportCheckpointTimes || {},
    zeroReport: Boolean(model.zeroReport),
    summary: model.scopeSummary || null,
    rows: current
  })

  model.scopeConfigured = true
  model.zeroReportCheckpointIds = zeroReportCheckpointIds
  model.zeroReportTime = nextZeroReportTime
  model.zeroReportCheckpointTimes = zeroReportCheckpointTimes
  model._hasZeroReportCheckpointIds = true
  if (syncedSubZeroList.length > 0) {
    model._syncedSubordinateZeroIds = syncedSubZeroList
  }
  model.zeroReport = nextZeroReport
  model.scopePoints = cards
  model.scopeSummary = summary
  model[blockKey] = nextRows

  const nextJson = JSON.stringify({
    scopeConfigured: true,
    zeroIds: zeroReportCheckpointIds,
    zeroTime: nextZeroReportTime,
    zeroTimes: zeroReportCheckpointTimes,
    zeroReport: model.zeroReport,
    summary,
    rows: nextRows
  })

  return {
    cards,
    summary,
    rows: nextRows,
    zeroReportCheckpointIds,
    hasHazards,
    hasCompletedChecks,
    changed: prevJson !== nextJson
  }
}

/**
 * 外围「零报告」一键切换（仅在当前未完成任何现场安全检查且无任何隐患时允许触发）：
 *   - 若当前存在隐患记录，拒绝切换并返回 `{ ok: false, reason: 'has-hazard' }`；
 *   - 若当前已有检查点完成了安全检查（含无隐患），拒绝切换并返回 `{ ok: false, reason: 'has-safety-check' }`；
 *   - 若全部检查点均尚未做现场安全检查：点击自动将全部检查点设为「零报告」（无需手选），再次点击取消恢复为「待检查」。
 */
export function toggleScopeOuterZeroReport(model, options = {}) {
  if (!model || typeof model !== 'object') {
    return { ok: false, reason: 'invalid-model', active: false, zeroReportCount: 0, pendingCount: 0, changed: false }
  }
  const opts = options && typeof options === 'object' ? options : {}
  const blockKey = cleanText(opts.blockKey) || 'items'
  const rawPoints = Array.isArray(model.scopePoints) ? model.scopePoints : []

  if (hasDailyFormHazards(model)) {
    return { ok: false, reason: 'has-hazard', active: false, zeroReportCount: 0, pendingCount: 0, changed: false }
  }
  if (hasCompletedDailySafetyCheck(model)) {
    return { ok: false, reason: 'has-safety-check', active: false, zeroReportCount: 0, pendingCount: 0, changed: false }
  }

  const currentSummary = computeScopeSummary(rawPoints, model.scopeSummary, {
    zeroReportCheckpointIds: model.zeroReportCheckpointIds
  })
  const currentlyActive = currentSummary.pendingCount === 0
    && (Boolean(model.zeroReport) || currentSummary.zeroReportCount > 0)

  if (currentlyActive) {
    const cleared = applyScopeChecklistToDailyModel(model, rawPoints, null, {
      roleKey: opts.roleKey,
      blockKey,
      zeroReportCheckpointIds: [],
      zeroReportTime: '',
      zeroReportCheckpointTimes: {},
      zeroReport: false
    })
    return {
      ok: true,
      active: false,
      zeroReportTime: '',
      zeroReportCount: cleared.summary.zeroReportCount,
      pendingCount: cleared.summary.pendingCount,
      totalCount: cleared.summary.totalCount,
      changed: cleared.changed
    }
  }

  const actionTime = cleanText(opts.actionTime) || currentZeroReportTimestamp()
  const allUnscannedIds = collectUnscannedScopeCheckpointIds(rawPoints)
  const freshTimes = {}
  for (let i = 0; i < allUnscannedIds.length; i += 1) {
    freshTimes[allUnscannedIds[i]] = actionTime
  }
  const applied = applyScopeChecklistToDailyModel(model, rawPoints, null, {
    roleKey: opts.roleKey,
    blockKey,
    zeroReportCheckpointIds: allUnscannedIds,
    zeroReportTime: actionTime,
    zeroReportCheckpointTimes: freshTimes,
    zeroReport: true,
    defaultUnscannedZero: true
  })
  return {
    ok: true,
    active: true,
    zeroReportTime: model.zeroReportTime,
    zeroReportCount: applied.summary.zeroReportCount,
    pendingCount: applied.summary.pendingCount,
    totalCount: applied.summary.totalCount,
    changed: applied.changed
  }
}

/**
 * 构造点击负责检查点「安全检查」跳转 `publishtask` 时的预填载荷。
 */
export function buildPublishCheckpointPrefill(card) {
  const pt = (card && card.displayName !== undefined) ? card : normalizeScopePointCard(card)
  return {
    checkpointId: pt.checkpointId,
    checkpointName: pt.pointName || pt.roomNum || pt.displayName,
    pointName: pt.pointName || pt.roomNum || pt.displayName,
    unitId: pt.unitId,
    unitName: pt.unitName,
    deptName: pt.deptName,
    buildingName: pt.buildingName,
    roomNum: pt.roomNum,
    pointPurpose: pt.roomPurpose,
    roomPurpose: pt.roomPurpose,
    responsibleUserId: pt.responsibleUserId,
    responsibleUserName: pt.responsibleName,
    responsiblePhone: pt.responsiblePhone,
    responsibleUsers: pt.responsibleUsers
  }
}

/**
 * 将详情接口返回的冻结快照 `detail.scopePoints` / `detail.scopeSummary` 注入日检表模型。
 *   - 若 `contentJson` 携带了显式 `zeroReportCheckpointIds`，严格按用户勾选还原；
 *   - 若读取旧版历史已提交记录（`contentJson` 无 `zeroReportCheckpointIds` 且非草稿态 `'0'`），
 *     兼容将快照中所有未扫码点位按 `UNSCANNED_ZERO`（`零报告`）还原。
 */
export function applyScopeSnapshotToDailyModel(model, detail, options = {}) {
  if (!model || typeof model !== 'object') return model
  const d = detail && typeof detail === 'object' ? detail : {}
  const rawPoints = Array.isArray(d.scopePoints) ? d.scopePoints : []
  if (!rawPoints.length) return model

  const roleKey = cleanText(pickValue(options && options.roleKey, d.submitRoleKey))
  const status = cleanText(pickValue(d.formStatus, model.formStatus))
  const hasExplicitZeroList = model._hasZeroReportCheckpointIds === true
    || (Array.isArray(model.zeroReportCheckpointIds) && model.zeroReportCheckpointIds.length > 0)

  let zeroReportCheckpointIds = []
  if (hasExplicitZeroList) {
    zeroReportCheckpointIds = sanitizeZeroReportCheckpointIds(model.zeroReportCheckpointIds, rawPoints)
  } else if (status !== '0') {
    const legacyZeroIds = []
    for (let i = 0; i < rawPoints.length; i += 1) {
      const pt = rawPoints[i]
      if (!pt || isScopePointScanned(pt)) continue
      const cpId = resolveScopeCheckpointId(pt)
      if (cpId) legacyZeroIds.push(cpId)
    }
    zeroReportCheckpointIds = sanitizeZeroReportCheckpointIds(legacyZeroIds, rawPoints)
  }

  const defaultUnscannedZero = !hasExplicitZeroList && status !== '0'
  const snapshotFallbackTime = cleanText(pickValue(
    model.zeroReportTime,
    status !== '0' ? pickValue(d.submitTime, d.updateTime, d.createTime) : ''
  ))
  const snapshotTimeMap = (zeroReportCheckpointIds.length > 0 && snapshotFallbackTime)
    ? sanitizeZeroReportCheckpointTimes(model.zeroReportCheckpointTimes, zeroReportCheckpointIds, snapshotFallbackTime)
    : (model.zeroReportCheckpointTimes && typeof model.zeroReportCheckpointTimes === 'object'
      ? model.zeroReportCheckpointTimes
      : {})
  const cards = rawPoints.map(pt => normalizeScopePointCard(pt, {
    zeroReportCheckpointIds: defaultUnscannedZero ? undefined : zeroReportCheckpointIds,
    defaultUnscannedZero,
    zeroReportTime: snapshotFallbackTime,
    zeroReportCheckpointTimes: snapshotTimeMap
  }))
  const summary = computeScopeSummary(cards, d.scopeSummary)
  const scopeRows = buildRowsFromScopePoints(cards, {
    roleKey,
    zeroReportTime: snapshotFallbackTime,
    zeroReportCheckpointTimes: snapshotTimeMap
  })
  const existingItems = Array.isArray(model.items) ? model.items : []
  const mergedItems = mergeScopeAndExtraTaskRows(scopeRows, existingItems)
  const hasHazards = summary.scannedHazardCount > 0
    || mergedItems.some(row => isEffectiveHazardRow(row))
    || (Array.isArray(model.hazards) && model.hazards.some(row => !isTableRowEmpty(row)))
  const hasCompletedChecks = hasHazards
    || summary.scannedCount > 0
    || mergedItems.some(row => (
      !isTableRowEmpty(row)
      && !isZeroReportPlaceholderRow(row)
      && !isUnscannedZeroRow(row)
      && !isUnscannedPendingRow(row)
    ))

  model.scopeConfigured = true
  model.zeroReportCheckpointIds = zeroReportCheckpointIds
  if (summary.zeroReportCount > 0 && snapshotFallbackTime) {
    model.zeroReportTime = formatDateTime(snapshotFallbackTime) || snapshotFallbackTime
    model.zeroReportCheckpointTimes = snapshotTimeMap
  }
  model._hasZeroReportCheckpointIds = true
  model.zeroReport = !hasCompletedChecks && summary.pendingCount === 0 && (
    Boolean(model.zeroReport)
    || zeroReportCheckpointIds.length > 0
    || summary.zeroReportCount > 0
  )
  model.scopePoints = cards
  model.scopeSummary = summary
  model.items = mergedItems
  return model
}
