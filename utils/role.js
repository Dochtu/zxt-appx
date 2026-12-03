/** 角色常量与「角色判定」的唯一入口。 */

// 层级数据（安全四角色的 level）与「可下发给谁」的关系来自单一来源 utils/safety-role.js，
// 本文件不重复维护角色清单。依赖方向是单向的：safety-role.js 不引用本文件，不会形成循环。
import { resolvePublishTargets, resolveAccountRoleKey } from '@/utils/safety-role'
import { isFormOwnerRole } from '@/utils/safety-forms'

/** 角色 key（小写归一后的形式，与后端返回的 roleKey / roles 元素比较） */
export const ROLE = {
  /** 管理员 */
  ADMIN: 'admin',
  /** 安全处领导 */
  SAFETY_LEADER: 'safety_leader',
  /** 学院领导 */
  COLLEGE_LEADER: 'college_leader',
  SUPER_ADMIN: 'super_admin',
  SUPER_ADMIN_LEGACY: 'superadmin'
}

/** 可查看「我发起的任务」（原「问题台账」）的**管理类**角色集合。 */
export const LEDGER_VIEW_ROLES = [
  ROLE.ADMIN,
  ROLE.SUPER_ADMIN,
  ROLE.SUPER_ADMIN_LEGACY
]

/**
 * 角色归一：任何输入（字符串 / 数字 / null / undefined）都折成可直接比较的小写字符串。
 * @param {*} role 单个角色项
 * @returns {string} 小写字符串；空值返回 ''
 */
export function normalizeRole(role) {
  if (role === null || role === undefined) return ''
  return String(role).toLowerCase()
}

/**
 * @param {Array} roles 当前用户角色列表（调用方从 store 取，见 useUserStore().roles）
 * @param {Array} roles 当前用户角色列表（调用方从 store 取，见 useUserStore().roles）
 * @param {Array<string>} targets 目标角色 key 列表
 * @returns {boolean}
 */
export function hasAnyRole(roles, targets) {
  const list = Array.isArray(roles) ? roles : []
  const wanted = Array.isArray(targets) ? targets : []
  if (!wanted.length) return false

  return list.some(role => wanted.includes(normalizeRole(role)))
}

/**
 * 是否可查看「我发起的任务」入口（原「问题台账」）。
 *
 * 判据两条（任一成立即可）：
 *  1. 管理类角色（能看全量）；
 *  2. 链上有下级 —— 他能给别人派任务。
 *
 * ★ 2026-11-17 补第三条：**三张表的负责人**即使链尾无下级也要能看。
 *   网格员是链尾（`SAFETY_PUBLISH_CHAIN.network_inspector` 为空），但当天要发起
 *   现场安全检查任务，任务发起后看不到自己的台账等于"派出去就不管了"，
 *   与「每日派发任务」的职责直接矛盾。
 * @param {Array} roles
 * @returns {boolean}
 */
export function canViewLedger(roles) {
  if (hasAnyRole(roles, LEDGER_VIEW_ROLES)) return true
  if (resolvePublishTargets(roles).subordinates.length > 0) return true
  return isFormOwnerRole(resolveAccountRoleKey(roles))
}
