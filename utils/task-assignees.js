/**
 * 多待办人（Shared Multi-Assignee）归一化与「消防设施隐患」固定派发路由工具。
 *
 * 设计目标：
 *   1) 收口「消防设施隐患」固定接收人配置（刘泽宁 13832378571、王松 18032044475）与账号匹配逻辑；
 *   2) 统一检查点多负责人（responsibleUsers）与任务多待办人（assignees / assigneeUserIds）的解析口径，
 *      兼容结构化对象数组、平行 ID/姓名数组、逗号/顿号分隔字符串及历史单值字段。
 */

export const FIRE_HAZARD_CATEGORY_NAME = '消防设施隐患'

export const FIRE_HAZARD_FIXED_ASSIGNEES = Object.freeze([
  Object.freeze({
    userName: '刘泽宁',
    phonenumber: '13832378571',
    phoneDisplay: '138 3237 8571'
  }),
  Object.freeze({
    userName: '王松',
    phonenumber: '18032044475',
    phoneDisplay: '180 3204 4475'
  })
])

const PLACEHOLDER_NAMES = new Set(['未知', '待办人', '-', '—', '无'])

/**
 * 当前检查是否为「消防设施隐患」（选「无隐患」时不生成整改任务，恒为 false）。
 * @param {string} issueType 隐患类型名称
 * @param {boolean} [isNoHazard=false] 是否无隐患
 * @returns {boolean}
 */
export function isFireFacilityHazard(issueType, isNoHazard = false) {
  if (isNoHazard) return false
  return String(issueType == null ? '' : issueType).trim() === FIRE_HAZARD_CATEGORY_NAME
}

/** 提取纯数字手机号（去除空格、短横线与 +86 前缀） */
export function normalizePhoneDigits(value) {
  if (value === undefined || value === null) return ''
  let digits = String(value).trim().replace(/[\s\-()]/g, '')
  if (digits.startsWith('+86')) digits = digits.slice(3)
  else if (digits.startsWith('86') && digits.length === 13) digits = digits.slice(2)
  return /^\d{7,15}$/.test(digits) ? digits : ''
}

/** 安全提取用户 ID 字符串（拒绝超过 JS 安全整数精度的 number 值） */
export function normalizeSafeUserId(value) {
  if (value === undefined || value === null) return ''
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || !Number.isSafeInteger(value)) return ''
    return String(value)
  }
  if (typeof value === 'string') {
    const text = value.trim()
    if (!text || text === 'null' || text === 'undefined') return ''
    return text
  }
  return ''
}

function firstNonEmpty(source, keys) {
  if (!source || typeof source !== 'object') return undefined
  for (let i = 0; i < keys.length; i++) {
    const val = source[keys[i]]
    if (val === undefined || val === null || val === '') continue
    if (Array.isArray(val) && val.length === 0) continue
    return val
  }
  return undefined
}

/**
 * 将数组或分隔字符串拆分为去空后的字符串列表。
 * 支持 JSON 数组文本（`["101","102"]`）以及英文逗号、中文逗号、顿号、分号分隔。
 * @param {*} value
 * @returns {Array<string>}
 */
export function splitMultiTokens(value) {
  if (value === undefined || value === null || value === '') return []
  if (Array.isArray(value)) {
    const out = []
    for (let i = 0; i < value.length; i++) {
      const item = value[i]
      if (item === undefined || item === null) continue
      if (typeof item === 'number') {
        const safe = normalizeSafeUserId(item)
        if (safe) out.push(safe)
      } else if (typeof item === 'string') {
        const parts = splitMultiTokens(item)
        for (let j = 0; j < parts.length; j++) out.push(parts[j])
      }
    }
    return out
  }
  if (typeof value === 'number') {
    const safe = normalizeSafeUserId(value)
    return safe ? [safe] : []
  }
  if (typeof value !== 'string') return []

  const text = value.trim()
  if (!text || text === 'null' || text === 'undefined') return []

  if (text.startsWith('[') && text.endsWith(']')) {
    try {
      const parsed = JSON.parse(text)
      if (Array.isArray(parsed)) return splitMultiTokens(parsed)
    } catch (e) {
      // 非严格 JSON 数组则降级走常规分隔符拆分
    }
    return text
      .slice(1, -1)
      .split(/[,，、;；]/)
      .map(part => part.trim().replace(/^['"]|['"]$/g, ''))
      .filter(Boolean)
  }

  return text
    .split(/[,，、;；]/)
    .map(part => part.trim())
    .filter(Boolean)
}

function cleanPersonName(raw) {
  if (raw === undefined || raw === null) return ''
  const text = String(raw).trim()
  if (!text || PLACEHOLDER_NAMES.has(text)) return ''
  return text
}

/** 归一化单个人员对象 */
export function normalizeAssigneeItem(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const idRaw = firstNonEmpty(raw, [
    'userId', 'user_id', 'assigneeUserId', 'assignee_user_id',
    'responsibleUserId', 'responsible_user_id', 'chargePerson', 'charge_person', 'id'
  ])
  const nameRaw = firstNonEmpty(raw, [
    'userName', 'user_name', 'nickName', 'nick_name',
    'assigneeUserName', 'responsibleUserName', 'responsible_user_name',
    'chargePersonName', 'charge_person_name', 'realName', 'name'
  ])
  const phoneRaw = firstNonEmpty(raw, [
    'phonenumber', 'phoneNumber', 'phone_number', 'phone', 'mobile'
  ])

  const userId = normalizeSafeUserId(idRaw)
  const userName = cleanPersonName(nameRaw)
  const phonenumber = normalizePhoneDigits(phoneRaw)

  if (!userId && !userName && !phonenumber) return null
  return { userId, userName, phonenumber }
}

/**
 * 统一合并对象数组与平行 ID/姓名/手机号字段，输出按身份去重的待办人数组。
 * @param {Array|{list?:Array, ids?:*, names?:*, phones?:*}} input
 * @returns {Array<{userId: string, userName: string, phonenumber: string}>}
 */
export function normalizeAssigneeList(input = {}) {
  const spec = Array.isArray(input) ? { list: input } : (input || {})
  const rawList = Array.isArray(spec.list) ? spec.list : []
  const ids = splitMultiTokens(spec.ids)
  const names = splitMultiTokens(spec.names).map(cleanPersonName)
  const phones = splitMultiTokens(spec.phones).map(normalizePhoneDigits)

  const out = []
  const byId = new Map()
  const byPhone = new Map()
  const byName = new Map()

  const upsert = item => {
    if (!item) return
    const { userId, userName, phonenumber } = item
    if (!userId && !userName && !phonenumber) return

    let existing = null
    if (userId && byId.has(userId)) existing = byId.get(userId)
    else if (phonenumber && byPhone.has(phonenumber)) existing = byPhone.get(phonenumber)
    else if (!userId && !phonenumber && userName && byName.has(userName)) existing = byName.get(userName)
    else if (userId && userName && byName.has(userName) && !byName.get(userName).userId) {
      existing = byName.get(userName)
    }

    if (existing) {
      if (!existing.userId && userId) {
        existing.userId = userId
        byId.set(userId, existing)
      }
      if (!existing.userName && userName) {
        existing.userName = userName
        byName.set(userName, existing)
      }
      if (!existing.phonenumber && phonenumber) {
        existing.phonenumber = phonenumber
        byPhone.set(phonenumber, existing)
      }
      return
    }

    const entry = {
      userId: userId || '',
      userName: userName || '',
      phonenumber: phonenumber || ''
    }
    out.push(entry)
    if (entry.userId) byId.set(entry.userId, entry)
    if (entry.phonenumber) byPhone.set(entry.phonenumber, entry)
    if (entry.userName) byName.set(entry.userName, entry)
  }

  for (let i = 0; i < rawList.length; i++) {
    const raw = rawList[i]
    if (raw && typeof raw === 'object') {
      upsert(normalizeAssigneeItem(raw))
    } else if (typeof raw === 'string' || typeof raw === 'number') {
      const token = String(raw).trim()
      if (/^\d+$/.test(token)) upsert({ userId: normalizeSafeUserId(raw), userName: '', phonenumber: '' })
      else upsert({ userId: '', userName: cleanPersonName(token), phonenumber: '' })
    }
  }

  const maxLen = Math.max(ids.length, names.length, phones.length)
  for (let i = 0; i < maxLen; i++) {
    const userId = ids[i] ? normalizeSafeUserId(ids[i]) : ''
    const userName = names[i] || ''
    const phonenumber = phones[i] || ''
    upsert({ userId, userName, phonenumber })
  }

  return out
}

/**
 * 从检查点原始对象中提取全部检查点负责人列表。
 * @param {Object} source 检查点原始数据
 * @param {Object} [fallback={}] 兜底数据
 * @returns {Array<{userId: string, userName: string, phonenumber: string}>}
 */
export function extractCheckpointOwners(source = {}, fallback = {}) {
  const src = source && typeof source === 'object' ? source : {}
  const base = fallback && typeof fallback === 'object' ? fallback : {}

  const list = firstNonEmpty(src, [
    'responsibleUsers', 'responsible_users',
    'responsibleUserList', 'responsible_user_list',
    'chargePersons', 'charge_persons',
    'owners', 'checkpointOwners'
  ])
  const ids = firstNonEmpty(src, [
    'responsibleUserIds', 'responsible_user_ids',
    'chargePersonIds', 'charge_person_ids',
    'responsibleUserId', 'responsible_user_id',
    'chargePerson', 'charge_person', 'userId'
  ])
  const names = firstNonEmpty(src, [
    'responsibleUserNames', 'responsible_user_names',
    'chargePersonNames', 'charge_person_names',
    'responsibleUserName', 'responsible_user_name',
    'responsibleName', 'chargePersonName', 'charge_person_name', 'userName'
  ])
  const phones = firstNonEmpty(src, [
    'responsibleUserPhones', 'responsible_user_phones',
    'responsiblePhonenumber', 'phonenumber'
  ])

  const parsed = normalizeAssigneeList({ list, ids, names, phones })
  if (parsed.length) return parsed

  const fallbackList = firstNonEmpty(base, ['responsibleUsers'])
  const fallbackIds = firstNonEmpty(base, ['responsibleUserIds', 'responsibleUserId'])
  const fallbackNames = firstNonEmpty(base, ['responsibleUserNames', 'responsibleUserName'])
  return normalizeAssigneeList({ list: fallbackList, ids: fallbackIds, names: fallbackNames })
}

/**
 * 从任务对象中提取全部待办责任人列表。
 * 注意：ID 来源优先取待办人专属字段（assignee* / todo* / responsible*），
 * 仅当上述字段全缺时才回退 handleUserId，避免多人任务办理后实际处理人反向污染待办人列表。
 * @param {Object} task
 * @returns {Array<{userId: string, userName: string, phonenumber: string}>}
 */
export function extractTaskAssignees(task = {}) {
  if (!task || typeof task !== 'object') return []

  const list = firstNonEmpty(task, [
    'assignees', 'assigneeList', 'assignee_list',
    'todoUsers', 'todo_users',
    'responsibleUsers', 'responsible_users'
  ])
  let ids = firstNonEmpty(task, [
    'assigneeUserIds', 'assignee_user_ids',
    'assigneeIds', 'assignee_ids',
    'todoUserIds', 'todo_user_ids',
    'responsibleUserIds', 'responsible_user_ids',
    'assigneeUserId', 'assignee_user_id',
    'assigneeId', 'assignee_id',
    'todoUserId', 'todo_user_id'
  ])
  if (ids === undefined && !Array.isArray(list)) {
    ids = firstNonEmpty(task, ['handleUserId', 'handle_user_id'])
  }
  const names = firstNonEmpty(task, [
    'assigneeUserNames', 'assignee_user_names',
    'assigneeNames', 'assignee_names',
    'chargePersonName', 'charge_person_name',
    'responsibleUserName', 'responsible_user_name',
    'assigneeUserName', 'assignee_user_name',
    'assignee'
  ])
  const phones = firstNonEmpty(task, ['assigneePhones', 'assignee_phones'])

  return normalizeAssigneeList({ list, ids, names, phones })
}

/**
 * 提取任务的全部待办人 userId 数组（去重、去空）。
 * @param {Object} task
 * @returns {Array<string>}
 */
export function extractTaskAssigneeIds(task = {}) {
  const list = extractTaskAssignees(task)
  const ids = []
  for (let i = 0; i < list.length; i++) {
    const id = list[i].userId
    if (id && ids.indexOf(id) < 0) ids.push(id)
  }
  return ids
}

/**
 * 将待办人数组或任务对象格式化为顿号拼接的展示姓名（如「刘泽宁、王松」或「张三、李四」）。
 * @param {Array|Object} assigneesOrTask
 * @param {string} [fallback='']
 * @returns {string}
 */
export function formatAssigneeNames(assigneesOrTask, fallback = '') {
  const list = Array.isArray(assigneesOrTask)
    ? normalizeAssigneeList(assigneesOrTask)
    : extractTaskAssignees(assigneesOrTask)

  const names = []
  for (let i = 0; i < list.length; i++) {
    const name = cleanPersonName(list[i] && list[i].userName)
    if (name && names.indexOf(name) < 0) names.push(name)
  }
  return names.length ? names.join('、') : fallback
}

/**
 * 创建一份带有默认固定账号信息的消防设施隐患接收人副本。
 * @returns {Array<{userId: string|null, userName: string, phonenumber: string, phoneDisplay: string}>}
 */
export function createInitialFireAssignees() {
  return FIRE_HAZARD_FIXED_ASSIGNEES.map(item => ({
    userId: null,
    userName: item.userName,
    phonenumber: item.phonenumber,
    phoneDisplay: item.phoneDisplay
  }))
}

/**
 * 从人员检索/维保人接口结果中，为固定消防负责人匹配系统 userId。
 * 匹配优先级：
 *   ① 手机号精确一致（最可靠，跨同名零误判）；
 *   ② 候选人未返回手机号时，按姓名精确命中且候选集中无同名多账号冲突。
 *
 * @param {Array<Object>} candidates 候选用户行（来自 /issue/repairmen/list 或 /system/safety-appointment/page 等）
 * @param {Array<Object>} [currentList] 当前已有的 fireAssignees（保留此前已命中的 userId）
 * @returns {Array<{userId: string|null, userName: string, phonenumber: string, phoneDisplay: string}>}
 */
export function matchFixedFireAssignees(candidates = [], currentList = []) {
  const rows = Array.isArray(candidates) ? candidates : []
  const prevByPhone = new Map()
  if (Array.isArray(currentList)) {
    for (let i = 0; i < currentList.length; i++) {
      const entry = currentList[i]
      if (entry && entry.phonenumber && entry.userId) {
        prevByPhone.set(normalizePhoneDigits(entry.phonenumber), String(entry.userId))
      }
    }
  }

  const normalizedRows = []
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    if (!row || typeof row !== 'object') continue
    if (row.status && String(row.status).toLowerCase() !== 'active' && String(row.status) !== '0') continue
    const userId = normalizeSafeUserId(
      firstNonEmpty(row, ['userId', 'user_id', 'id'])
    )
    if (!userId) continue
    const userName = cleanPersonName(
      firstNonEmpty(row, ['nickName', 'userName', 'nick_name', 'user_name', 'realName', 'name'])
    )
    const phonenumber = normalizePhoneDigits(
      firstNonEmpty(row, ['phonenumber', 'phoneNumber', 'phone_number', 'phone', 'mobile', 'loginName'])
    )
    normalizedRows.push({ userId, userName, phonenumber })
  }

  return FIRE_HAZARD_FIXED_ASSIGNEES.map(fixed => {
    const targetPhone = fixed.phonenumber
    const prevId = prevByPhone.get(targetPhone) || null
    if (prevId) {
      return {
        userId: prevId,
        userName: fixed.userName,
        phonenumber: targetPhone,
        phoneDisplay: fixed.phoneDisplay
      }
    }

    // ① 手机号精确命中
    const byPhone = normalizedRows.find(item => item.phonenumber === targetPhone)
    if (byPhone) {
      return {
        userId: byPhone.userId,
        userName: fixed.userName,
        phonenumber: targetPhone,
        phoneDisplay: fixed.phoneDisplay
      }
    }

    // ② 候选未带手机号或手机号脱敏时：同姓名唯一账号命中（且不带其他人的明文手机号）
    const sameNameIds = []
    for (let i = 0; i < normalizedRows.length; i++) {
      const row = normalizedRows[i]
      if (row.userName !== fixed.userName) continue
      if (row.phonenumber && row.phonenumber !== targetPhone) continue
      if (sameNameIds.indexOf(row.userId) < 0) sameNameIds.push(row.userId)
    }
    const matchedId = sameNameIds.length === 1 ? sameNameIds[0] : null

    return {
      userId: matchedId,
      userName: fixed.userName,
      phonenumber: targetPhone,
      phoneDisplay: fixed.phoneDisplay
    }
  })
}
