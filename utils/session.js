/** 登录态失效的统一处理模块（会话过期 / 被其他设备顶下线 / 账号异常） */

import { removeToken } from '@/utils/auth'
import storage from '@/utils/storage'
import { reLaunchToLogin } from '@/utils/routes'

/** 失效原因枚举（与后端 `data.authFailReason` 取值逐字一致，勿改大小写） */
export const AUTH_FAIL = {
  EXPIRED: 'EXPIRED',
  KICKED: 'KICKED_OUT',
  DISABLED: 'DISABLED',
  INVALID: 'INVALID'
}

const KNOWN_REASONS = Object.values(AUTH_FAIL)

/** 视为鉴权失效的业务码：401 为常规，4011 为后端可选的独立顶号码 */
const AUTH_FAIL_CODES = [401, 4011]

/** 一次性失效原因：登录页据此展示「您已被强制下线」等说明 */
export const AUTH_FAIL_REASON_KEY = 'auth_fail_reason'
export const AUTH_FAIL_AT_KEY = 'auth_fail_at'

/** 本地登录态已清除的全局事件（供角标等模块按需监听） */
export const AUTH_SESSION_CLEARED_EVENT = 'auth:session-cleared'

/** 各原因的兜底文案（登录页根据一次性原因展示，不再在本模块弹窗） */
export const AUTH_FAIL_MESSAGE = {
  [AUTH_FAIL.EXPIRED]: '无效的会话，或者会话已过期，请重新登录。',
  [AUTH_FAIL.KICKED]: '账号已在其他设备登录，当前设备已退出，请重新登录。',
  [AUTH_FAIL.DISABLED]: '账号已被禁用，请联系管理员。',
  [AUTH_FAIL.INVALID]: '登录信息已变更，请重新登录。'
}

/**
 * 失效处理互斥锁：并发 401 只清态 + 跳转一次。
 *
 * ★ 这里**不再弹窗**，原因（2026-11-03 审计 P0-3）：
 *   旧实现把「清态 + 跳登录」挂在 `openDialog()` 的 Promise 上，而弹窗组件
 *   `<app-dialog/>` 只在部分页面挂载；在 notice/ledger/todo/dailyReview/archive 等
 *   11 个没有宿主的页面上 Promise 永不 resolve → 锁永远不释放，
 *   之后所有 401 既不清态也不跳登录、连提示都没有，用户只能杀进程。
 *
 *   现在改为：直接清态 + 直接 reLaunch 登录页；失效原因写入 storage，
 *   由登录页 onLoad 用 consumeAuthFailReason() 展示，交互路径与原弹窗一致。
 */
let authRedirecting = false

/** 本地登录态清理钩子（角标等由 store 注入） */
const cleanupHooks = []

/**
 * 注册本地登录态清理钩子。
 * @param {Function} fn 同步执行，抛错会被吞掉，不影响主清理流程
 */
export function registerLoginStateCleanup(fn) {
  if (typeof fn === 'function' && cleanupHooks.indexOf(fn) === -1) {
    cleanupHooks.push(fn)
  }
}

/**
 * 判断业务码是否属于鉴权失效
 * @param {number|string} code
 * @returns {boolean}
 */
export function isAuthFailCode(code) {
  return AUTH_FAIL_CODES.indexOf(Number(code)) !== -1
}

/**
 * 从响应中归一化失效原因。
 * @param {Object} body 业务响应体
 * @param {Object} header 响应头（uni.request 的 res.header）
 * @returns {string} AUTH_FAIL 中的枚举值
 */
export function resolveAuthFailReason(body, header = {}) {
  const data = body && body.data && typeof body.data === 'object' ? body.data : {}
  const fromBody = data.authFailReason
  const fromHeader = header && (header['X-Auth-Fail-Reason'] || header['x-auth-fail-reason'])
  const raw = fromBody || fromHeader
  const reason = typeof raw === 'string' ? raw.trim().toUpperCase() : ''

  if (KNOWN_REASONS.indexOf(reason) !== -1) return reason
  if (body && Number(body.code) === 4011) return AUTH_FAIL.KICKED
  return AUTH_FAIL.EXPIRED
}

/**
 * 登出必须清掉的「按账号隔离的本机数据」前缀。
 * ★ 这些都是**上一账号的业务副本**，留着会让下一账号直接看到别人处理到哪一步：
 *   - notice_read_keys(:userId)  通知已读缓存（utils/notice-read.js）
 *   - task_detail_              任务详情缓存（utils/task-detail.js，键=task_detail_<userId>_<id>，
 *                               旧版本的无账号键 task_detail_<id> 也一并清掉）
 *   - safety-form-draft:        检查表草稿（utils/safety-form-page.js，含 formId/formStatus/formVersion，
 *                               不清则 B 账号会恢复 A 的草稿并覆盖 A 的记录）
 *   - safety-form-period:       检查表周期标记（utils/safety-form-period.js）
 * 只写字符串字面量、不 import 上述模块：它们依赖链会绕回本文件形成循环依赖。
 */
const LOGOUT_STORAGE_PREFIXES = [
  'notice_read_keys',
  'task_detail_',
  'safety-form-draft:',
  'safety-form-period:'
]

/**
 * 清除本地登录态（同步、不依赖网络）。
 * @param {string} reason 失效原因，传入时会落盘供登录页一次性提示；主动登出传空
 */
export function clearLoginState(reason = '') {
  try {
    if (reason && KNOWN_REASONS.indexOf(reason) !== -1) {
      uni.setStorageSync(AUTH_FAIL_REASON_KEY, reason)
      uni.setStorageSync(AUTH_FAIL_AT_KEY, Date.now())
    }
    removeToken()
    storage.clean()
    // 按前缀全清（含历史遗留的无账号键）：漏清任何一种，都会表现为
    // 「换账号后看到上一个账号的已读状态 / 任务详情 / 未提交草稿」。
    try {
      const info = uni.getStorageInfoSync()
      const keys = (info && info.keys) || []
      keys
        .filter(key => LOGOUT_STORAGE_PREFIXES.some(prefix => key.indexOf(prefix) === 0))
        .forEach(key => uni.removeStorageSync(key))
    } catch (e) {
      LOGOUT_STORAGE_PREFIXES.forEach(prefix => uni.removeStorageSync(prefix))
    }
  } catch (error) {
    console.warn('[session] 清除本地登录态失败:', error)
  }

  // 钩子单独 try：任一钩子异常不得中断其余清理
  cleanupHooks.forEach(fn => {
    try {
      fn()
    } catch (error) {
      console.warn('[session] 登录态清理钩子执行失败:', error)
    }
  })

  try {
    uni.$emit(AUTH_SESSION_CLEARED_EVENT, { reason })
  } catch (error) {
    // 事件无监听者或环境不支持时忽略
  }
}

/**
 * 读取并清除一次性失效原因（登录页 onLoad 调用）。
 * @returns {string} 失效原因，无记录返回 ''
 */
export function consumeAuthFailReason() {
  let reason = ''
  try {
    reason = uni.getStorageSync(AUTH_FAIL_REASON_KEY) || ''
    uni.removeStorageSync(AUTH_FAIL_REASON_KEY)
    uni.removeStorageSync(AUTH_FAIL_AT_KEY)
  } catch (error) {
    reason = ''
  }
  return KNOWN_REASONS.indexOf(reason) !== -1 ? reason : ''
}

/** 清除一次性失效原因（登录成功时调用，避免残留到下一次会话） */
export function clearAuthFailReason() {
  try {
    uni.removeStorageSync(AUTH_FAIL_REASON_KEY)
    uni.removeStorageSync(AUTH_FAIL_AT_KEY)
  } catch (error) {
    // ignore
  }
}

/**
 * 统一处理鉴权失效：清态 + 跳登录页（同步、无 UI 依赖、不会挂起）。
 *
 * @param {string} reason AUTH_FAIL 枚举
 * @param {Object} options { silent: boolean }
 *   silent 只影响「是否额外提示」，**不影响失效处理本身**：
 *   轮询类静默请求先撞到 401 时同样必须清态并跳登录页，否则 token 已失效
 *   但界面看起来一切正常，直到用户点某个非静默接口才爆发。
 */
export function handleAuthFailure(reason, options = {}) {
  const normalized = KNOWN_REASONS.indexOf(reason) !== -1 ? reason : AUTH_FAIL.EXPIRED

  // 并发 401：只处理一次，避免重复 reLaunch 把登录页压进页面栈
  if (authRedirecting) return
  authRedirecting = true

  // 先落盘原因再清态：登录页 onLoad 会 consumeAuthFailReason()
  clearLoginState(normalized)
  reLaunchToLogin()

  // 兜底解锁：即使 reLaunch 被页面栈/守卫异常吃掉，1.5s 后也允许重试，
  // 绝不出现「一次失败后永久静默」的状态。
  setTimeout(() => {
    authRedirecting = false
  }, 1500)
}
