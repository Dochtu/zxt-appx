/** 安全检查管理处 —— 角色与权限层级定义 */

// 「三张表的负责人」集合的唯一真源在表单登记处（见 isFormOwnerRole 注释）：
// 本文件不另抄一份角色名单，避免新增/调整表的归属时两处漂移。
import { isFormOwnerRole } from '@/utils/safety-forms'

// 三种权限层级（由低到高）
export const SAFETY_PERMISSION_LEVELS = [
  { level: 1, key: 'execute', name: '执行层', desc: '负责日常检查与信息上报' },
  { level: 2, key: 'summary', name: '汇总层', desc: '负责汇总下级检查内容并生成阶段报告' },
  { level: 3, key: 'decision', name: '决策层', desc: '负责终审与月调度汇总、归档' }
]

/**
 * 角色定义。
 *
 * ★ 这里曾经有一个 `page` 字段，指向 `/pages/safetyInspection/<role>/index`。
 *   uni-app x 迁移时那 4 个页面已删除（它们的实际内容只是
 *   `<SafetyRoleForm role-key="x" :identity-shown="true" />` 的薄壳，唯一入口是管理员在
 *   工作台点角色卡片），字段随之删掉 —— 留着会让后来者以为还有路由可跳。
 *   现在的行为见 pages/work/index.uvue 的 openRole()：管理员在页内用底部卡片打开该角色表单。
 */
export const SAFETY_ROLES = [
  {
    key: 'safety_officer',
    name: '安全员',
    level: 1,
    // ★ 2026-11-17：两个动作并存 —— 整改反馈的审核仍归安全员（11-13 的定位），
    //   日检表则从"自己填"改为"汇总网格员的表后提交"（11-17 后端契约）。
    //   措辞上不写「审核网格员的日检表」—— 日检表是提交即确认，没有审核/签字环节。
    duty: '负责区域巡查、上报隐患并审核网格员的整改反馈；汇总网格员提交的日检表后提交给安全总监，同时填写本表（提交即确认，无需上级签字）',
    tableName: '日检表（第一种表格）',
    icon: 'compose',
    color: '#1d6df2'
  },
  {
    // ★ 2026-11-17：本角色原名「网核员」，业务口径统一为「网格员」。
    //   key 保持 network_inspector 不动：它已写进后端角色字典（ROLE_...）、
    //   历史 contentJson 的 submitRoleKey 与本地留档桶名，改 key 需要数据迁移。
    //   职责为两段并存：11-13 起承担检查点整改反馈，11-17 起承担日检表填报。
    key: 'network_inspector',
    name: '网格员',
    level: 1,
    // 「小安全员」：界面与操作流程与安全员**完全一致**（同一张表、同一组按钮），
    // 唯一区别是链上位置 —— 他提交的日检表直接进安全员，没有下级可汇总。
    // tableName 与安全员保持同一口径：岗位表是同一张，不能因为填报人不同就换个名字。
    duty: '作为检查点负责人处理派给自己的整改任务（提交整改说明和照片，由任务发起人审核）；每日按网格巡查、填写日检表并提交给上级安全员汇总',
    tableName: '日检表（第一种表格）',
    icon: 'camera-filled',
    color: '#2f8f5b'
  },
  {
    key: 'safety_director',
    name: '安全总监',
    level: 2,
    duty: '查看安全员与网格员提交的日检表（提交即确认，无需你签字）；据本周日检内容填写周巡表并提交（提交即确认，无需上级签字）',
    tableName: '周巡表（第二种表格）',
    icon: 'list',
    color: '#db6d36'
  },
  {
    key: 'first_responsible',
    name: '第一责任人',
    level: 3,
    duty: '查看安全总监提交的周巡表（提交即确认，无需你签字）；汇总本月周巡表，填写月调度表并提交',
    tableName: '月调度表（第三种表格，可保存本地）',
    icon: 'checkbox-filled',
    color: '#d93b33'
  }
]

/** 严格单链：角色 key → 它的**唯一**直接下级角色 key 数组。 */
export const SAFETY_PUBLISH_CHAIN = {
  first_responsible: ['safety_director'],
  safety_director: ['safety_officer'],
  safety_officer: ['network_inspector']
}

/** 上级表：角色 key → 它的**唯一**直接上级角色 key。 */
export const SAFETY_SUPERVISOR_CHAIN = {
  network_inspector: 'safety_officer',
  safety_officer: 'safety_director',
  safety_director: 'first_responsible',
  first_responsible: ''
}

const SAFETY_ROLE_ALIAS = {
  primary_responsible: 'first_responsible',
  grid_member: 'network_inspector',
  school_primary_responsible: 'first_responsible',
  school_safety_director: 'safety_director',
  school_safety_officer: 'safety_officer',
  school_grid_member: 'network_inspector'
}

// 归一化单个角色标识：去空格、去 ROLE_ 前缀、转小写，并兼容新标准/校级别名
export function normalizeRole(value) {
  if (value === undefined || value === null) return ''
  const raw = String(value).trim().toLowerCase().replace(/^role_/, '')
  return SAFETY_ROLE_ALIAS[raw] || raw
}

// 按 key 取角色定义
export function getSafetyRole(key) {
  const normalized = normalizeRole(key)
  return SAFETY_ROLES.find(item => item.key === normalized) || null
}

// 取权限层级定义
export function getPermissionLevel(level) {
  const value = Number(level)
  return SAFETY_PERMISSION_LEVELS.find(item => item.level === value) || null
}

// 当前用户 roles（字符串数组）中，是否命中指定安全角色
export function hasSafetyRole(roles, key) {
  if (!Array.isArray(roles)) return false
  const target = normalizeRole(key)
  return roles.some(item => normalizeRole(item) === target)
}

export function resolveSafetyRoles(roles) {
  if (!Array.isArray(roles)) return []
  return SAFETY_ROLES.filter(item => hasSafetyRole(roles, item.key))
}

// 用于入口列表的展示数据（附带层级名称）
export function getSafetyRoleEntries() {
  return SAFETY_ROLES.map(item => {
    const level = getPermissionLevel(item.level)
    return {
      ...item,
      levelName: level ? level.name : '',
      levelDesc: level ? level.desc : ''
    }
  })
}

/**
 * 取某个角色的「直接下级」角色定义（角色定义数组，含 levelName / levelDesc）。
 * @param {string} roleKey 发布者角色 key（可为空 / 未知 → 返回空数组）
 * @returns {Array} 角色定义数组；链尾（网格员）或未知角色返回 []
 */
export function getDirectSubordinateRoles(roleKey) {
  const key = normalizeRole(roleKey)
  const targets = key ? (SAFETY_PUBLISH_CHAIN[key] || []) : []
  if (!targets.length) return []
  return getSafetyRoleEntries().filter(item => targets.indexOf(item.key) !== -1)
}

/**
 * 取某个角色的**直接上级**角色定义。
 * @param {string} roleKey 下级角色 key
 * @returns {Object|null} 角色定义；无上级 / 未知角色返回 null
 */
export function getSupervisorRole(roleKey) {
  const key = normalizeRole(roleKey)
  const supervisorKey = key ? (SAFETY_SUPERVISOR_CHAIN[key] || '') : ''
  if (!supervisorKey) return null
  return getSafetyRole(supervisorKey) || null
}

/**
 * 取某个角色的直接上级角色 key（字符串形态，便于比较与传参）。
 * @param {string} roleKey 下级角色 key
 * @returns {string} 上级角色 key；链顶 / 未知角色返回 ''
 */
export function getSupervisorRoleKey(roleKey) {
  const key = normalizeRole(roleKey)
  return key ? (SAFETY_SUPERVISOR_CHAIN[key] || '') : ''
}

/**
 * 取某个角色的**所有下级**角色 key（沿链路逐级展开，不含自己）。
 * <p>
 * 与 {@link getDirectSubordinateRoles} 的区别：那个**只降一级**（下发任务的对象只能是一级），
 * 这个用于「上级能查哪些人交的表」—— 第一责任人要连安全员的日检表一起看，
 * 只按直接下级取会漏掉两跳以下的表。
 * @param {string} roleKey 上级角色 key
 * @returns {Array<string>} 由近及远的角色 key；链尾 / 未知角色返回 []
 */
export function getAllSubordinateRoleKeys(roleKey) {
  const key = normalizeRole(roleKey)
  if (!key) return []
  const out = []
  const seen = { [key]: true }
  let frontier = (SAFETY_PUBLISH_CHAIN[key] || []).slice()
  // 链路是单链，理论上不会成环；仍用 seen 兜底，避免配置写错时死循环
  while (frontier.length) {
    const next = []
    frontier.forEach((item) => {
      const child = normalizeRole(item)
      if (!child || seen[child]) return
      seen[child] = true
      out.push(child)
      ;(SAFETY_PUBLISH_CHAIN[child] || []).forEach(grand => next.push(grand))
    })
    frontier = next
  }
  return out
}

// 权限等级 → 页面显示状态

/** 管理类角色：不属于安全四级体系，但需要能进入全部角色界面 */
export const SAFETY_ADMIN_ROLES = ['admin', 'super_admin', 'superadmin', 'safety_leader']

/** 页面显示状态枚举（值同时用作样式类名后缀，改动需同步 pages/work/index.uvue 的样式） */
export const SAFETY_PERMISSION_STATE = {
  ASSIGNED: 'assigned',
  ADMIN: 'admin',
  UNRECOGNIZED: 'unrecognized',
  UNASSIGNED: 'unassigned',
  ANONYMOUS: 'anonymous'
}

const PLACEHOLDER_ROLE = 'default'

export function isSafetyPlaceholderRole(value) {
  return normalizeRole(value) === PLACEHOLDER_ROLE
}

/** 当前账号是否持有管理类角色（可进入全部角色界面） */
export function hasSafetyAdminRole(roles) {
  if (!Array.isArray(roles)) return false
  return roles.some(item => SAFETY_ADMIN_ROLES.indexOf(normalizeRole(item)) !== -1)
}

// 给角色定义补上层级中文名（resolveSafetyRoles 返回的是 SAFETY_ROLES 原始项，不含 levelName）
function withLevelInfo(item) {
  const level = getPermissionLevel(item.level)
  return {
    ...item,
    levelName: level ? level.name : '',
    levelDesc: level ? level.desc : ''
  }
}

/**
 * 各权限层级「能做什么」。
 * @param {number} level 权限层级
 * @param {string} [roleKey] 角色 key。
 * @returns {{ canPublish: boolean, canFill: boolean, summary: string }}
 */
export function getLevelCapability(level, roleKey) {
  const value = Number(level)
  const subordinates = getDirectSubordinateRoles(roleKey)

  if (value >= 3) {
    return { canPublish: true, canFill: true, summary: '可向安全总监下发任务、查看周巡表（提交即确认）、汇总形成月调度表并提交' }
  }
  if (value === 2) {
    return { canPublish: true, canFill: true, summary: '可向安全员下发任务、查看日检表（提交即确认）、汇总填写周巡表并提交（提交即确认）' }
  }
  if (value === 1) {
    // ★ 同层级（执行层）有两个身份，能力不同，判据是「链上有没有直接下级」：
    //   · 安全员（有网格员）→ 汇总下级日检表后提交，仍可自己发起现场检查；
    //   · 网格员（链尾）    → 发起现场检查、填写日检表并提交给安全员。
    //   这里不按 roleKey 硬编码分支，避免新增/调整链路时与本函数分叉。
    if (subordinates.length) {
      const subNames = subordinates.map(item => item.name).join('、')
      return {
        canPublish: true,
        canFill: true,
        summary: `负责巡查上报、审核${subNames}的整改反馈；可向${subNames}下发任务，并把其提交的日检表汇总后提交（提交即确认）`
      }
    }
    // 链尾执行身份：没有下级可下发，但「每日派发任务」通过日检表内的「＋ 安全检查」入口完成，
    // 不体现在角色级的 canPublish 上（canPublish 的口径是"能否给下级角色派任务"）。
    return {
      canPublish: false,
      canFill: true,
      summary: '可在日检表内发起现场检查并填写提交，交上级安全员汇总；作为检查点负责人办理派给自己的整改任务（提交即确认）'
    }
  }
  return { canPublish: false, canFill: false, summary: '' }
}

/**
 * 把当前账号的 roles 解析成「页面显示状态」。
 * @param {Array} roles 当前用户角色列表（调用方从 store 取，见 useUserStore().roles）
 */
export function resolveSafetyPermissionState(roles) {
  const list = Array.isArray(roles) ? roles : []
  // 过滤掉 null / undefined / 空白串：后端偶发下发空元素时不应被算作「有一个角色」
  const rawRoles = list
    .filter(item => item !== null && item !== undefined && String(item).trim() !== '')
    .map(item => String(item).trim())

  const accountKey = resolveAccountRoleKey(rawRoles)
  let matchedRoles = resolveSafetyRoles(rawRoles).map(withLevelInfo)
  if (accountKey && matchedRoles.some(item => item.key === accountKey)) {
    matchedRoles = matchedRoles.filter(item => item.key === accountKey)
  }

  const isAdmin = hasSafetyAdminRole(rawRoles)
  const isPlaceholderOnly = rawRoles.length > 0 && rawRoles.every(isSafetyPlaceholderRole)

  let state
  if (matchedRoles.length) {
    state = SAFETY_PERMISSION_STATE.ASSIGNED
  } else if (isAdmin) {
    state = SAFETY_PERMISSION_STATE.ADMIN
  } else if (!rawRoles.length) {
    state = SAFETY_PERMISSION_STATE.ANONYMOUS
  } else if (isPlaceholderOnly) {
    state = SAFETY_PERMISSION_STATE.UNASSIGNED
  } else {
    state = SAFETY_PERMISSION_STATE.UNRECOGNIZED
  }

  // 多角色时以最高层级为准（第一责任人兼职安全员 → 按第一责任人的权限）
  const topRole = matchedRoles.length
    ? matchedRoles.reduce((acc, item) => (item.level > acc.level ? item : acc), matchedRoles[0])
    : null
  const level = topRole ? topRole.level : 0
  // ★ 能力与下级都必须带上 topRole.key：安全员的下发权来自「同层级特批」，
  //   只传 level 会把它判成「无下发权」，与下方 subordinates 非空互相矛盾。
  const capability = getLevelCapability(level, topRole ? topRole.key : '')
  const subordinates = topRole ? getSubordinateRoles(topRole.level, topRole.key) : []

  return {
    state,
    rawRoles,
    matchedRoles,
    isAdmin,
    isPlaceholderOnly,
    level,
    levelInfo: topRole ? getPermissionLevel(topRole.level) : null,
    topRole,
    subordinates,
    canPublish: subordinates.length > 0,
    canFill: capability.canFill,
    capabilitySummary: capability.summary
  }
}

/**
 * 「安全检查管理处」页面应当展示哪些角色入口 —— 页面显示逻辑的唯一来源。
 * @param {Array} roles 当前用户角色列表
 * @returns {Object} resolveSafetyPermissionState 的结果，外加 entries / accountKey / accountRole
 */
export function getVisibleSafetyRoleEntries(roles) {
  const accountKey = resolveAccountRoleKey(roles)
  const permission = resolveSafetyPermissionState(roles)
  const all = getSafetyRoleEntries()

  if (permission.state === SAFETY_PERMISSION_STATE.ADMIN) {
    return {
      ...permission,
      accountKey: '',
      accountRole: null,
      entries: all.map(item => ({ ...item, isSelf: false }))
    }
  }

  if (permission.state === SAFETY_PERMISSION_STATE.ASSIGNED && accountKey) {
    const entry = all.find(item => item.key === accountKey) || null
    return {
      ...permission,
      accountKey,
      accountRole: entry,
      entries: entry ? [{ ...entry, isSelf: true }] : []
    }
  }

  return { ...permission, accountKey: '', accountRole: null, entries: [] }
}

/**
 * 账号唯一身份 key：命中的安全角色中层级最高者；同层级取 SAFETY_ROLES 的声明顺序靠前者。
 * @param {Array} roles 当前账号的角色列表（后端原始值）
 * @returns {string} 角色 key；账号未命中任何安全角色时返回 ''
 */
export function resolveAccountRoleKey(roles) {
  const matched = resolveSafetyRoles(roles)
  if (!matched.length) return ''
  // reduce 在相等时保留 acc → 即保留声明顺序更靠前的那个，结果稳定可预期
  return matched.reduce((acc, item) => (item.level > acc.level ? item : acc), matched[0]).key
}

/**
 * 而不是 store 的原始 roles。
 * @param {Array} roles
 * @returns {Array<string>}
 */
export function resolveAccountRoles(roles) {
  const list = Array.isArray(roles) ? roles : []
  const accountKey = resolveAccountRoleKey(list)
  // 没有安全角色可收窄（管理员等账号的权限与身份无关）
  if (!accountKey) return list
  // 命中安全角色 → 收窄为唯一身份，但把管理类角色原样带过去（管理员排查能力不缩水）
  const adminRoles = list.filter(item => SAFETY_ADMIN_ROLES.indexOf(normalizeRole(item)) !== -1)
  return adminRoles.concat([accountKey])
}

/**
 * 顶部「身份信息」展示文案 —— 「我的账号是什么身份」的一句话答案。
 * @param {Array} roles 当前账号角色列表
 * @returns {string} 例：「安全员」「管理员」「未分配安全检查身份」「未登录」
 */
export function getAccountIdentityText(roles) {
  const { state, topRole } = resolveSafetyPermissionState(roles)

  if (topRole) return topRole.name

  if (state === SAFETY_PERMISSION_STATE.ADMIN) return '管理员'
  if (state === SAFETY_PERMISSION_STATE.ANONYMOUS) return '未登录'
  if (state === SAFETY_PERMISSION_STATE.UNASSIGNED) return '未分配安全检查身份'
  return '身份未识别'
}

/**
 * 顶部 AppHeader / 「我的」页资料卡上的**职称**文案（展示口径，可为空）。
 * <p>
 * 口径：只有「三张表的负责人」身份（网格员 / 安全员 / 安全总监 / 第一责任人）才显示职称；
 * 其余身份 —— 管理员、未分配、未识别、未登录 —— 一律返回 `''`，
 * 由调用方**整行不渲染**，既不占位留白，也不再显示「管理员 / 未分配安全检查身份 / 身份未识别」这类兜底文案。
 * <p>
 * 与 {@link getAccountIdentityText} 的分工：那个是「这个账号到底是什么身份」的诊断口径
 * （必须把未识别 / 未分配如实说出来，供实施排查），这里是**对外展示**口径，宁缺勿错。
 * @param {Array} roles 当前账号角色列表
 * @returns {string} 例：「安全员」；不属于三类负责人身份时返回 ''
 */
export function getAccountRoleTitle(roles) {
  const { topRole } = resolveSafetyPermissionState(roles)
  if (!topRole || !isFormOwnerRole(topRole.key)) return ''
  return topRole.name
}

// 严格单链下发（上级 → 唯一直接下级）

/**
 * 取所有可下发给的角色 ——  现为「唯一直接下级」（0 或 1 个）。
 * @param {number} level 发布者所在层级。
 * @param {string} [roleKey] 发布者角色 key。
 * @returns {Array} 角色定义数组（含 levelName / levelDesc）；无下发对象返回 []
 */
export function getSubordinateRoles(level, roleKey) {
  // 不做 level 归一与比较：链的定义才是唯一真源。
  // 保留形参是为了让既有调用点（getLevelCapability / resolvePublishTargets 等）不必改签名。
  return getDirectSubordinateRoles(roleKey)
}

/**
 * 当前账号实际可发布的角色。
 * @param {Array<string>} roles 当前用户角色列表（调用方从 store 取）
 * @returns {{ level: number, role: Object|null, subordinates: Array }}
 */
export function resolvePublishTargets(roles) {
  const matched = resolveSafetyRoles(roles)
  if (!matched.length) {
    return { level: 0, role: null, subordinates: [] }
  }
  const top = matched.reduce((acc, item) => (item.level > acc.level ? item : acc), matched[0])
  const levelInfo = getPermissionLevel(top.level)
  return {
    level: top.level,
    role: {
      ...top,
      levelName: levelInfo ? levelInfo.name : '',
      levelDesc: levelInfo ? levelInfo.desc : ''
    },
    // ★ 必须传 top.key：链上「安全员 → 网格员」是同层级的，只传 level 会判成无下发权
    subordinates: getSubordinateRoles(top.level, top.key)
  }
}

// 单链下发的错误文案（唯一真源）
