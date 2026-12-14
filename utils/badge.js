/**
 * 应用图标角标（App Icon Badge）服务门面。
 *
 * 口径（已确认）：角标数字 = **我的未处理任务数**
 *   GET /issue/my/list?type=unprocessed 的 total，全量、不受首页时间筛选影响。
 *   为什么不用 /issue/statistics：`utils/task-stats.js#OVERVIEW_CARD_MAP` 里
 *   「未处理任务」这一栏本身就标了 countFrom: 'list'，统计接口的这个数不可信。
 *   取数只借 task-list 的 extractTotal（列表 total 的唯一解析口径），不复用它的筛选缓存。
 *
 * 平台：只有 Android 会真正写系统角标，按厂商分两条通道：
 *   - OPPO / 一加 / realme → `uni_modules/zxt-oplus-badge`（自研，按官方《桌面数字角标接入开发指引》
 *     调 content://com.android.badge/badge，**用 call 的返回值判定生效**）；
 *   - 其它厂商 → `uni_modules/xtf-brage`（ShortcutBadger 内核）。
 *   其余平台整段条件编译移除，保持 no-op，但 5 个 API 的签名/返回类型不变，
 *   调用点（登录页 / 任务页 / 推送 / 会话清理）无需感知平台差异。
 *
 * 三条铁律（改动前读完）：
 * 1. **失败一律静默**：角标是「顺手提醒」，不能因为它弹错、打断提交/审核主流程。
 *    取数走 silent 请求，写原生角标整体 try/catch，任何异常只 warn。
 * 2. **不改 5 个 API 的签名与返回类型**：updateBadgeCount 仍返回 Promise，
 *    reapplyBadge 仍返回 boolean；调用点按位置传参（updateBadgeCount(true)）。
 * 3. **口径只在这里改**：页面里不要自己算未处理数再写角标。
 *
 * 已知限制（是系统行为，不是 bug）：
 * - OPPO 角标按官方文档用本地接口写入，**无需申请、无审批**；要求 ColorOS 16 及以上。
 *   但文档把「call 返回非空 Bundle」定义为生效，所以写入结果必须以返回值判定，
 *   不能像以前那样"调了就算成功"。
 * - 小米的角标依附于通知：本模块同步维护一条固定 id 的通知，count=0 时取消它。
 * - 角标最大只写 99：厂商桌面普遍按 99+ 展示，写更大的数没有增量信息。
 */

import { getMyTaskList } from '@/api/issue'
import { getToken } from '@/utils/auth'
import { extractTotal } from '@/utils/task-list'
import { registerLoginStateCleanup } from '@/utils/session'
// 诊断日志：厂商（尤其 OPPO）排查角标时要求「日志能显示问题」。
// 内部全部 try/catch + 非 Android no-op，不会影响本模块的三条铁律（见下）。
import { logBadgeEnvOnce, logBadgeWrite, logBadgeError } from '@/utils/badge-diag'

// #ifdef APP-ANDROID
// 只有 Android 有原生实现；这行在其它平台会被条件编译整段移除，
// 因此下面所有对 showBrage / sendNotifation / cancelNotifation / isXiaomiDevice
// 的调用也必须包在同样的 #ifdef 里，不能只靠运行时判断。
import { showBrage, sendNotifation, cancelNotifation, isXiaomiDevice } from '@/uni_modules/xtf-brage'
// OPPO 系走自研官方接口实现：官方文档以「call 返回非空 Bundle」作为生效判据，
// 而 xtf-brage 丢弃返回值，且可能因桌面包名不匹配（com.oplus.launcher vs 库内的
// com.oppo.launcher）而完全没执行 OPPO 分支。返回码见该插件 readme。
import { setOppoBadge } from '@/uni_modules/zxt-oplus-badge'
// #endif

/** 角标展示上限：与厂商桌面「99+」一致，超过只写 99。 */
const BADGE_MAX = 99
/** 两次取数的最小间隔：推送到达 + 页面 onShow 常在同一秒内触发，靠它合并成一次请求。 */
const MIN_FETCH_INTERVAL = 10 * 1000
/** 定时刷新间隔（与旧实现一致 60s），兜住推送丢失的场景。 */
const BADGE_REFRESH_INTERVAL = 60 * 1000
/** 小米承载角标的本地通知：固定 id + channel，保证是「更新同一条」而不是每次发新通知。 */
const BADGE_NOTIFICATION_ID = 9001
const BADGE_CHANNEL_ID = 'task_badge'
const BADGE_CHANNEL_NAME = '任务提醒'

let autoRefreshTimer = null
let autoRefreshInterval = 0
/** 上次取数时间（节流用） */
let lastFetchAt = 0
/** 上次成功写入的数字（相同值不重复写，省一次 IPC） */
let lastWritten = null
/** 最近一次取到的未处理数（供 reapplyBadge 用，避免再次请求） */
let lastValue = null
/** 在途取数（并发去重：updateBadgeCount(true) 与定时器同时触发时只发一次请求） */
let inflight = null

/** 归一到 0..99 的整数；非法值按 0 处理。 */
function clampBadgeValue(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0
  return value > BADGE_MAX ? BADGE_MAX : Math.floor(value)
}

let cachedOppoFamily = null

/**
 * 是否 OPPO 系机型（OPPO / 一加 / realme，共用 ColorOS 与同一套 launcher）。
 * 放在 JS 侧判断而不是 UTS 里读 Build：少一个原生类绑定，编译面更小。
 */
function isOppoFamily() {
  if (cachedOppoFamily !== null) return cachedOppoFamily
  try {
    const info = typeof uni.getDeviceInfo === 'function' ? uni.getDeviceInfo() : null
    if (!info) return false
    const brand = String(info.deviceBrand || info.brand || '').toLowerCase()
    const model = String(info.deviceModel || info.model || '').toLowerCase()
    const text = brand + ' ' + model
    cachedOppoFamily = text.indexOf('oppo') >= 0 || text.indexOf('oneplus') >= 0 || text.indexOf('realme') >= 0
    return cachedOppoFamily
  } catch (error) {
    return false
  }
}

/**
 * 真正写系统角标。非 Android 为空实现（条件编译整段移除）。
 * @param {number} count 0..99
 */
function writeNativeBadge(count) {
  // #ifdef APP-ANDROID
  // 每次进程首次写入前落一次环境快照（机型 / ROM / Android 版本 / targetSdk / 通知授权），
  // 这是提交厂商工单时必填的六项，事后补不出来。
  logBadgeEnvOnce()

  // OPPO / 一加 / realme：按官方《桌面数字角标接入开发指引》走自研实现。
  // 与下面 xtf-brage 分支互斥——官方 ContentProvider 只在这几家 ROM 上存在。
  if (isOppoFamily()) {
    try {
      const code = setOppoBadge(count)
      // ok 严格等于「call 返回非空 Bundle」，不做推测
      logBadgeWrite(count, 'oplus-api', code === 'ok' ? 'ok' : String(code))
    } catch (error) {
      logBadgeError('setOppoBadge', error)
      console.warn('[badge] OPPO 官方角标写入失败（已忽略）:', error)
    }
    return
  }

  try {
    showBrage(count)
    // OPPO 官方文档 §1.3 要求排查时打印固定关键字，工单取证依赖它
    console.log('set oplus badge count:' + count)
    // 这条通道拿不到厂商判据（插件丢弃 call 返回值），因此日志只能记 called
    logBadgeWrite(count, 'showBrage')
    // 小米：桌面角标挂在通知上，必须同步维护那条通知，否则数字不刷新。
    // 其它厂商不建通知——凭空多一条「任务提醒」会被用户当成推送事故。
    if (isXiaomiDevice()) {
      if (count > 0) {
        sendNotifation({
          id: BADGE_NOTIFICATION_ID,
          title: '智巡通',
          content: `你有 ${count} 条未处理任务`,
          channelId: BADGE_CHANNEL_ID,
          channelName: BADGE_CHANNEL_NAME,
          channelSound: false,
          showBrage: true,
          count: count
        })
      } else {
        cancelNotifation(BADGE_NOTIFICATION_ID)
      }
    }
  } catch (error) {
    // 角标写失败绝不向上抛：调用点都在业务主链路上（提交/审核/登录）
    logBadgeError('showBrage', error)
    console.warn('[badge] 原生角标写入失败（已忽略）:', error)
  }
  // #endif
}

/**
 * 写入并记录。值没变就不重复写。
 * @returns {boolean} 本次是否真的调了原生
 */
function writeBadge(count) {
  const value = clampBadgeValue(count)
  if (value === lastWritten) return false
  writeNativeBadge(value)
  lastWritten = value
  return true
}

/**
 * 取「我的未处理任务」总数。
 * @returns {Promise<number|null>} 取不到（接口失败/字段缺失）返回 null——**不兜 0**，
 *   否则一次网络抖动就会把角标清成 0，用户以为待办被处理完了。
 */
async function fetchUnprocessedTotal() {
  const res = await getMyTaskList('unprocessed', { pageNum: 1, pageSize: 1 }, { silent: true })
  const total = extractTotal(res)
  if (total === null || !Number.isFinite(total) || total < 0) return null
  return total
}

/**
 * 刷新一次角标（内部实现）。
 * @param {boolean} force true 时绕过取数节流（登录、审核通过等「必须立刻纠正」的时机）
 */
async function syncBadge(force) {
  // 未登录：桌面不允许挂上一个账号的数字
  if (!getToken()) {
    clearBadge()
    return
  }

  // 非 Android 没有原生实现，下面整段会被条件编译移除（也就不会白费一次请求）
  // #ifdef APP-ANDROID
  if (!force && Date.now() - lastFetchAt < MIN_FETCH_INTERVAL) return
  if (inflight) return inflight

  lastFetchAt = Date.now()
  inflight = fetchUnprocessedTotal()
    .then((total) => {
      if (total === null) return
      lastValue = total
      writeBadge(total)
    })
    .catch((error) => {
      // 鉴权失效由 request 层统一处理（清态 + 弹窗），这里只保证角标不把错误冒泡出去
      console.warn('[badge] 未处理数取数失败，角标保持原值:', error)
    })
    .finally(() => {
      inflight = null
    })

  return inflight
  // #endif
}

/**
 * 刷新角标数字（业务侧唯一入口）。
 * @param {boolean} force 是否跳过节流强制取一次
 * @returns {Promise<void>} 永不 reject
 */
export function updateBadgeCount(force = false) {
  return syncBadge(force === true).catch(() => {})
}

/**
 * 重新应用上一次写入的角标值（不请求接口）。
 * 用于「回到前台 / 桌面重建图标」这类系统把角标清掉的场景。
 * @returns {boolean} 是否实际写入
 */
export function reapplyBadge() {
  let applied = false
  // #ifdef APP-ANDROID
  if (lastValue !== null) {
    const value = clampBadgeValue(lastValue)
    writeNativeBadge(value)
    lastWritten = value
    applied = true
  }
  // #endif
  return applied
}

/** 清除桌面角标（登出 / 会话失效 / 未处理数归零时调用）。 */
export function clearBadge() {
  lastValue = 0
  writeBadge(0)
}

/**
 * 启动角标定时刷新。重复调用安全（间隔相同则忽略）。
 * @param {number} intervalMs 刷新间隔，默认 60s
 */
export function startBadgeAutoRefresh(intervalMs = BADGE_REFRESH_INTERVAL) {
  const interval = Number(intervalMs) > 0 ? Number(intervalMs) : BADGE_REFRESH_INTERVAL
  if (autoRefreshTimer !== null && autoRefreshInterval === interval) return

  stopBadgeAutoRefresh()
  autoRefreshInterval = interval
  autoRefreshTimer = setInterval(() => {
    updateBadgeCount(true)
  }, interval)

  // 立刻对一次：登录后不必干等 60s。若调用方刚调过 updateBadgeCount(true)，
  // 会命中 inflight 并发去重，不会打两次接口。
  updateBadgeCount(true)
}

/** 停止角标定时刷新。 */
export function stopBadgeAutoRefresh() {
  if (autoRefreshTimer !== null) {
    clearInterval(autoRefreshTimer)
    autoRefreshTimer = null
  }
  autoRefreshInterval = 0
}

// 登出 / 被顶号 / 会话过期都会走 clearLoginState：
// 不清角标的话，下一个账号登录前桌面还挂着上一个账号的数字。
registerLoginStateCleanup(() => {
  stopBadgeAutoRefresh()
  clearBadge()
})
