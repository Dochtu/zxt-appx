/** 检查表「谁能看 / 谁能确认」的守卫 —— 唯一真源 */

import { getSafetyForm } from '@/utils/safety-forms'
import { needsUpperConfirm, submitsAsConfirmed } from '@/utils/inspection-constant'
import {
  getSafetyRole,
  getSupervisorRoleKey,
  normalizeRole,
  resolveAccountRoleKey,
  resolveSafetyPermissionState
} from '@/utils/safety-role'

/** 角色 key → 展示名（认不出时原样透出，不编造） */
function roleNameOf(roleKey) {
  const key = normalizeRole(roleKey)
  if (!key) return ''
  const role = getSafetyRole(key)
  return role ? role.name : key
}

/** 表类型 → 展示名（认不出时原样透出，不编造） */
export function formDisplayNameOf(formKey) {
  const form = getSafetyForm(formKey)
  if (form) return form.name || form.title || String(formKey || '')
  return formKey === undefined || formKey === null ? '' : String(formKey)
}

/**
 * 取某张表的**提交角色** key。
 *
 * 一张表可能有多个提交身份（2026-11-17 起日检表 = 安全员 + 网格员）：
 *  · 传了 `roleKey` 且它确实属于该表 → 返回它（"我以什么身份交的"）；
 *  · 未传 / 不属于该表 → 返回 `roleKeys[0]`（表的**主归属身份**）。
 *
 * 为什么保留 `roleKeys[0]` 兜底：`/aggregate`、默认提交角色这类后端场景
 * 分不清身份，只能有一张表对应一个角色时，取登记顺序靠前的那个是稳定且可预期的。
 * @param {string} formKey daily | weekly | monthly
 * @param {string} [roleKey] 当前身份 key
 * @returns {string} '' = 表不存在 / 未登记提交角色
 */
export function resolveSubmitRoleKeyOfForm(formKey, roleKey) {
  const form = getSafetyForm(formKey)
  if (!form || !Array.isArray(form.roleKeys) || !form.roleKeys.length) return ''
  const keys = form.roleKeys.map(normalizeRole)
  const mine = normalizeRole(roleKey || '')
  if (mine && keys.indexOf(mine) !== -1) return mine
  return keys[0]
}

/**
 * 取某张表的**期望确认人**角色 key —— 「只能由上一级确认」的判定依据。
 * @param {string} formKey daily | weekly | monthly
 * @returns {string} 恒为 ''：日检表 / 周巡表「提交即确认」，月调度表链顶无上级
 *   （2026-10-28 起周巡表也并入「提交即确认」，故这里不再有非空分支）
 */
export function resolveExpectedConfirmerRoleKey(formKey) {
  // 三张表都不进入确认环节 —— 判定仍走 needsUpperConfirm，避免与策略常量脱钩
  if (!needsUpperConfirm(formKey)) return ''
  const submitRoleKey = resolveSubmitRoleKeyOfForm(formKey)
  if (!submitRoleKey) return ''
  return getSupervisorRoleKey(submitRoleKey)
}

/**
 * 解析「当前账号能否确认 / 驳回这张表」。
 * @param {Object} detail GET /inspectionForm/detail 的响应（可为 null）
 * @param {Object} [ctx]
 * @param {Array<string>} [ctx.roles] 当前账号角色列表（store.roles）
 */
export function resolveConfirmEligibility(detail, ctx = {}) {
  const roles = Array.isArray(ctx.roles) ? ctx.roles : []
  // 单账号单身份：账号唯一身份由 roles 现算（历史多角色账号取层级最高者），
  // 不再接受外部传入的"生效身份"参数
  const accountRoleKey = resolveAccountRoleKey(roles)
  const permission = resolveSafetyPermissionState(roles)
  const isAdmin = permission.isAdmin === true

  const base = {
    allowed: false,
    reason: '',
    expectedRoleKey: '',
    actualRoleKey: '',
    levelSkipped: false,
    isAdmin,
    accountRoleKey,
    expectedRoleName: '',
    actualRoleName: ''
  }

  if (!detail) {
    return { ...base, reason: '记录不存在，无法确认' }
  }

  const formKey = detail.formKey || ''
  const expected = resolveExpectedConfirmerRoleKey(formKey)
  const actual = normalizeRole(detail.targetRoleKey || '')

  const expectedRoleName = roleNameOf(expected)
  const actualRoleName = roleNameOf(actual)

  const withRoles = {
    ...base,
    expectedRoleKey: expected,
    actualRoleKey: actual,
    expectedRoleName,
    actualRoleName
  }

  // ② 该表没有确认环节
  //    · 日检表：提交即生效（2026-10-26 取消安全总监签字确认）；
  //    · 周巡表：提交即生效（2026-10-28 取消第一责任人签字确认）；
  //    · 月调度表：第一责任人提交后本环节即完成，链顶无上级。
  //    ★ 措辞不要写「本地保存并留痕」—— 那描述的是旧的实现；
  //      现在三张表都走 POST /submit 落库，「提交即终态」才是它真实的样子。
  if (!expected) {
    if (submitsAsConfirmed(formKey)) {
      return {
        ...withRoles,
        reason: `${formDisplayNameOf(formKey)}提交即生效，无需上级签字确认`
      }
    }
    const submitRoleKey = resolveSubmitRoleKeyOfForm(formKey)
    const submitRoleName = roleNameOf(submitRoleKey) || '提交人'
    return {
      ...withRoles,
      reason: `该表由「${submitRoleName}」提交后即完成，没有上级确认环节`
    }
  }

  // ③ 记录的接收角色必须等于推导值 —— 不等就是越级 / 错配的脏数据
  //    ★ 这一档同时服务于"数据排查"：把两个角色名都报出来，实施才能定位。
  //    ★ 接收角色为空（后端未回填）时不阻断：确认动作本身由 confirmRoleKey 兜底为期望值。
  if (actual && actual !== expected) {
    return {
      ...withRoles,
      levelSkipped: true,
      reason: `该记录的接收角色为「${actualRoleName}」，与应确认人「${expectedRoleName}」不一致（疑似跨级），请联系管理员核对数据`
    }
  }

  // ④ 我必须是期望确认人（角色级判据，与记录字段无关）
  const myKey = normalizeRole(accountRoleKey)
  const iAmExpected = myKey !== '' && myKey === expected

  // ⑤ 管理员豁免（可代确认，但仅限 ③ 已通过的情况）
  if (isAdmin && !iAmExpected) {
    return { ...withRoles, allowed: true, reason: '' }
  }

  if (!iAmExpected) {
    const myRoleName = roleNameOf(accountRoleKey) || '当前身份'
    return {
      ...withRoles,
      reason: `该表须由「${expectedRoleName}」确认，当前身份（${myRoleName}）无权确认`
    }
  }

  return { ...withRoles, allowed: true, reason: '' }
}

/** 内部小工具：纯数字 ID 判定（与 utils/task-detail.js#looksLikeId 同口径） */
function looksLikeNumericId(value) {
  return /^\d+$/.test(String(value == null ? '' : value).trim())
}

/* ============================================================================
 * 列表层辅助：待我确认列表里哪些条目是"接收角色异常"的脏数据
 * ==========================================================================*/

/**
 * 判断一条待确认记录是否为**接收角色错配**（越级）。
 * @param {Object} item 列表行（与详情同构）
 * @returns {boolean}
 */
export function isMisroutedRecord(item) {
  if (!item) return false
  const expected = resolveExpectedConfirmerRoleKey(item.formKey || '')
  if (!expected) return false
  const actual = normalizeRole(item.targetRoleKey || '')
  return actual !== '' && actual !== expected
}
