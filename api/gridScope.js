import request from '@/utils/request'
import config from '@/config'
import { getDeptCheckpointList, getSelectableCheckpointPool } from '@/api/checkpoint'
import storage from '@/utils/storage'
import constant from '@/utils/constant'

function unwrap(res) {
  if (res === null || res === undefined) return null
  if (typeof res === 'object' && res.data !== undefined) return res.data
  return res
}

function cleanStr(val) {
  if (val === undefined || val === null) return ''
  const s = String(val).trim()
  return (s === 'null' || s === 'undefined') ? '' : s
}

/** 后端尚未部署 grid-scope 模块（404 / 405）时按未配置范围平滑降级 */
export function isGridScopeUnsupportedError(error) {
  const code = Number(error && (error.bizCode || error.statusCode || error.code))
  return code === 404 || code === 405
}

/** 是否为固定检查范围越权拦截（HTTP 200 + code:403 或 HTTP 403） */
export function isGridScopeForbiddenError(error) {
  const code = Number(error && (error.bizCode || error.statusCode || error.code))
  return code === 403
}

/** 内存缓存（按 userId + deptId 隔离，5 分钟 TTL），避免日检表频繁刷新时重复拉取全院检查点候选池 */
const PREVIEW_CACHE_TTL = 5 * 60 * 1000
let previewPoolCache = {
  key: '',
  at: 0,
  list: []
}

export function resetGridScopePreviewCache() {
  previewPoolCache = { key: '', at: 0, list: [] }
}

const PREFERRED_PURPOSE_RANK = [
  '实训室',
  '实验室',
  '机房',
  '机房教室',
  '办公室',
  '学生用房',
  '学生宿舍',
  '宿舍'
]

function purposeRankOf(purpose) {
  const idx = PREFERRED_PURPOSE_RANK.indexOf(purpose)
  return idx >= 0 ? idx : PREFERRED_PURPOSE_RANK.length
}

/**
 * 从当前账号所属部门的真实检查点列表中挑选代表性负责检查点：
 *   1) 优先保留当前登录用户本人担任点位负责人的检查点（最多 2 个）；
 *   2) 其余按「教学/实验/办公多场景优先 + 跨楼宇分布 + 房间号互异」选取，保证真机演示覆盖面与真实跳转能力。
 */
export function selectPreviewScopeCheckpoints(rawList, options = {}) {
  const list = Array.isArray(rawList) ? rawList : []
  const maxPoints = Math.max(1, Number(options.maxPoints) > 0 ? Number(options.maxPoints) : 6)
  const currentUserId = cleanStr(options.userId)
  const currentUserName = cleanStr(options.userName)
  const fallbackDeptId = cleanStr(options.deptId)
  const fallbackDeptName = cleanStr(options.deptName)
  const isOfficer = cleanStr(options.roleKey) === 'safety_officer'

  const valid = []
  const seenCpIds = new Set()
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i]
    if (!item || typeof item !== 'object') continue
    if (Number(item.delFlag) === 1 || Number(item.statue) === 1) continue
    const checkpointId = cleanStr(item.checkpointId || item.id)
    if (!checkpointId || seenCpIds.has(checkpointId)) continue
    const buildingName = cleanStr(item.buildingName || item.bcName || item.bCName || item.sourceBuildingName)
    const roomNum = cleanStr(item.roomNum || item.pointName || item.checkpointName || item.physicalAddress)
    if (!buildingName || !roomNum || /^\d+$/.test(buildingName)) continue
    seenCpIds.add(checkpointId)
    valid.push({
      raw: item,
      checkpointId,
      buildingName,
      roomNum,
      purpose: cleanStr(item.pointPurpose || item.roomPurpose),
      ownerId: cleanStr(item.chargePerson || item.responsibleUserId),
      ownerName: cleanStr(
        item.effectiveChargePersonName
        || item.chargePersonName
        || item.responsibleUserName
        || item.informationChargeName
      ),
      ownerPhone: cleanStr(
        item.effectiveChargePersonPhone
        || item.chargePersonPhone
        || item.responsiblePhone
        || item.sourcePhoneText
      )
    })
  }

  if (!valid.length) return []

  valid.sort((a, b) => {
    const aOwn = (currentUserId && a.ownerId === currentUserId) ? 0 : 1
    const bOwn = (currentUserId && b.ownerId === currentUserId) ? 0 : 1
    if (aOwn !== bOwn) return aOwn - bOwn
    const pr = purposeRankOf(a.purpose) - purposeRankOf(b.purpose)
    if (pr !== 0) return pr
    return a.checkpointId.localeCompare(b.checkpointId)
  })

  const chosen = []
  const chosenIds = new Set()
  const usedRooms = new Set()
  const usedCombos = new Set()

  const tryPick = (cand, requireUniqueCombo, requireUniqueRoom) => {
    if (chosen.length >= maxPoints || chosenIds.has(cand.checkpointId)) return false
    const roomKey = cand.roomNum.toLowerCase()
    const comboKey = `${cand.buildingName}::${cand.purpose}`
    if (requireUniqueRoom && usedRooms.has(roomKey)) return false
    if (requireUniqueCombo && usedCombos.has(comboKey)) return false
    chosen.push(cand)
    chosenIds.add(cand.checkpointId)
    usedRooms.add(roomKey)
    usedCombos.add(comboKey)
    return true
  }

  // 第一轮：本人负责点位优先（最多 2 个）
  let ownPicked = 0
  for (let i = 0; i < valid.length && ownPicked < 2 && chosen.length < maxPoints; i += 1) {
    if (currentUserId && valid[i].ownerId === currentUserId) {
      if (tryPick(valid[i], false, true)) ownPicked += 1
    }
  }
  // 第二轮：楼宇×用途组合不重复且房间号不重复
  for (let i = 0; i < valid.length && chosen.length < maxPoints; i += 1) {
    tryPick(valid[i], true, true)
  }
  // 第三轮：仅要求房间号不重复
  for (let i = 0; i < valid.length && chosen.length < maxPoints; i += 1) {
    tryPick(valid[i], false, true)
  }
  // 第四轮：兜底补足条数
  for (let i = 0; i < valid.length && chosen.length < maxPoints; i += 1) {
    tryPick(valid[i], false, false)
  }

  return chosen.map(c => {
    const raw = c.raw
    const unitName = cleanStr(raw.unitName || raw.deptName || fallbackDeptName)
    const deptName = cleanStr(raw.deptName || raw.unitName || fallbackDeptName)
    const unitId = cleanStr(raw.deptId || fallbackDeptId)
    const responsibleName = c.ownerName || currentUserName
    const responsibleUserId = c.ownerId || currentUserId
    const assignedUserName = isOfficer ? (responsibleName || currentUserName) : currentUserName
    const assignedUserId = isOfficer ? (responsibleUserId || currentUserId) : currentUserId
    return {
      checkpointId: c.checkpointId,
      pointName: cleanStr(raw.pointName || raw.checkpointName || c.roomNum) || c.roomNum,
      unitId,
      unitName,
      deptName,
      buildingName: c.buildingName,
      roomNum: c.roomNum,
      roomPurpose: c.purpose,
      responsibleUserId,
      responsibleName,
      responsiblePhone: c.ownerPhone,
      assignedUserId,
      assignedUserName,
      checkMode: 'UNSCANNED_PENDING',
      scanned: false,
      hasHazard: false
    }
  })
}

async function fetchPreviewChecklistFallback(params = {}) {
  const previewCfg = config && config.gridScopePreview
  if (!previewCfg || previewCfg.enabled !== true) return null

  const userId = cleanStr(storage.get(constant.id))
  const userName = cleanStr(storage.get(constant.name))
  const deptId = cleanStr(storage.get(constant.deptId))
  const deptName = cleanStr(storage.get(constant.deptName))
  const cacheKey = `${userId}:${deptId}`
  const now = Date.now()

  let rawList = []
  if (previewPoolCache.key === cacheKey && previewPoolCache.list.length > 0 && (now - previewPoolCache.at) < PREVIEW_CACHE_TTL) {
    rawList = previewPoolCache.list
  } else {
    const [pool, deptRes] = await Promise.all([
      getSelectableCheckpointPool('', '').catch(() => ({ list: [] })),
      getDeptCheckpointList({ silent: true }).catch(() => null)
    ])
    const poolList = Array.isArray(pool && pool.list) ? pool.list : []
    const deptRows = Array.isArray(deptRes && deptRes.rows)
      ? deptRes.rows
      : (deptRes && deptRes.data && Array.isArray(deptRes.data.rows) ? deptRes.data.rows : [])
    rawList = deptRows.concat(poolList)
    if (rawList.length > 0) {
      previewPoolCache = { key: cacheKey, at: now, list: rawList }
    }
  }

  const items = selectPreviewScopeCheckpoints(rawList, {
    maxPoints: previewCfg.maxPoints,
    userId,
    userName,
    deptId,
    deptName,
    roleKey: params && params.roleKey
  })
  if (!items.length) return null

  return {
    scopeConfigured: true,
    localPreview: true,
    totalCount: items.length,
    items
  }
}

/**
 * 获取当日固定检查清单与实时三态进度
 * @param {Object} [params] { date?, gridUserId?, roleKey? }
 * @param {Object} [options] { silent?, disablePreview? }
 */
export function getTodayChecklist(params = {}, options = {}) {
  const query = {}
  if (params && params.date) query.date = String(params.date).trim()
  if (params && params.gridUserId) query.gridUserId = String(params.gridUserId).trim()
  if (params && params.roleKey) query.roleKey = String(params.roleKey).trim()
  return request({
    url: '/safety/grid-scope/today-checklist',
    method: 'get',
    params: query,
    silent: !!(options && options.silent === true)
  }).then(unwrap).catch(async err => {
    if (isGridScopeUnsupportedError(err) && !(options && options.disablePreview === true)) {
      try {
        const preview = await fetchPreviewChecklistFallback(query)
        if (preview && preview.scopeConfigured === true) {
          return preview
        }
      } catch (previewErr) {
        console.warn('[gridScope] 真机预览检查点候选池加载失败，回退自由模式:', previewErr)
      }
    }
    throw err
  })
}

/**
 * 获取本人固定检查点基础清单（只读查看 / 不含当日进度）
 * @param {Object} [params] { roleKey? }
 * @param {Object} [options] { silent? }
 */
export function getMyGridScope(params = {}, options = {}) {
  const query = {}
  if (params && params.roleKey) query.roleKey = String(params.roleKey).trim()
  return request({
    url: '/safety/grid-scope/mine',
    method: 'get',
    params: query,
    silent: !!(options && options.silent === true)
  }).then(unwrap)
}
