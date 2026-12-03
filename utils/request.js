import config from '@/config'
import { getToken, getSessionVersion, createSessionChangedError } from '@/utils/auth'
import {
  refreshAccessToken,
  shouldRefreshOnAuthFail
} from '@/utils/token-refresh'
import errorCode from '@/utils/errorCode'
import { toast, tansParams } from '@/utils/common'
import {
  AUTH_FAIL_MESSAGE,
  AUTH_FAIL,
  handleAuthFailure,
  isAuthFailCode,
  resolveAuthFailReason
} from '@/utils/session'

let timeout = 10000
const baseUrl = config.baseUrl
const clientId = config.clientId

/** 请求自增序号：用于在日志里区分「不同的请求」与「同一条请求被打印多次」 */
let requestSeq = 0

/** 重复请求判定窗口（ms）：同一完整 URL 在此窗口内出现多次即视为重复取数 */
const DUPLICATE_WINDOW = 1000
/** url → { at, count }；键数量上限等于不同 URL 数量，规模极小 */
const duplicateWatch = {}
let duplicateSweptAt = 0

/**
 * 取当前调用栈的前几帧，用于反查「这条请求是谁发的」。
 *
 * ★ 只在异常 / 重复路径调用，正常请求零开销。
 *   用 `new Error().stack` 而不是 `console.trace`：前者可控深度、不污染控制台分组，
 *   且取不到时返回空串而不是抛错（部分基座会裁剪 stack）。
 */
function stackHint() {
  try {
    const stack = new Error().stack
    if (typeof stack !== 'string' || !stack) return ''
    return stack
      .split('\n')
      .slice(1, 4)
      .map(line => line.trim())
      .join(' <- ')
  } catch (e) {
    return ''
  }
}

/**
 * 重复取数检测（只告警、不拦截，行为与不加埋点时完全一致）。
 *
 * ★ 为什么放在发请求前而不是收到响应后：401 的日志时间戳是**响应到达**时刻，
 *   三个并发请求的响应可能落在不同毫秒，看起来像「分三批发起」；
 *   只有发起点的时间戳才能还原真实的并发形态。
 */
function trackDuplicate(cfg) {
  try {
    const now = Date.now()
    // 每 60s 清理一次过期记录，避免长驻进程无限累积
    if (now - duplicateSweptAt > 60000) {
      duplicateSweptAt = now
      Object.keys(duplicateWatch).forEach(key => {
        if (now - duplicateWatch[key].at > DUPLICATE_WINDOW) delete duplicateWatch[key]
      })
    }

    const key = cfg.fullUrl
    const record = duplicateWatch[key]
    if (record && now - record.at < DUPLICATE_WINDOW) {
      record.count++
      record.at = now
      console.warn(
        '[request][dup] ' + (DUPLICATE_WINDOW / 1000) + 's 内第 ' + record.count +
        ' 次同一请求: #' + cfg.reqSeq + ' ' + key +
        ' | 来源: ' + stackHint()
      )
      return
    }
    duplicateWatch[key] = { at: now, count: 1 }
  } catch (e) {
    // 诊断逻辑绝不允许影响请求本身
  }
}

/** 「显式 opt-in 后放行裸基本类型」的白名单判定。 */
const isAcceptedPrimitive = value =>
  typeof value === 'boolean' || typeof value === 'number'

/**
 * 把 uni.request 包成 Promise。
 *
 * ★ 必须包这一层：uni-app x 的 `uni.request` **返回 RequestTask，不是 Promise**
 *   （与 uni-app、axios 都不一样）。直接 `uni.request({...}).then(...)` 会在发出请求前
 *   就抛 `TypeError: uni.request(...).then is not a function` ——
 *   表现为所有接口全部失败，而登录页因为兜底文案还会显示成「账号或密码错误」，
 *   排查方向被彻底带偏。（本次真实踩坑）
 *
 * ★ 顺带显式声明 Content-Type：后端只接受 JSON 请求体（实测表单编码会直接
 *   Jackson 解析失败）。uni-app x 对对象型 data 的默认 Content-Type 与 uni-app 不一定一致，
 *   这里按老工程的实际行为（JSON）定死，不依赖默认值。
 *
 * @param {Object} options { method, timeout, url, data, header }
 * @returns {Promise<Object>} 与 uni.request 的 success 回包一致
 */
function uniRequest(options) {
  return new Promise((resolve, reject) => {
    const header = options.header || {}
    const body = options.data
    const hasContentType = Object.keys(header).some(k => k.toLowerCase() === 'content-type')
    if (!hasContentType && body !== null && typeof body === 'object') {
      header['Content-Type'] = 'application/json'
    }
    // ★ method 必须大写：uni-app x 的 uni.request 不再像经典版那样规范化小写值，
    //   传 'post' 会被当成无效值、请求退回默认的 GET，后端于是报
    //   "Request method 'GET' is not supported"（本次真实踩坑，所有 POST 接口都受影响）。
    uni.request({
      method: String(options.method || 'get').toUpperCase(),
      timeout: options.timeout,
      url: options.url,
      data: body,
      header: header,
      // ★ 透传：旧实现调用方传了 dataType:'json' 但这里没往下传，
      //   基座默认值一旦不同，响应体会变字符串并被误判成"格式异常"（审计 P2-2）
      dataType: options.dataType || 'json',
      success: resolve,
      fail: reject
    })
  })
}

/**
 * 构造请求配置，**只在入口做一次**。
 * 双 Token 下 401 会用同一份配置重放请求；若把 params 拼接留在执行函数里，
 * 重放会把 query 再拼一遍（?a=1&a=1），必须在这里固化成完整 URL。
 */
function buildOptions(origin) {
  const cfg = Object.assign({}, origin)
  // header 单独浅拷贝：重放会改写 Authorization / Content-Type，
  // 不能把变更写回调用方传入的对象（部分上传点会复用同一个 header）。
  cfg.header = Object.assign({}, origin.header || {})
  cfg.noAuthHeader = (cfg.headers || {}).isToken === false
  cfg.silent = cfg.silent === true
  cfg.sessionVersion = getSessionVersion()
  cfg.reqSeq = ++requestSeq

  if (cfg.params) {
    // ★ 旧写法 `url + '?' + params` 再 slice(-1)：url 本身已带 ? 时会拼成 `?a=1?b=2`。
    //   tansParams 返回的串以 & 结尾，这里按分隔符判断并去掉尾部 &（审计 P2-1）。
    const query = tansParams(cfg.params)
    if (query) {
      const sep = cfg.url.indexOf('?') === -1 ? '?' : '&'
      cfg.url = cfg.url + sep + query.slice(0, -1)
    }
  }
  // 显式加括号：`||` 优先级低于 `+`，原写法虽等价于当前结果，但语义脆弱易被误读
  cfg.fullUrl = cfg.baseUrl || (baseUrl + cfg.url)
  return cfg
}

/** 每次实际发出前重算 Authorization：重放时 getToken() 已是刷新后的新凭证 */
function applyAuthHeader(cfg) {
  if (cfg.noAuthHeader) return ''
  const token = getToken()
  if (token) {
    cfg.header['clientid'] = clientId
    cfg.header['Authorization'] = 'Bearer ' + token
  } else {
    delete cfg.header['Authorization']
  }
  return token
}

const MAX_AUTH_REPLAYS = 6
const authReplayQueue = []
let activeAuthReplays = 0

function drainAuthReplays() {
  while (activeAuthReplays < MAX_AUTH_REPLAYS && authReplayQueue.length) {
    const { start, resolve, reject } = authReplayQueue.shift()
    activeAuthReplays++
    Promise.resolve().then(start).then(resolve, reject).finally(() => {
      activeAuthReplays--
      drainAuthReplays()
    })
  }
}

function enqueueAuthReplay(start) {
  return new Promise((resolve, reject) => {
    authReplayQueue.push({ start, resolve, reject })
    drainAuthReplays()
  })
}

/**
 * 鉴权失效统一处理：优先静默刷新一次并重放原请求；刷新失败才清态跳登录。
 *
 * ★ 覆盖 HTTP 401/4011 与业务码 401/4011 两种形态。旧实现只在
 *   「HTTP 200 + code 401」时进 session 模块，标准 HTTP 401 会被状态码分支
 *   先拦成「服务请求异常(401)」，既不刷新也不清态，用户会卡在过期界面。
 *
 * ★ 顶号 / 禁用 / 注销等强制失效仍由服务端下发 authFailReason 决定，
 *   刷新接口返回对应原因时原样透传，不会被「自动续期」掩盖。
 */
function handleAuthFail(res, body, cfg, attempt, resolve, reject) {
  const { sentToken, canRefresh, canReplayLatest } = attempt
  // 续期保留同一会话版本，迟到的 401 只能否定发出请求时使用的凭证。
  if (sentToken && sentToken !== getToken()) {
    if (canReplayLatest) {
      runRequest(cfg, canRefresh, false, true).then(resolve, reject)
    } else {
      reject(createSessionChangedError())
    }
    return
  }

  const data = (body !== null && typeof body === 'object') ? body : {}
  const statusCode = res && res.statusCode
  const reason = resolveAuthFailReason(data, (res && res.header) || {})

  const failNow = (finalReason) => {
    const normalized = AUTH_FAIL_MESSAGE[finalReason] ? finalReason : AUTH_FAIL.EXPIRED
    handleAuthFailure(normalized, { silent: cfg.silent })
    const sessionError = new Error(AUTH_FAIL_MESSAGE[normalized])
    sessionError.bizCode = Number(data.code) || statusCode || 401
    sessionError.authFailReason = normalized
    reject(sessionError)
  }

  if (!canRefresh || !shouldRefreshOnAuthFail(cfg)) {
    failNow(reason)
    return
  }

  // 必须用 then(onFulfilled, onRejected) 把「刷新失败」和「重放失败」分开：
  // 若串成一条链，重放请求自身的 500 / 网络错误也会被当成刷新失败而误清登录态。
  console.warn(
    '[request] 鉴权失效，尝试续期并重放: #' + cfg.reqSeq + ' ' + cfg.url +
    ' | 来源: ' + stackHint()
  )
  refreshAccessToken().then(
    () => {
      runRequest(cfg, false, canReplayLatest, true).then(resolve, reject)
    },
    (error) => {
      if (cfg.sessionVersion !== getSessionVersion() || (error && error.sessionChanged)) {
        reject(createSessionChangedError())
        return
      }
      // 网络抖动导致的刷新失败不在此清态：由调用方按普通错误重试，
      // 避免断网就把用户踢下线。服务端明确鉴权失败时按其原因处理。
      if (error && error.networkError && !error.authFailReason) {
        const netError = new Error((error && error.message) || '续期失败，请稍后重试')
        netError.networkError = true
        reject(netError)
        return
      }
      failNow((error && error.authFailReason) || reason)
    }
  )
}

/** 网络层失败的统一文案转换（域名不通 / 未配白名单 / 超时等） */
function toNetworkError(error) {
  let message = (error && (error.message || error.errMsg)) || '请求失败'
  if (typeof message !== 'string') message = '请求失败'
  if (message === 'Network Error') {
    message = '后端接口连接异常'
  } else if (message.includes('timeout')) {
    message = '系统接口请求超时'
  } else if (message.includes('Request failed with status code')) {
    message = '系统接口' + message.slice(-3) + '异常'
  } else if (message.indexOf('url not in domain list') > -1) {
    message = '请求域名未配置，请检查服务器域名白名单'
  } else if (message.indexOf('request:fail') > -1) {
    message = '无法连接服务器，请检查网络或后端服务'
  }
  return new Error(message)
}

function runRequest(cfg, canRefresh, canReplayLatest = true, replay = false) {
  const start = () => {
    if (cfg.sessionVersion !== getSessionVersion()) throw createSessionChangedError()
    const attempt = { sentToken: applyAuthHeader(cfg), canRefresh, canReplayLatest }
    if (!replay) trackDuplicate(cfg)
    return uniRequest({
      method: cfg.method || 'get',
      timeout: cfg.timeout || timeout,
      url: cfg.fullUrl,
      data: cfg.data,
      header: cfg.header,
      dataType: 'json'
    }).then(response => ({ response, attempt }))
  }

  return new Promise((resolve, reject) => {
    const transport = replay ? enqueueAuthReplay(start) : start()
    transport.then(({ response, attempt }) => {
      if (cfg.sessionVersion !== getSessionVersion()) throw createSessionChangedError()
      const res = response
      const statusCode = res.statusCode

      // 标准 HTTP 401 也是鉴权失效，必须与业务码 401 走同一条刷新链路
      if (statusCode === 401 || statusCode === 4011) {
        handleAuthFail(res, res.data, cfg, attempt, resolve, reject)
        return
      }

      if (statusCode < 200 || statusCode >= 300) {
        const httpMsg = statusCode === 502 || statusCode === 504
          ? '服务暂时不可用，请稍后重试'
          : `服务请求异常(${statusCode})`
        if (!cfg.silent) toast(httpMsg)
        // 附带 HTTP 状态码：调用方（如检查点候选池）需要据此区分
        // 「服务端能力缺失可降级」与「鉴权失败不可降级」
        const httpError = new Error(httpMsg)
        httpError.statusCode = statusCode
        reject(httpError)
        return
      }

      const body = res.data
      const bodyIsObject = body !== null && typeof body === 'object'
      if (!bodyIsObject) {
        if (cfg.acceptPrimitive === true && isAcceptedPrimitive(body)) {
          resolve(body)
          return
        }
        const isEmptyBody = body === '' || body === null || typeof body === 'undefined'
        const internalMsg = isEmptyBody
          ? `接口返回空响应体(2xx)：${cfg.method || 'get'} ${cfg.url}`
          : `接口返回非对象响应体(2xx)：${cfg.method || 'get'} ${cfg.url}`
        if (!cfg.silent) {
          toast('服务返回数据格式异常，请稍后重试')
        } else {
          console.warn('[request] ' + internalMsg)
        }
        reject(new Error(internalMsg))
        return
      }

      const code = body.code || 200
      const msg = body.msg || errorCode[code] || errorCode['default']
      if (isAuthFailCode(code)) {
        // 鉴权失效：时效过期 / 被其他设备顶下线 / 账号异常
        // 后端统一以 HTTP 200 + code 401 下发，具体原因在 body.data.authFailReason
        handleAuthFail(res, body, cfg, attempt, resolve, reject)
        return
      } else if (code === 500) {
        if (!cfg.silent) toast(msg)
        const bizError = new Error(msg)
        bizError.bizCode = code
        reject(bizError)
        return
      } else if (code !== 200) {
        if (!cfg.silent) toast(msg)
        const bizError = new Error(msg)
        bizError.bizCode = code
        reject(bizError)
        return
      }
      resolve(body)
    }).catch(error => {
      if (cfg.sessionVersion !== getSessionVersion() || (error && error.sessionChanged)) {
        reject(createSessionChangedError())
        return
      }
      const normalized = toNetworkError(error)
      if (!cfg.silent) toast(normalized.message)
      reject(normalized)
    })
  })
}

const request = (origin) => runRequest(buildOptions(origin), true)

export default request
