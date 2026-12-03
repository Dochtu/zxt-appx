/**
 * 角标（Badge）诊断日志 —— 专为「OPPO 工单要日志才能往下查」而加。
 *
 * 为什么需要单独一个模块：
 * 1. 角标失败在客户端是**完全静默**的：`xtf-brage` 的 `showBrage()` 不返回结果，
 *    内部异常也被吞掉；launcher 拒绝写入时更是连回调都没有。
 *    所以「日志能显示问题」只能靠**调用前后的环境快照 + 固定关键字 + 调用序列**来取证，
 *    而不是靠某个返回值。
 * 2. OPPO《桌面数字角标接入开发指引》要求排查时打印固定关键字
 *    （本项目沿用 `set oplus badge count:`，见 utils/badge.js），
 *    关键字单独一行出现在 logcat 里，客服拿到关键字才能在系统侧对时间点。
 * 3. 正式包常常抓不到 logcat（用户不会连 adb、手机也可能没开调试），
 *    因此这里同时做一份**可在应用内导出到剪贴板**的报告，直接贴进工单。
 *
 * 设计约束（改动前先看）：
 * - **任何一条日志都不许抛异常**：所有导出函数内部 try/catch，失败只 warn。
 *   角标不能因为「日志模块」把提交/审核/登录主链路带崩。
 * - **不 monkey-patch console**：只记录本模块和 badge.js 主动上报的事件，
 *   避免污染全局日志、也避免和 HBuilderX 的 console 实现打架。
 * - **只做诊断，不做修复**：这里不写角标、不改权限、不请求接口。
 * - 非 Android 平台全部 no-op（条件编译），iOS / 鸿蒙构建不受影响。
 */

/** 日志行 TAG，粘贴到工单后一眼能定位是本模块产出 */
const TAG = '[OPPO-BADGE]'
/** 环形缓冲上限：够覆盖一次「登录 → 收推送 → 回前台」的完整链路，又不至于让剪贴板爆掉 */
const MAX_LINES = 400
/**
 * 与 manifest.json → app-android.distribute.targetSdkVersion 保持一致。
 * 工单里 OPPO 一定会问这个数（targetSdk 影响 launcher 是否走 legacy 豁免），
 * 改包时同步这里；拿不到运行时值，只能写常量。
 */
const TARGET_SDK = 35
/** 应用包名，与 manifest.json 的 packagename 一致 */
const PKG_NAME = 'com.campussafety'

/** 事件序号：把「写入 → 被拒 → 再写」的先后顺序固定下来，避免只看时间戳分不清因果 */
let seq = 0
/** 事件行缓冲（已格式化，含序号与时间） */
const lines = []
/** 环境快照每次进程只打一次，避免 60s 轮询把日志刷满 */
let envLogged = false
/** 最近一次尝试写入的数字（null = 从未写过） */
let lastCount = null
/** 最近一次写入的结果描述（ok / error） */
let lastResult = '-'

function pad(value, width) {
  let text = String(value)
  while (text.length < width) text = '0' + text
  return text
}

/** 本地时间 HH:mm:ss.SSS —— 与系统设置里的时间对得上，客服核对时间点用 */
function timeOf(date) {
  return (
    pad(date.getHours(), 2) + ':' + pad(date.getMinutes(), 2) + ':' + pad(date.getSeconds(), 2) +
    '.' + pad(date.getMilliseconds(), 3)
  )
}

/** 本地时间 yyyy-MM-dd HH:mm:ss —— 报告表头用 */
function nowText() {
  const d = new Date()
  return (
    d.getFullYear() + '-' + pad(d.getMonth() + 1, 2) + '-' + pad(d.getDate(), 2) + ' ' +
    pad(d.getHours(), 2) + ':' + pad(d.getMinutes(), 2) + ':' + pad(d.getSeconds(), 2)
  )
}

/** 追加一行事件；返回格式化后的整行，便于调用方同时 console.log */
function push(text) {
  seq += 1
  const line = '[' + pad(seq, 2) + ']' + timeOf(new Date()) + ' | ' + text
  lines.push(line)
  if (lines.length > MAX_LINES) lines.shift()
  return line
}

/** 把任意异常转成一行可读文本（Error / string / 对象都兜住） */
function errText(error) {
  if (error === null || error === undefined) return 'unknown'
  if (typeof error === 'string') return error
  try {
    if (error.message) return String(error.name || 'Error') + ': ' + String(error.message)
    return String(error)
  } catch (e) {
    return 'unserializable error'
  }
}

/** 取设备信息；getDeviceInfo 是新接口，老基座回落 getSystemInfoSync */
function readDeviceInfo() {
  try {
    if (typeof uni.getDeviceInfo === 'function') {
      const info = uni.getDeviceInfo()
      if (info) return info
    }
  } catch (error) {
    // 非 App 平台没有该 API
  }
  try {
    if (typeof uni.getSystemInfoSync === 'function') return uni.getSystemInfoSync()
  } catch (error) {
    // 同上
  }
  return null
}

/** 取通知授权状态：角标以通知权限为前提，这一项是工单里最先被质疑的 */
function readNotificationState() {
  try {
    if (typeof uni.getAppAuthorizeSetting !== 'function') return 'unknown'
    const setting = uni.getAppAuthorizeSetting()
    const state = setting && setting.notificationAuthorized
    return state ? String(state) : 'unknown'
  } catch (error) {
    return 'unknown'
  }
}

/**
 * 汇总当前环境。字段名刻意用 OPPO 文档里的说法（机型 / ROM / Android 版本），
 * 减少客服二次翻译的成本。
 */
function readEnv() {
  const device = readDeviceInfo() || {}
  const app = (function () {
    try {
      if (typeof uni.getAppBaseInfo === 'function') return uni.getAppBaseInfo() || {}
    } catch (error) {
      // 非 App 平台
    }
    return {}
  })()

  const brand = device.deviceBrand || device.brand || '-'
  const model = device.deviceModel || device.model || '-'
  const osName = device.osName || '-'
  const osVersion = device.osVersion || '-'
  const romName = device.romName || '-'
  const romVersion = device.romVersion || '-'
  const appVersion = app.appVersion || app.appVersionName || '-'
  const appVersionCode = app.appVersionCode || '-'

  return {
    brand: String(brand),
    model: String(model),
    osName: String(osName),
    osVersion: String(osVersion),
    rom: String(romName) + ' ' + String(romVersion),
    ver: String(appVersion) + '(' + String(appVersionCode) + ')',
    pkg: PKG_NAME,
    notif: readNotificationState()
  }
}

/**
 * 打印/记录一次环境快照。
 * @param {string} reason 触发原因（login / first-write / manual）
 * @param {boolean} force true 时忽略「每次进程只打一次」的限制（手动导出用）
 */
export function logBadgeEnv(reason = 'auto', force = false) {
  try {
    if (envLogged && !force) return ''
    envLogged = true
    const env = readEnv()
    const line = push(
      'env | reason=' + reason +
      ' | brand=' + env.brand +
      ' | model=' + env.model +
      ' | rom=' + env.rom +
      ' | os=' + env.osName + ' ' + env.osVersion +
      ' | app=' + env.ver +
      ' | targetSdk=' + TARGET_SDK +
      ' | notif=' + env.notif
    )
    console.log(TAG + line)
    return line
  } catch (error) {
    return ''
  }
}

/** 首次写入前调用：每次进程只落一次完整环境，不刷屏 */
export function logBadgeEnvOnce() {
  return logBadgeEnv('first-write', false)
}

/**
 * 记录一次角标写入尝试。
 * @param {number} count 实际写入的数值（已 clamp 到 0..99）
 * @param {string} note 补充说明（例如调用来源）
 */
/**
 * 记录一次角标写入尝试。
 * @param {number} count 实际写入的数值（已 clamp 到 0..99）
 * @param {string} note 补充说明（写入通道，例如 oplus-api / showBrage）
 * @param {string} result 结果。**只有拿到官方判据（call 返回非空 Bundle）时才传 'ok'**；
 *   走三方组件、拿不到返回值的通道一律保持默认 'called'（调用已发出，结果未知）。
 *   默认值刻意不是 'ok' —— 工单里的每句话都要能站得住。
 */
export function logBadgeWrite(count, note = 'showBrage', result = 'called') {
  try {
    lastCount = count
    lastResult = result
    const line = push(
      'write | count=' + count +
      ' | result=' + result +
      ' | notif=' + readNotificationState() +
      ' | from=' + note +
      ' | kw="set oplus badge count:' + count + '"'
    )
    console.log(TAG + line)
    return line
  } catch (error) {
    return ''
  }
}

/**
 * 记录一次失败。**注意**：`showBrage()` 内部异常已被插件吞掉，
 * 这里能捕到的只有「插件在 JS 侧就抛了」的情况；
 * launcher 静默拒绝不在其中 —— 那种情况要靠「有 write 记录但桌面无数字」来证明。
 * @param {string} step 失败发生在哪一步
 * @param {*} error 异常对象
 */
export function logBadgeError(step, error) {
  try {
    lastResult = 'error'
    const line = push('error | step=' + step + ' | msg=' + errText(error) + ' | notif=' + readNotificationState())
    console.warn(TAG + line)
    return line
  } catch (e) {
    return ''
  }
}

/** 记录一条自定义事件（权限变更、导出动作等），保持时间线完整 */
export function logBadgeEvent(text) {
  try {
    const line = push('event | ' + String(text))
    console.log(TAG + line)
    return line
  } catch (error) {
    return ''
  }
}

/** 当前缓冲的全部事件行（供页面自绘日志面板用） */
export function getBadgeLogLines() {
  try {
    return lines.slice(0)
  } catch (error) {
    return []
  }
}

/**
 * 生成可直接粘贴进工单的纯文本报告。
 * 表头放「客服一定会问的六项」，正文是带序号的事件时间线。
 */
export function buildBadgeReport() {
  try {
    const env = readEnv()
    const head = [
      '===== 智巡通 角标诊断报告 =====',
      '导出时间 | ' + nowText(),
      '应用 | 智巡通 ' + env.ver + ' (' + env.pkg + ', targetSdk ' + TARGET_SDK + ')',
      '设备 | ' + env.brand + ' ' + env.model,
      '系统 | ' + env.osName + ' ' + env.osVersion + ' / ' + env.rom,
      '通知权限 | ' + env.notif,
      '角标最近写入 | ' + (lastCount === null ? '本次启动未写入' : String(lastCount) + ' (' + lastResult + ')'),
      '事件条数 | ' + lines.length,
      '----- 事件日志 -----'
    ]
    const body = lines.length > 0 ? lines.join('\n') : '(本次启动无角标事件)'
    return head.join('\n') + '\n' + body
  } catch (error) {
    return '角标诊断报告生成失败: ' + errText(error)
  }
}

/**
 * 把报告复制到剪贴板（App 内一键取证，不需要连 adb）。
 * @returns {boolean} 是否成功发起复制
 */
export function copyBadgeReport() {
  try {
    // #ifdef APP-ANDROID
    // 先落「导出」这条事件再生成文本：否则报告里的条数与实际内容差一行，
    // 客服对不上账会以为是日志被截断。
    logBadgeEvent('export report')
    const text = buildBadgeReport()
    uni.setClipboardData({ data: text })
    return true
    // #endif
    // #ifndef APP-ANDROID
    return false
    // #endif
  } catch (error) {
    console.warn(TAG + 'report copy failed: ' + errText(error))
    return false
  }
}
