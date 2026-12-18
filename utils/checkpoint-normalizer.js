/** 检查点归一化工具 */
import { extractCheckpointOwners, formatAssigneeNames } from '@/utils/task-assignees'

/** 依次尝试 keys，返回第一个非空值。 */
export function firstOf(source, keys = [], fallback = '') {
  if (!source || typeof source !== 'object') return fallback
  for (const key of keys) {
    const value = source[key]
    if (value !== undefined && value !== null && value !== '') return value
  }
  return fallback
}

/** 标准字段名 → 候选别名（按优先级排列） */
const FIELD_ALIASES = {
  // —— 主键与名称 ——
  checkpointId: ['checkpointId', 'checkpoint_id', 'checkPointId', 'id', 'pointId'],
  checkpointName: ['checkpointName', 'pointName', 'point_name', 'name'],

  // —— 归属（对齐后台：所属单位 / 所属楼宇 / 楼层）——
  // 单位名称：后台若以独立字段下发（unitName / orgName / companyName 等写法都认），
  // 缺失时由 normalizeCheckpoint 回退「所属部门」deptName —— 高校场景里两者同源。
  unitName: [
    'unitName', 'unit_name',
    'unitDeptName', 'unit_dept_name',
    'orgName', 'org_name',
    'companyName', 'company_name',
    'belongUnit', 'belong_unit'
  ],
  deptId: ['deptId', 'dept_id'],
  // dept 可能是嵌套对象（RuoYi 的 dept:{deptName}），由 toPlainText 取名称子字段
  deptName: ['deptName', 'dept_name', 'dept'],
  buildingId: ['buildingId', 'building_id'],
  // 后台管理端下发的楼宇名是 bcName（别名 bCName），App 端接口也可能用 buildingName，
  // 几种写法都要认，否则「按楼宇搜索」拿不到数据（见 getAddressMatchParts）。
  buildingName: ['buildingName', 'building_name', 'bcName', 'bCName', 'bCname', 'bcname', 'building'],
  // 楼宇原文（需求文档 §4.1）：与归一化后的 buildingName 可能不同，单列一个标准字段，
  // 由 getAddressMatchParts 单独参与匹配；展示仍只认 buildingName，避免两种写法混进名称串。
  sourceBuildingName: ['sourceBuildingName', 'source_building_name', 'sourceBuilding'],
  buildingFloor: ['buildingFloor', 'building_floor', 'floor'],

  // —— 位置与用途（对齐后台：房间号 / 检查点位置 / 房间用途 / 检查点等级）——
  roomNum: ['roomNum', 'room_num'],
  // physicalAddress（物理地址）同属需求文档 §4.1 的检索字段，按位置段纳入匹配。
  checkpointLocation: ['checkpointLocation', 'checkLocation', 'check_location', 'location', 'address', 'roomName', 'physicalAddress', 'physical_address'],
  pointPurposeId: ['pointPurposeId', 'point_purpose_id'],
  pointPurpose: ['pointPurpose', 'point_purpose', 'roomPurpose', 'room_purpose', 'pointDes', 'point_des'],
  pointLevelId: ['pointLevelId', 'point_level_id', 'level'],

  // —— 人员（对齐后台：责任人 / 二级责任人 / 学院领导）——
  responsibleUserId: ['responsibleUserId', 'responsible_user_id', 'chargePerson', 'charge_person', 'userId'],
  responsibleUserName: ['responsibleUserName', 'responsible_user_name', 'responsibleName', 'chargePersonName', 'charge_person_name', 'userName'],
  responsibleUserPhone: [
    'responsibleUserPhone', 'responsible_user_phone',
    'effectiveChargePersonPhone', 'effective_charge_person_phone',
    'chargePersonPhone', 'charge_person_phone',
    'sourceChargePersonPhone', 'sourcePhoneText', 'source_phone_text'
  ],
  responsibleLevel2UserId: ['responsibleLevel2UserId', 'responsible_level2_user_id', 'chargeSecondPerson', 'charge_second_person'],
  responsibleLevel2UserName: ['responsibleLevel2UserName', 'responsibleLevel2Name', 'chargeSecondPersonName', 'charge_second_person_name'],
  responsibleLevel2UserPhone: [
    'responsibleLevel2UserPhone', 'responsible_level2_user_phone',
    'chargeSecondPersonPhone', 'charge_second_person_phone'
  ],
  secretaryUserId: ['secretaryUserId', 'secretary_user_id', 'collegeLeaders', 'college_leaders'],
  secretaryUserName: ['secretaryUserName', 'secretaryName', 'collegeLeadersName', 'college_leaders_name'],
  secretaryUserPhone: [
    'secretaryUserPhone', 'secretary_user_phone',
    'collegeLeadersPhone', 'college_leaders_phone',
    'sourceLeaderPhoneText', 'source_leader_phone_text'
  ],

  statue: ['statue'],
  remark: ['remark'],

  // —— 检查要点 / 二维码 ——
  checkInspection: ['checkInspection', 'check_inspection', 'checkpointDesc'],
  qrCodeUrl: ['qrCodeUrl', 'qr_code_url'],

  // —— 维保人 ——
  maintainer: ['maintainer', 'maintenancePerson', 'maintenance_person', 'maintenanceUserName', 'maintenance_user_name']
}

/** 标准字段名清单（供外部遍历／断言使用） */
export const CHECKPOINT_FIELDS = Object.keys(FIELD_ALIASES)

/** 解包响应体，取出真正的检查点对象。 */
export function unwrapCheckpoint(data) {
  if (Array.isArray(data)) return data[0] || {}
  if (!data || typeof data !== 'object') return {}
  return data.checkpoint || data.checkpointInfo || data.detail || data
}

/**
 * 归一化单个检查点对象。
 * @param {object} raw      原始数据（任意来源）
 * @param {object} fallback 兜底数据，仅在 raw 缺失该字段时使用
 * @returns {object} 统一字段名的检查点对象
 */
export function normalizeCheckpoint(raw = {}, fallback = {}) {
  const source = unwrapCheckpoint(raw)
  const base = (fallback && typeof fallback === 'object') ? fallback : {}
  const result = {}

  for (const key of CHECKPOINT_FIELDS) {
    const fallbackValue = base[key] !== undefined ? base[key] : ''
    result[key] = firstOf(source, FIELD_ALIASES[key], fallbackValue)
  }

  // —— 兼容别名 ——
  // checkpoint.vue 的 FIELDS 与模板仍在读 pointPurposeDisplay / floor / checkpointDesc，
  // 这里同步输出，使 F2 接入时无需改动既有模板即可正确渲染。
  result.pointPurposeDisplay = result.pointPurpose
  result.floor = result.buildingFloor
  result.checkpointDesc = result.checkInspection

  // 楼宇只认楼宇字段（见 FIELD_ALIASES.buildingName）。若后端把它下发成对象
  // （building: { name }），取出纯名称，避免展示成 "[object Object]"。
  result.buildingName = toPlainText(result.buildingName)

  // 部门同理：可能是 dept:{deptName} 形态，压成纯名称后再参与单位名称兜底
  result.deptName = toPlainText(result.deptName)

  // 单位名称兜底：后台没有独立的下发字段时，用「所属部门」顶位。
  // 这样「单位名称」既可被搜索命中，也能作为名称首段参与拼接，不会出现整段缺失。
  result.unitName = toPlainText(result.unitName).trim()
  if (!result.unitName) result.unitName = toPlainText(result.deptName).trim()

  // —— 多检查点负责人归一化 ——
  // 兼容结构化数组（responsibleUsers）、平行数组及逗号/顿号分隔字符串，
  // 同时把单字符串展示名 responsibleUserName 统一为顿号拼接、单 ID 落到首位有效值。
  const responsibleUsers = extractCheckpointOwners(source, base)
  const responsibleUserIds = responsibleUsers.map(item => item.userId).filter(Boolean)
  const formattedOwnerNames = formatAssigneeNames(responsibleUsers)
  result.responsibleUsers = responsibleUsers
  result.responsibleUserIds = responsibleUserIds
  if (responsibleUserIds.length) {
    result.responsibleUserId = responsibleUserIds[0]
  }
  if (formattedOwnerNames) {
    result.responsibleUserName = formattedOwnerNames
  }
  if (!result.responsibleUserPhone && responsibleUsers.length) {
    const ownerPhones = responsibleUsers.map(item => item.phonenumber).filter(Boolean)
    if (ownerPhones.length) {
      result.responsibleUserPhone = ownerPhones.join(' / ')
    }
  }

  // 保留原始对象，便于兜底
  result._raw = source
  return result
}

/** 把可能是对象/数组的字段值压成纯文本（取 name 类子字段，兜底空串）。 */
function toPlainText(value) {
  if (value === undefined || value === null) return ''
  if (typeof value === 'string' || typeof value === 'number') return String(value)
  if (Array.isArray(value)) return value.map(toPlainText).filter(Boolean).join(' ')
  if (typeof value === 'object') {
    return toPlainText(
      firstOf(value, ['buildingName', 'deptName', 'bcName', 'bCName', 'name', 'label', 'text'], '')
    )
  }
  return ''
}

/** 楼层 → 「2层」；已带「层」则不重复拼接。 */
export function formatFloorText(floor) {
  if (floor === undefined || floor === null || floor === '') return ''
  const text = toPlainText(floor).trim()
  if (!text) return ''
  return /层$/.test(text) ? text : `${text}层`
}

/**
 * 完整名称串（**无分隔符**）：单位名称 + 所属楼宇 + 房间号。
 *
 * 用途：现场用户习惯连写，如「理科群1号楼C204」「软件学院C204」。
 * 逐段比对时这类输入三段都不完全落入某一段，会整条落空 —— 必须有一份整串做兜底。
 *
 * ★ 只拼三段名称字段，**不含**检查点名称与检查点位置：
 *   否则"房间名命中"会顺着整串被抬进地址层，打乱「地址优先于房间名」的既有排序。
 *
 * 相邻连写全部覆盖：整串本身包含 `单位+楼宇` 与 `楼宇+房间号` 两个子串，
 * 因此只需这一份，不必为每种组合各拼一条。
 */
export function formatCheckpointFullText(checkpoint = {}) {
  const cp = checkpoint || {}
  const pieces = [
    getCheckpointUnitName(cp),
    getCheckpointBuildingName(cp),
    toPlainText(cp.roomNum).trim()
  ]
  const out = []
  const seen = new Set()
  for (let i = 0; i < pieces.length; i++) {
    const piece = pieces[i]
    if (!piece) continue
    if (seen.has(piece)) continue
    seen.add(piece)
    out.push(piece)
  }
  return out.join('')
}

/**
 * 首尾拼接串（**单位名称 + 房间号**，跳过楼宇）。
 *
 * 覆盖「软件学院C204」这类跳段连写：它既不落在任何单段里，
 * 也不被顺序整串（单位+楼宇+房间号）包含，必须单独给一份。
 * 单位或房间号缺失时返回空串（不参与匹配）。
 */
export function formatCheckpointEdgeText(checkpoint = {}) {
  const cp = checkpoint || {}
  const unit = getCheckpointUnitName(cp)
  const room = toPlainText(cp.roomNum).trim()
  if (!unit || !room || unit === room) return ''
  return unit + room
}

/**
 * 地址匹配用片段（顺序即优先级）：单位 → 楼宇 → 楼层 → 房间号 → 位置 → 顺序整串 → 首尾整串。
 * 只做去空、去重，不做拼接，便于给每个片段单独评「完全/前缀/包含」。
 *
 * ★ 单位名称必须在首位：搜索框的输入可能是「计算机学院」「理科群1号楼」「C204」
 *   任意一条，三段都要各自参评，否则按单位搜索会零结果。
 * ★ 末位两个整串只作兜底：它们排最后，同等级命中时不会被优先采用（见 bestPartInTier），
 *   正常情况下前面的逐段匹配已经命中，只有连写输入才会走到这里。
 * @returns {Array<{ field: string, text: string }>}
 */
export function getAddressMatchParts(checkpoint = {}) {
  const cp = checkpoint || {}
  const candidates = [
    { field: 'unitName', text: getCheckpointUnitName(cp) },
    { field: 'buildingName', text: toPlainText(cp.buildingName).trim() },
    // 楼宇原文排在同段之后：与 buildingName 同值时被 seen 去重，不同值时多一次比对机会
    { field: 'buildingName', text: toPlainText(cp.sourceBuildingName).trim() },
    { field: 'buildingFloor', text: formatFloorText(cp.buildingFloor) },
    { field: 'roomNum', text: toPlainText(cp.roomNum).trim() },
    { field: 'checkpointLocation', text: toPlainText(cp.checkpointLocation).trim() },
    { field: 'fullText', text: formatCheckpointFullText(cp) },
    { field: 'fullText', text: formatCheckpointEdgeText(cp) }
  ]

  const seen = new Set()
  return candidates.filter(part => {
    if (!part.text) return false
    if (seen.has(part.text)) return false
    seen.add(part.text)
    return true
  })
}

/**
 * 取「单位名称」：优先独立字段（unitName），缺失时回退「所属部门」（deptName）。
 *
 * 兜底是必要的一层：现网检查点数据里单位信息多数只落在 deptName，
 * 若不回退，单位段会恒为空——既拼不出完整名称，也搜不到。
 */
export function getCheckpointUnitName(checkpoint = {}) {
  const cp = checkpoint || {}
  const unit = toPlainText(cp.unitName).trim()
  if (unit) return unit
  return toPlainText(cp.deptName).trim()
}

/** 地址层级分隔符（按需求示例「理科群1号楼·C204」不加空格） */
export const ADDRESS_SEPARATOR = '·'

/**
 * 取「所属楼宇」用于展示：**只认楼宇字段**（buildingName / bcName / bCName / 嵌套 building.name）。
 *
 * 明确不从「检查点位置」「房间用途」推导楼宇。
 * 实测数据里位置字段常写成「教室」「机房」这类**房间用途**，
 * 一旦拿来顶楼宇位，列表首列就会变成「教室·B103」，既不是地址也误导用户。
 * 楼宇没有就是没有，该位留空（同时由 api 层触发一次补齐）。
 */
export function getCheckpointBuildingName(checkpoint = {}) {
  const cp = checkpoint || {}
  return toPlainText(cp.buildingName).trim()
}

/**
 * 按固定层级顺序拆出地址片段：单位名称 → 所属楼宇 → 房间号。
 *
 * 规则是硬约束，不满足就不出现：
 * 1. 首位是「单位名称」，缺失则整段省略（不拿楼宇/用途顶位）；
 * 2. 次位只能是「所属楼宇」，楼宇缺失时该位直接省略（不拿楼层/用途顶位）；
 * 3. 楼层不进入展示；
 * 4. 末位是「房间号」，缺失则省略。
 *
 * @returns {Array<{ level: 'unitName'|'buildingName'|'roomNum', text: string }>}
 */
export function getCheckpointAddressLevels(checkpoint = {}) {
  const cp = checkpoint || {}
  const unit = getCheckpointUnitName(cp)
  const building = getCheckpointBuildingName(cp)
  const roomNum = toPlainText(cp.roomNum).trim()

  const levels = []
  if (unit) levels.push({ level: 'unitName', text: unit })
  if (building) levels.push({ level: 'buildingName', text: building })
  if (roomNum) levels.push({ level: 'roomNum', text: roomNum })
  return levels
}

/**
 * 地址展示文案（即「检查点名称」，同时用作候选行主标题）：
 * 严格按「单位名称·所属楼宇·房间号」输出，如 `计算机学院·理科群1号楼·C204`。
 * 三段全部缺失时退回检查点名称字段，保证不出现空行。
 */
export function formatCheckpointAddress(checkpoint = {}) {
  const cp = checkpoint || {}
  const text = getCheckpointAddressLevels(cp)
    .map(item => item.text)
    .join(ADDRESS_SEPARATOR)
  if (text) return text
  return toPlainText(cp.checkpointName).trim()
}

/**
 * 房间信息展示文案（候选行副标题）：检查点名称 · 房间用途。
 *
 * 规则：**副标题必须有内容**，去重只做必要的那一层——检查点名称与地址里的
 * 房间号完全相同时不重复展示；此时若用途也为空，仍然回落显示检查点名称
 * （宁可重复一次，也不留空行）。没有任何名称/用途时才为空。
 */
export function formatCheckpointRoomLabel(checkpoint = {}) {
  const cp = checkpoint || {}
  const name = toPlainText(cp.checkpointName).trim()
  const purpose = toPlainText(cp.pointPurpose).trim()
  const roomNum = toPlainText(cp.roomNum).trim()

  const parts = []
  // 名称与房间号一字不差时，主标题已经写过它，副标题让位给用途
  if (name && name !== roomNum) parts.push(name)
  // 用途与名称重复、或名称里已含该用途（如「C204教室」+「教室」）时不再重复
  if (purpose && purpose !== name && !name.includes(purpose)) parts.push(purpose)
  // 兜底：上面全被去重掉时，至少把检查点名称显示出来，保证副标题不空
  if (!parts.length && name) parts.push(name)

  return parts.join(ADDRESS_SEPARATOR)
}

/** 检查点是否可在 APP 端选择。 */
export function isCheckpointSelectable(checkpoint) {
  if (!checkpoint) return false
  const id = checkpoint.checkpointId
  if (id === undefined || id === null || id === '') return false
  return String(checkpoint.statue) !== '1'
}

/** 解包列表响应，取出数组。 */
export function normalizeListResponse(data) {
  if (Array.isArray(data)) return data
  if (!data || typeof data !== 'object') return []
  const list = data.records || data.list || data.rows || data.items
    || data.checkpointList || data.checkpoints || data.data
  return Array.isArray(list) ? list : []
}

/**
 * 归一化列表响应：解包 + 逐项归一化 + 过滤无效项。
 * @param {*} data
 * @param {object} options
 * @param {boolean} options.selectableOnly 是否只保留可选（未停用）检查点，默认 false
 */
export function normalizeCheckpointList(data, options = {}) {
  const list = normalizeListResponse(data)
    .map(item => normalizeCheckpoint(item))
    .filter(item => item.checkpointId || item.checkpointName)

  return options.selectableOnly ? list.filter(isCheckpointSelectable) : list
}
