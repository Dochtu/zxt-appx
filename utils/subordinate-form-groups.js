import { getSafetyRole, normalizeRole } from '@/utils/safety-role'
import { readFormId } from '@/utils/safety-daily-summary'
import { pickPhoneField } from '@/utils/phone-call-core'

const SUBMITTER_PHONE_FIELDS = [
  'submitUserPhone',
  'submitterPhone',
  'inspectorPhone',
  'phone',
  'phonenumber',
  'userPhone',
  'mobile',
  'createByPhone'
]

const FALLBACK_SUBMITTER_NAME = '未记录提交人'

function text(value) {
  return value === undefined || value === null ? '' : String(value).trim()
}

function safeId(value) {
  if (value === undefined || value === null) return ''
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || !Number.isSafeInteger(value)) return ''
    return String(value)
  }
  return String(value).trim()
}

function firstNonEmpty(candidates) {
  for (let i = 0; i < candidates.length; i += 1) {
    const val = text(candidates[i])
    if (val) return val
  }
  return ''
}

function firstSafeId(candidates) {
  for (let i = 0; i < candidates.length; i += 1) {
    const val = safeId(candidates[i])
    if (val) return val
  }
  return ''
}

function resolveRoleName(roleKey, rawRoleName) {
  const name = text(rawRoleName)
  if (name) return name
  const role = roleKey ? getSafetyRole(roleKey) : null
  return role ? role.name : ''
}

function resolveDeptName(item) {
  if (!item || typeof item !== 'object') return ''
  return firstNonEmpty([
    item.deptName,
    item.scopeName,
    item.dept && item.dept.deptName
  ])
}

function avatarCharOf(name) {
  const cleaned = text(name).replace(/\s+/g, '')
  if (!cleaned) return '员'
  return cleaned.slice(-1)
}

/**
 * 归一化后端下发的下级人员名单，去重并补齐稳定分组键。
 * @param {Array} rawList
 * @returns {Array<{ key: string, userId: string, name: string, roleKey: string, roleName: string, deptName: string }>}
 */
export function normalizeSubordinateRoster(rawList) {
  const list = Array.isArray(rawList) ? rawList : []
  const result = []
  const byKey = Object.create(null)

  for (let i = 0; i < list.length; i += 1) {
    const item = list[i]
    if (!item || typeof item !== 'object') continue

    const userId = firstSafeId([item.userId, item.submitUserId, item.id])
    const name = firstNonEmpty([item.userName, item.nickName, item.submitUserName, item.name])
    const roleKey = normalizeRole(item.roleKey || item.submitRoleKey || item.positionKey)
    const roleName = resolveRoleName(roleKey, item.roleName || item.submitRoleName || item.positionName)
    const deptName = resolveDeptName(item)
    const phone = pickPhoneField(item, SUBMITTER_PHONE_FIELDS)

    if (!userId && !name) continue

    const key = userId
      ? 'uid:' + userId
      : 'name:' + name + (roleKey ? '|' + roleKey : '')

    if (byKey[key]) {
      const existing = byKey[key]
      if (!existing.name && name) existing.name = name
      if (!existing.roleKey && roleKey) existing.roleKey = roleKey
      if (!existing.roleName && roleName) existing.roleName = roleName
      if (!existing.deptName && deptName) existing.deptName = deptName
      if (!existing.phone && phone) existing.phone = phone
      continue
    }

    const entry = {
      key,
      userId,
      name: name || roleName || FALLBACK_SUBMITTER_NAME,
      roleKey,
      roleName,
      deptName,
      phone
    }
    byKey[key] = entry
    result.push(entry)
  }

  return result
}

/**
 * 从单条表单记录中提取提交人身份与展示信息。
 * @param {Object} row
 * @returns {{ userId: string, name: string, hasExplicitName: boolean, roleKey: string, roleName: string, deptName: string }}
 */
export function extractSubmitterInfo(row) {
  if (!row || typeof row !== 'object') {
    return {
      userId: '',
      name: FALLBACK_SUBMITTER_NAME,
      hasExplicitName: false,
      roleKey: '',
      roleName: '',
      deptName: '',
      phone: ''
    }
  }

  const userId = firstSafeId([row.submitUserId, row.userId, row.createById, row.submitById])
  const roleKey = normalizeRole(row.submitRoleKey || row.roleKey || '')
  const roleName = resolveRoleName(roleKey, row.submitRoleName || row.roleName)
  const explicitName = firstNonEmpty([
    row.submitUserName,
    row.createByName,
    row.submitByName,
    row.createBy
  ])
  const deptName = resolveDeptName(row)
  const phone = pickPhoneField(row, SUBMITTER_PHONE_FIELDS)

  return {
    userId,
    name: explicitName || roleName || FALLBACK_SUBMITTER_NAME,
    hasExplicitName: !!explicitName,
    roleKey,
    roleName,
    deptName,
    phone
  }
}

/**
 * 读取单条表单用于排序的时间文本（提交时间优先，其次更新/创建/周期起始日）。
 * @param {Object} row
 * @returns {string}
 */
export function formSortTimeOf(row) {
  if (!row || typeof row !== 'object') return ''
  return firstNonEmpty([
    row.submitTime,
    row.updateTime,
    row.createTime,
    row.periodStart,
    row.periodText
  ])
}

/**
 * 将已提交表单与（可选）后端下级名单合并，按提交人分类成栏目。
 * @param {Array} rows
 * @param {Array} [roster]
 * @returns {Array<Object>}
 */
export function groupFormsBySubmitter(rows, roster = []) {
  const normalizedRoster = normalizeSubordinateRoster(roster)
  const buckets = []
  const byKey = Object.create(null)
  const byUserId = Object.create(null)
  const byName = Object.create(null)

  function indexBucketName(bucket) {
    if (!bucket.name) return
    if (!byName[bucket.name]) byName[bucket.name] = []
    if (byName[bucket.name].indexOf(bucket) === -1) {
      byName[bucket.name].push(bucket)
    }
  }

  function createBucket(seed) {
    const bucket = {
      key: seed.key,
      userId: seed.userId || '',
      name: seed.name || FALLBACK_SUBMITTER_NAME,
      roleKey: seed.roleKey || '',
      roleName: seed.roleName || '',
      deptName: seed.deptName || '',
      phone: seed.phone || '',
      fromRoster: !!seed.fromRoster,
      rosterIndex: typeof seed.rosterIndex === 'number' ? seed.rosterIndex : Number.MAX_SAFE_INTEGER,
      items: []
    }
    buckets.push(bucket)
    byKey[bucket.key] = bucket
    if (bucket.userId) byUserId[bucket.userId] = bucket
    indexBucketName(bucket)
    return bucket
  }

  for (let i = 0; i < normalizedRoster.length; i += 1) {
    const person = normalizedRoster[i]
    createBucket({
      key: person.key,
      userId: person.userId,
      name: person.name,
      roleKey: person.roleKey,
      roleName: person.roleName,
      deptName: person.deptName,
      phone: person.phone,
      fromRoster: true,
      rosterIndex: i
    })
  }

  const formList = Array.isArray(rows) ? rows : []
  for (let i = 0; i < formList.length; i += 1) {
    const row = formList[i]
    if (!row || typeof row !== 'object') continue

    const info = extractSubmitterInfo(row)
    let bucket = null

    if (info.userId) {
      bucket = byUserId[info.userId] || null
      if (!bucket) {
        const nameCandidates = (byName[info.name] || []).filter(item =>
          !item.userId && (!item.roleKey || !info.roleKey || item.roleKey === info.roleKey)
        )
        if (nameCandidates.length === 1) {
          bucket = nameCandidates[0]
          bucket.userId = info.userId
          byUserId[info.userId] = bucket
        }
      }
      if (!bucket) {
        bucket = createBucket({
          key: 'uid:' + info.userId,
          userId: info.userId,
          name: info.name,
          roleKey: info.roleKey,
          roleName: info.roleName,
          deptName: info.deptName,
          phone: info.phone,
          fromRoster: false
        })
      }
    } else {
      const candidates = byName[info.name] || []
      if (candidates.length === 1) {
        bucket = candidates[0]
      } else if (candidates.length > 1 && info.roleKey) {
        const roleMatched = candidates.filter(item => item.roleKey === info.roleKey)
        if (roleMatched.length === 1) bucket = roleMatched[0]
      }

      if (!bucket) {
        const fallbackKey = info.hasExplicitName
          ? 'name:' + info.name + (info.roleKey ? '|' + info.roleKey : '')
          : 'unknown:' + (info.roleKey || 'submitter')
        bucket = byKey[fallbackKey] || createBucket({
          key: fallbackKey,
          userId: '',
          name: info.name,
          roleKey: info.roleKey,
          roleName: info.roleName,
          deptName: info.deptName,
          phone: info.phone,
          fromRoster: false
        })
      }
    }

    bucket.items.push(row)
    if (!bucket.roleKey && info.roleKey) bucket.roleKey = info.roleKey
    if (!bucket.roleName && info.roleName) bucket.roleName = info.roleName
    if (!bucket.deptName && info.deptName) bucket.deptName = info.deptName
    if (!bucket.phone && info.phone) bucket.phone = info.phone
  }

  const nameCounts = Object.create(null)
  for (let i = 0; i < buckets.length; i += 1) {
    const b = buckets[i]
    nameCounts[b.name] = (nameCounts[b.name] || 0) + 1

    b.items.sort((a, other) => {
      const timeDiff = formSortTimeOf(other).localeCompare(formSortTimeOf(a))
      if (timeDiff !== 0) return timeDiff
      return readFormId(other).localeCompare(readFormId(a))
    })
    b.count = b.items.length
    b.hasSubmitted = b.items.length > 0
    b.latestTime = b.items.length ? formSortTimeOf(b.items[0]) : ''
  }

  const result = buckets.map((b, index) => {
    const duplicateName = nameCounts[b.name] > 1
    const suffix = duplicateName
      ? (b.deptName || b.roleName || (b.userId ? b.userId.slice(-4) : String(index + 1)))
      : ''
    const displayName = suffix ? `${b.name}（${suffix}）` : b.name
    return {
      key: b.key,
      userId: b.userId,
      name: b.name,
      displayName,
      avatarText: avatarCharOf(b.name),
      roleKey: b.roleKey,
      roleName: b.roleName,
      deptName: b.deptName,
      phone: b.phone || '',
      fromRoster: b.fromRoster,
      rosterIndex: b.rosterIndex,
      count: b.count,
      hasSubmitted: b.hasSubmitted,
      latestTime: b.latestTime,
      items: b.items
    }
  })

  result.sort((a, b) => {
    if (a.hasSubmitted !== b.hasSubmitted) return a.hasSubmitted ? -1 : 1
    if (a.hasSubmitted && b.hasSubmitted) {
      const timeDiff = b.latestTime.localeCompare(a.latestTime)
      if (timeDiff !== 0) return timeDiff
      if (b.count !== a.count) return b.count - a.count
      return a.name.localeCompare(b.name, 'zh-CN')
    }
    return a.rosterIndex - b.rosterIndex
  })

  return result.map(({ rosterIndex, ...rest }) => rest)
}

/**
 * 翻页合并去重（按 formId 去重，缺失主键的行保留）。
 * @param {Array} existing
 * @param {Array} incoming
 * @returns {Array}
 */
export function appendUniqueForms(existing, incoming) {
  const base = Array.isArray(existing) ? existing : []
  const extra = Array.isArray(incoming) ? incoming : []
  const seen = Object.create(null)
  const merged = []

  for (let i = 0; i < base.length; i += 1) {
    const row = base[i]
    const id = readFormId(row)
    if (id) {
      if (seen[id]) continue
      seen[id] = true
    }
    merged.push(row)
  }

  for (let i = 0; i < extra.length; i += 1) {
    const row = extra[i]
    const id = readFormId(row)
    if (id) {
      if (seen[id]) continue
      seen[id] = true
    }
    merged.push(row)
  }

  return merged
}
