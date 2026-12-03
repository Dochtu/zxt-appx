import { bindPushClient, unbindPushClient } from '@/api/push'
import { getToken } from '@/utils/auth'
import { markNoticeRead, NOTICE_READ_STATUS_EVENT, bumpNoticeDirty } from '@/utils/notice-read'
import { updateBadgeCount } from '@/utils/badge'
import { reLaunchToLogin } from '@/utils/routes'

const PUSH_CLIENT_ID_KEY = 'push_client_id'
const PUSH_REDIRECT_KEY = 'push_redirect'
let pushMessageListenerReady = false

/**
 * 推送诊断日志 TAG。
 *
 * 对齐原生工程的写法：
 *   Log.e(TAG, "onReceiveClientId -> clientid = " + clientid)
 * 老工程能继承个推的 PushMessageReceiver 在 Java 侧打印 cid，
 * **uni-app x 没有 Java 层可写**（没有 plus、没有自定义 Receiver，native/ 下只有 uts 插件），
 * 等价的回调点就是 uni.getPushClientId 的 success —— cid 只会从这里出现。
 * 因此这里用同一句话格式打印，方便和旧版本 logcat 记录逐行对照。
 *
 * 真机排障时在 HBuilderX 控制台/日志里筛 `[UNIPUSH]` 即可看到完整链路。
 */
const TAG = '[UNIPUSH]'
/** 诊断环形缓冲上限：够覆盖「启动 → 取 cid → 绑后端 → 收一条消息」，且不会刷爆内存 */
const DIAG_MAX = 60
const diagLines = []

/** 最近一次消息 / 失败 / 监听注册的状态快照，供 printPushDiagnostics 汇总 */
const diagState = {
  listenerBoundAt: '',
  lastMessageAt: '',
  lastMessageType: '',
  lastFailReason: '',
  lastCid: '',
  lastBindAt: '',
  lastBindResult: ''
}

function pad2(value) {
  const text = String(value)
  return text.length < 2 ? '0' + text : text
}

function pad3(value) {
  let text = String(value)
  while (text.length < 3) text = '0' + text
  return text
}

/** 本地时间 HH:mm:ss.SSS —— 与系统通知栏、后端日志对时间点用 */
function clockText() {
  const d = new Date()
  return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds()) + '.' + pad3(d.getMilliseconds())
}

/**
 * 任意值转一行可读文本。
 * uni-app x 回调里的 data/extra 是 UTSJSONObject，JSON.stringify 会得到 {}，
 * 必须先走 toJSONString()（与 parsePayload 同一套判断）。
 */
function safeJson(value, max) {
  if (typeof value === 'undefined') return 'undefined'
  if (value === null) return 'null'
  try {
    let text = ''
    if (typeof value === 'string') {
      text = value
    } else if (typeof value === 'object' && typeof value.toJSONString === 'function') {
      text = value.toJSONString()
    } else {
      const encoded = JSON.stringify(value)
      text = typeof encoded === 'undefined' ? String(value) : encoded
    }
    const limit = max || 600
    return text.length > limit ? text.slice(0, limit) + '...<截断>' : text
  } catch (e) {
    return '(序列化失败)'
  }
}

/** 记一条诊断日志：进缓冲 + 打控制台。任何异常都不许外抛。 */
function diag(text) {
  try {
    const line = clockText() + ' | ' + text
    diagLines.push(line)
    if (diagLines.length > DIAG_MAX) diagLines.shift()
    console.log(TAG + ' ' + line)
    return line
  } catch (e) {
    return ''
  }
}

function diagWarn(text) {
  try {
    const line = clockText() + ' | ' + text
    diagLines.push(line)
    if (diagLines.length > DIAG_MAX) diagLines.shift()
    console.warn(TAG + ' ' + line)
    return line
  } catch (e) {
    return ''
  }
}

const TAB_BAR_PAGES = [
  '/pages/home/index',
  '/pages/work/index',
  '/pages/mine/index'
]

const PAGE_ALIAS_MAP = {
  index: '/pages/home/index',
  home: '/pages/home/index',
  notice: '/pages/notice/index',
  taskView: '/pages/taskView/index',
  taskDetail: '/pages/taskView/index',
  taskVerify: '/pages/taskView/index',
  taskReply: '/pages/taskReply/index'
}

function isPushAvailable() {
  return typeof uni !== 'undefined' && typeof uni.getPushClientId === 'function'
}

function requestPushPermission() {
  if (typeof uni.requestPushPermission !== 'function') {
    // ★ 这不是「平台不支持推送」，也不是版本缺失：
    //   uni-app x 的 uni-push 只提供 getPushClientId / onPushMessage / offPushMessage /
    //   getChannelManager 四个 API，`uni.requestPushPermission` 是经典版 uni-app 的 API，
    //   从未纳入 uni-app x，因此该分支在任何基座上都必然命中。
    //   通知权限由 bindPushMessageListener 里的 onPushMessage(cb, { requestPermission: true })
    //   承担（Android 需 HBuilderX 5.25+；低版本会静默忽略第二参数、退回「默认申请」旧行为）。
    //   正因为低版本这条路径不可观测，这里补读一次系统授权状态，把「未知」变成「可观测」。
    diagWarn('requestPushPermission 非 uni-app x API，已跳过（权限由 onPushMessage 申请）| 通知授权=' + readNotificationAuth())
    return
  }

  uni.requestPushPermission({
    success: (res) => {
      // code=0 表示用户在系统弹框里授权；非 0 表示拒绝（部分机型直接返回空对象）
      diag('requestPushPermission success -> ' + safeJson(res, 200))
    },
    fail: (err) => {
      diagState.lastFailReason = 'requestPushPermission: ' + safeJson(err, 200)
      diagWarn('requestPushPermission fail -> ' + safeJson(err, 200))
    },
    complete: () => {}
  })
}

function parsePayload(payload) {
  if (!payload) return {}

  // uni-app x 的 UniPush 回调里 data / extra 是 UTSJSONObject，
  // 直接对它做对象展开（{...data}）在部分 HBuilderX 版本上取不到键，
  // 有 toJSONString 就先还原成普通对象，拿不到时退回原值不影响 uni-app 老逻辑。
  if (typeof payload === 'object' && typeof payload.toJSONString === 'function') {
    try {
      return JSON.parse(payload.toJSONString())
    } catch (e) {
      // 序列化失败就按普通对象处理，不能因为一条脏消息打断监听
    }
  }

  if (typeof payload === 'object') return payload

  try {
    return JSON.parse(payload)
  } catch (e) {
    return { raw: payload }
  }
}

function pickValue(...values) {
  return values.find(value => value !== undefined && value !== null && value !== '') || ''
}

export { parsePayload, pickValue }

/**
 * 推送不允许打开的页面。
 * 这些页面要么是通用外链容器（能把任意 URL 渲染出来，等于开放重定向），
 * 要么是登录态入口（被推送直接跳过去会与路由守卫打架）。
 */
const BLOCKED_PAGE_PATHS = [
  '/pages/common/webview/index',
  '/pages/login/index'
]

function normalizePage(page) {
  const raw = String(page || '').trim()
  if (!raw) return ''

  // 1. 短别名优先：后端或旧版本推送会下发 taskView / index 这类简写
  if (PAGE_ALIAS_MAP[raw]) return PAGE_ALIAS_MAP[raw]

  // 2. 只接受应用内路径：拒绝 http(s)://、//evil.com、以及任何非 /pages 开头的形式。
  //    旧实现对未知值兜底成 `/${page}`，等于把任意路径交给 navigateTo，必须收紧。
  if (!/^\/?pages\//.test(raw)) return ''

  // 3. 拆出 path 与 query，只对 path 做判定（query 由 appendQuery 负责生成，这里原样保留）
  const [pathPart, ...queryParts] = raw.split('?')
  const query = queryParts.length ? '?' + queryParts.join('?') : ''

  let path = pathPart.startsWith('/') ? pathPart : `/${pathPart}`

  // 检测并修正重复路径前缀，如 /pages/taskReply/index/pages/taskReply/index
  const dupMatch = path.match(/^(\/pages\/[^/]+\/index)(\/pages\/.+)$/)
  if (dupMatch) path = dupMatch[1]

  // 别名映射优先（兼容 /pages/home/index 这类完整写法）
  if (PAGE_ALIAS_MAP[path]) path = PAGE_ALIAS_MAP[path]

  if (BLOCKED_PAGE_PATHS.indexOf(path) !== -1) return ''

  return path + query
}

function appendQuery(url, params = {}) {
  const entries = Object.keys(params)
    .filter(key => params[key] !== undefined && params[key] !== null && params[key] !== '')
    .map(key => `${encodeURIComponent(key)}=${encodeURIComponent(params[key])}`)

  if (!entries.length) return url

  return `${url}${url.includes('?') ? '&' : '?'}${entries.join('&')}`
}

function getMessagePayload(message = {}) {
  const data = parsePayload(message.data)
  return {
    ...data,
    ...parsePayload(data.extra),
    ...parsePayload(data.payload || data.params),
    ...parsePayload(message.extra),
    ...parsePayload(message.payload)
  }
}

function normalizePushData(message = {}) {
  const data = parsePayload(message.data || message)
  const payload = getMessagePayload(message)

  return {
    title: data.title || payload.title || '',
    content: data.content || payload.content || '',
    payload
  }
}

export function getPushTargetUrl(payload = {}) {
  const issueId = pickValue(payload.issueId, payload.issue_id, payload.taskId, payload.task_id)
  const page = normalizePage(pickValue(
    payload.page,
    payload.targetPage,
    payload.url,
    payload.path
  ))

  let url = ''
  if (page) {
    url = appendQuery(page, issueId ? { issueId, taskId: issueId } : {})
  } else if (issueId) {
    url = `/pages/taskView/index?issueId=${encodeURIComponent(issueId)}`
  }

  return url
}

function isTabBarUrl(url) {
  const path = url.split('?')[0]
  return TAB_BAR_PAGES.includes(path)
}

function openAppUrl(url) {
  if (!url) return

  if (isTabBarUrl(url) && !url.includes('?')) {
    uni.switchTab({ url })
    return
  }

  uni.navigateTo({
    url,
    fail: () => {
      uni.reLaunch({ url })
    }
  })
}

export function handlePushClick(message = {}) {
  const payload = getMessagePayload(message)
  const issueId = pickValue(payload.issueId, payload.issue_id, payload.taskId, payload.task_id)
  const page = pickValue(
    payload.page,
    payload.targetPage,
    payload.url,
    payload.path
  )

  if (!issueId && !page) return false

  // 点击推送即标记已读
  markNoticeRead({
    ...payload,
    issueId,
    taskId: issueId
  })

  return navigateByPushPayload({
    ...payload,
    issueId,
    taskId: issueId,
    page
  })
}

export function navigateByPushPayload(payload = {}) {
  const targetUrl = getPushTargetUrl(payload)
  const hasToken = !!getToken()

  if (!targetUrl) return false

  if (!hasToken) {
    uni.setStorageSync(PUSH_REDIRECT_KEY, targetUrl)
    // ★ 必须用常量：迁移后真实路由是 /pages/login/index，
    //   旧字面量 '/pages/login' 会让 reLaunch 静默失败，用户点推送毫无反应。
    reLaunchToLogin()
    return true
  }

  openAppUrl(targetUrl)
  return true
}

export function restorePushRedirect() {
  const targetUrl = uni.getStorageSync(PUSH_REDIRECT_KEY)
  if (!targetUrl) return false

  uni.removeStorageSync(PUSH_REDIRECT_KEY)

  // 防御：存储里可能是旧版本按宽松规则写入的值，也可能被外部篡改。
  // 恢复跳转前必须再校验一次落点，规则与 normalizePage 保持一致。
  const path = String(targetUrl).split('?')[0]
  if (!/^\/pages\//.test(path) || BLOCKED_PAGE_PATHS.indexOf(path) !== -1) return false

  openAppUrl(targetUrl)
  return true
}

function createLocalPushMessage(pushData) {
  if (typeof uni.createPushMessage !== 'function') return
  if (!pushData.title && !pushData.content) return

  uni.createPushMessage({
    title: pushData.title,
    content: pushData.content,
    payload: JSON.stringify(pushData.payload)
  })
}

function bindPushMessageListener() {
  if (pushMessageListenerReady) return

  // ★ 这里以前是 `if (!uni.onPushMessage || ...) return` —— 静默失败。
  //   一旦基座没集成 uni-push（标准基座就没有）、或 HBuilderX 版本过低导致该 API 缺失，
  //   在线推送一条都不会回调，而控制台上什么提示都没有，排障时会被误判成「后端没发」。
  //   前台收不到推送的场景必须先在日志里排除这一条。
  if (typeof uni.onPushMessage !== 'function') {
    diagWarn(
      'onPushMessage 不存在：当前基座没有 uni-push 模块，在线推送不会回调' +
      '（标准基座必然命中；自定义基座请确认制基座时勾选了「消息推送(uni-push)」）'
    )
    return
  }

  pushMessageListenerReady = true
  diagState.listenerBoundAt = clockText()
  // uni-app x：HBuilderX 5.25+ (Android) / 5.31+ (鸿蒙) 起不再默认申请通知权限，
  // 必须显式传 requestPermission: true，否则用户收不到任何通知且没有报错提示。
  // 低版本 HBuilderX 会忽略第二个参数，行为退回默认值，不会报错。
  uni.onPushMessage((message) => {
    diagState.lastMessageAt = clockText()
    diagState.lastMessageType = (message && message.type) ? String(message.type) : '(空)'

    // ★ 收到什么就原样打出来：在线推送走这条回调，通知栏点击走 type=click。
    // 如果这条日志一次都没出现，说明消息根本没到达 App（厂商通道/后台发送侧的问题），
    // 而不是前端解析或跳转的问题 —— 排障第一步就看它有没有。
    diag(
      'onPushMessage | type=' + diagState.lastMessageType +
      ' | raw=' + safeJson(message, 800)
    )

    const pushData = normalizePushData(message)

    // 角标承载通知（payload.badgeCarrier）只是桌面角标的载体，不承载业务语义：
    // 点击它不应跳转业务页，收到它也不应再创建一条通知——否则会与 badge 模块互相触发形成通知风暴。
    if (pushData.payload && pushData.payload.badgeCarrier) {
      diag('onPushMessage | 忽略：badgeCarrier（角标载体，不建通知不跳转）')
      return
    }

    if (message.type === 'click') {
      const handled = handlePushClick(message)
      diag('push click | 跳转结果=' + (handled ? '已处理' : '无有效落点') +
        ' | target=' + safeJson(getPushTargetUrl(getMessagePayload(message)), 200))
    } else if (message.type === 'receive') {
      diag('push receive | title=' + String(pushData.title || '(空)') +
        ' | 本地通知创建=' + (pushData.title || pushData.content ? '是' : '否(无标题/内容)'))
      createLocalPushMessage(pushData)
      // 脏序号（不再用会被某个消费者删掉的布尔标记，见 utils/notice-read.js#bumpNoticeDirty）
      bumpNoticeDirty()
      uni.$emit(NOTICE_READ_STATUS_EVENT)
      // 收到推送即刷新图标角标（实时同步未处理数）。
      // force=true：推送代表"刚来了新任务"，宁可比 10s 节流多打一次 1 条列表请求，
      // 也不能让用户先看到旧数字再等 60s 定时器纠正。
      updateBadgeCount(true)
    } else {
      diag('onPushMessage | 未知 type=' + diagState.lastMessageType + '，按忽略处理')
    }
  }, { requestPermission: true })

  diag('onPushMessage 监听已注册（requestPermission: true）')
}

export function initPush() {
  diag('initPush 开始 | 平台能力 getPushClientId=' + (isPushAvailable() ? '有' : '无'))
  requestPushPermission()
  bindPushMessageListener()
  return getPushClientId()
}

export function getPushClientId() {
  if (!isPushAvailable()) {
    diagWarn('getPushClientId 不存在：不是 App 运行环境，或基座未集成 uni-push 模块')
    return Promise.resolve('')
  }

  return new Promise((resolve) => {
    uni.getPushClientId({
      success: (res = {}) => {
        const cid = res.cid || res.clientid || ''
        diagState.lastCid = cid
        // ★ 这一行就是 onReceiveClientId 的等价物：
        //   Log.e(TAG, "onReceiveClientId -> clientid = " + clientid)
        //   有 cid 说明个推 SDK 已在线；没有（空串）说明 SDK 没登录成功。
        if (cid) {
          uni.setStorageSync(PUSH_CLIENT_ID_KEY, cid)
          diag('onReceiveClientId -> clientid = ' + cid + ' | 长度=' + cid.length)
        } else {
          diagWarn('onReceiveClientId -> clientid = (空) | 原始返回=' + safeJson(res, 300))
        }
        resolve(cid)
      },
      fail: (err) => {
        const cachedCid = uni.getStorageSync(PUSH_CLIENT_ID_KEY) || ''
        diagState.lastFailReason = 'getPushClientId: ' + safeJson(err, 300)
        // fail 的 errCode/errMsg 是唯一能说明原因的线索（权限被拒 / 未开通 / SDK 未初始化），
        // 旧实现把它整段吞掉，等于把这轮排障最关键的证据扔了。
        diagWarn(
          'getPushClientId fail -> ' + safeJson(err, 300) +
          ' | 回落缓存=' + (cachedCid ? cachedCid : '(无)')
        )
        resolve(cachedCid)
      }
    })
  })
}

export async function bindPushClientId() {
  if (!getToken()) {
    diag('bindPushClientId 跳过：无登录态')
    return ''
  }

  // 个推 SDK 首次启动有 1~3 秒异步初始化窗口，
  // 立即调用 getPushClientId 可能拿到空字符串，需要重试。
  for (let i = 0; i < 3; i++) {
    const cid = await getPushClientId()
    if (cid) {
      diagState.lastBindAt = clockText()
      try {
        const body = await bindPushClient(cid)
        const code = body && body.code !== undefined ? body.code : 200
        diagState.lastBindResult = 'code=' + String(code)
        // 后端若字段名对不上（例如期望 uniCid 而这里发的是 params），
        // 接口通常仍返回 code=200 但没有落库 —— 所以这行必须打，配合后端查库确认。
        diag('绑定 cid 到后端 -> code=' + String(code) + ' | msg=' + safeJson(body && body.msg, 120))
      } catch (error) {
        diagState.lastBindResult = '失败'
        diagState.lastFailReason = 'bindPushClient: ' + safeJson(error && error.message ? error.message : error, 200)
        diagWarn('绑定 cid 到后端失败 -> ' + safeJson(error && error.message ? error.message : error, 300))
      }
      return cid
    }
    if (i < 2) {
      diagWarn('第 ' + (i + 1) + ' 次拿 cid 失败，2s 后重试')
      await new Promise(r => setTimeout(r, 2000))
    }
  }
  diagWarn('3 次都拿不到 cid，通知权限可能被拒绝或 SDK 初始化超时')
  return ''
}

export async function unbindPushClientId() {
  if (!getToken()) return

  await unbindPushClient().catch(() => {})
  uni.removeStorageSync(PUSH_CLIENT_ID_KEY)
  diag('已解绑 cid（登出）')
}

/** 取通知授权状态；不同平台字段不一样，取不到统一记 unknown */
function readNotificationAuth() {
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
 * 推送自检：一次性把「能不能收到推送」相关的全部状态打出来。
 *
 * 用法（任意页面/控制台调用）：
 *   import { printPushDiagnostics } from '@/utils/push'
 *   printPushDiagnostics()
 *
 * 报告里的每一项都直接对应一类失败原因：
 * - cid 空      → 个推 SDK 未登录（权限被拒 / 未开通 UniPush / 基座没集成模块）
 * - notif 非 authorized → 用户关了通知，厂商通道也不会展示
 * - 绑定 code≠200 → cid 没进后端库，后台按 cid 下发必然失败
 * - 监听未注册  → onPushMessage 没挂上，消息到了也没有回调
 * - 无 onPushMessage 记录 → 消息没到 App，问题在发送侧/厂商通道
 */
export function printPushDiagnostics() {
  try {
    const device = (function () {
      try {
        if (typeof uni.getDeviceInfo === 'function') return uni.getDeviceInfo() || {}
      } catch (e) {}
      try {
        if (typeof uni.getSystemInfoSync === 'function') return uni.getSystemInfoSync() || {}
      } catch (e) {}
      return {}
    })()

    const cachedCid = uni.getStorageSync(PUSH_CLIENT_ID_KEY) || ''
    const lines = [
      '===== 智巡通 推送自检 =====',
      '平台/系统 | ' + String(device.osName || '-') + ' ' + String(device.osVersion || '-') +
        ' | 机型 ' + String(device.deviceBrand || device.brand || '-') + ' ' + String(device.deviceModel || device.model || '-'),
      '通知授权 | ' + readNotificationAuth(),
      'cid(本次) | ' + (diagState.lastCid ? diagState.lastCid : '(本次启动未取到)'),
      'cid(缓存) | ' + (cachedCid ? cachedCid : '(无)'),
      '监听注册 | ' + (diagState.listenerBoundAt ? diagState.listenerBoundAt : '(未注册)'),
      '最近消息 | ' + (diagState.lastMessageAt
        ? diagState.lastMessageAt + ' type=' + diagState.lastMessageType
        : '(未收到任何推送)'),
      '后端绑定 | ' + (diagState.lastBindAt
        ? diagState.lastBindAt + ' ' + diagState.lastBindResult
        : '(未发起)'),
      '最近失败 | ' + (diagState.lastFailReason ? diagState.lastFailReason : '-'),
      '----- 事件时间线 -----',
      diagLines.length > 0 ? diagLines.join('\n') : '(本次启动无推送事件)'
    ]
    const report = lines.join('\n')
    console.log(TAG + ' 自检开始\n' + report)
    return report
  } catch (error) {
    console.warn(TAG + ' 自检报告生成失败: ' + safeJson(error, 200))
    return ''
  }
}
