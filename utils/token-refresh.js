/**
 * 双 Token 续期协调器（single-flight）。
 *
 * 目标：用户活跃期间一直保持登录；只有主动登出、别处登录（顶号）、
 *       账号禁用 / 注销 / 管理员强制下线才失效。
 *
 * ★ 刻意不复用 utils/request.js 发刷新请求，原因有二：
 *   1) request.js 是本模块的调用方，若经 api/login.js 回引会形成循环依赖；
 *   2) 刷新接口自身的 401 不能走业务失效处理，否则会递归触发刷新。
 *   因此这里用原生 uni.request，并显式沿用 request.js 记录过的两个运行时约束：
 *   method 必须大写、Content-Type 必须为 application/json。
 *
 * ★ 并发控制：同一时刻只允许一个 /auth/refresh 在途。
 *   首页 / 角标等模块会在同一帧打出多个请求，若无 single-flight，
 *   一次性轮换的 refresh token 会被并发请求重复使用，导致除第一个外全部失败并误判为顶号。
 */

import config from '@/config'
import { getRefreshToken, getToken, setCredentials, getSessionVersion, createSessionChangedError } from '@/utils/auth'

/** 与后端 data.authFailReason 及 utils/session.js#AUTH_FAIL 逐字对齐 */
const KNOWN_REASONS = ['EXPIRED', 'KICKED_OUT', 'DISABLED', 'INVALID']

/** 在途的刷新 Promise；null 表示当前没有刷新 */
let inflight = null
let inflightSessionVersion = -1

export function isDualTokenMode() {
  return config.auth.mode === 'dual'
}

/**
 * 业务请求 401 时是否允许先尝试刷新。
 * @param {Object} [options] 请求配置；isRefreshRequest 为真时永远不允许（防御递归）
 */
export function shouldRefreshOnAuthFail(options = {}) {
  return isDualTokenMode() && options.isRefreshRequest !== true && !!getRefreshToken()
}

/** uni.request 的 data 在部分基座上会是字符串，统一解析成对象 */
function parseBody(res) {
  const raw = res && res.data
  if (raw && typeof raw === 'object') return raw
  if (typeof raw === 'string' && raw) {
    try {
      return JSON.parse(raw)
    } catch (e) {
      return {}
    }
  }
  return {}
}

/** 把服务端的鉴权失败转成带 authFailReason 的 Error，供调用方透传给 handleAuthFailure */
function authError(body, statusCode, fallbackMessage) {
  const data = (body && body.data && typeof body.data === 'object') ? body.data : {}
  const raw = data.authFailReason
  const normalized = typeof raw === 'string' ? raw.trim().toUpperCase() : ''
  const error = new Error((body && body.msg) || fallbackMessage)
  error.authFailReason = KNOWN_REASONS.indexOf(normalized) !== -1 ? normalized
    : (Number(body && body.code) === 4011 || statusCode === 4011 ? 'KICKED_OUT' : 'EXPIRED')
  error.bizCode = Number(body && body.code) || statusCode || 401
  return error
}

/**
 * 刷新凭证：用当前 refresh token 换取新的一对凭证并落盘。
 *
 * 标准契约：POST {baseUrl}/auth/refresh
 *   请求 { clientId, grantType: 'refresh_token', refreshToken }
 *   响应 { code: 200, data: { access_token, refresh_token } }
 * 后端应一次性轮换 refresh_token（旧值立即作废），并把新值返回。
 *
 * @returns {Promise<string>} 新的 access token
 * @throws {Error} 服务端明确鉴权失败时带 authFailReason；网络失败时带 networkError=true
 */
export function refreshAccessToken() {
  const sessionVersion = getSessionVersion()
  if (inflight && inflightSessionVersion === sessionVersion) return inflight

  const current = getRefreshToken()
  if (!current) {
    const error = new Error('NO_REFRESH_TOKEN')
    error.authFailReason = 'EXPIRED'
    return Promise.reject(error)
  }

  const promise = new Promise((resolve, reject) => {
    uni.request({
      method: 'POST',
      url: config.baseUrl + config.auth.refreshPath,
      timeout: config.auth.refreshTimeout,
      dataType: 'json',
      header: {
        'Content-Type': 'application/json',
        'clientid': config.clientId
      },
      data: {
        clientId: config.clientId,
        grantType: 'refresh_token',
        refreshToken: current
      },
      success: (res) => {
        if (sessionVersion !== getSessionVersion()) {
          reject(createSessionChangedError())
          return
        }
        const statusCode = res && res.statusCode
        const body = parseBody(res)
        const code = Number(body.code || 200)

        const isAuthFail = statusCode === 401 || statusCode === 4011 || code === 401 || code === 4011
        if (isAuthFail) {
          reject(authError(body, statusCode, '会话已失效，请重新登录'))
          return
        }
        // 5xx / 网关异常不是鉴权失效，不能据此把用户踢下线
        if (statusCode && (statusCode < 200 || statusCode >= 300)) {
          const error = new Error('刷新凭证失败(' + statusCode + ')')
          error.networkError = true
          reject(error)
          return
        }
        if (code !== 200 && code !== 0) {
          const error = new Error((body && body.msg) || '刷新凭证失败')
          error.networkError = true
          reject(error)
          return
        }

        const data = (body.data && typeof body.data === 'object') ? body.data : body
        const access = data.access_token || data.accessToken || data.token
        const refresh = data.refresh_token || data.refreshToken
        if (!access) {
          const error = new Error('刷新响应缺少 access_token')
          error.networkError = true
          reject(error)
          return
        }
        // 标准契约要求返回新 refresh_token（轮换）。后端灰度期若沿用旧值，
        // 这里不打断现有会话，仍以旧 refresh token 继续，避免用户无故掉线。
        try {
          setCredentials(access, refresh || current, sessionVersion)
        } catch (cause) {
          const error = new Error('登录凭证保存失败，请检查设备空间后重试')
          error.networkError = true
          reject(error)
          return
        }
        // 联调观测点：logcat 过滤 [token-refresh]。并发 401 场景下本条只应出现一次，
        // 若出现多次说明 single-flight 失效，一次性轮换的 refresh token 会被并发打爆。
        console.log('[token-refresh] 续期成功' +
          (refresh ? '，refresh token 已轮换' : '，后端未返回新 refresh token'))
        resolve(access)
      },
      fail: (err) => {
        if (sessionVersion !== getSessionVersion()) {
          reject(createSessionChangedError())
          return
        }
        const error = new Error((err && (err.errMsg || err.message)) || '刷新凭证网络失败')
        error.networkError = true
        reject(error)
      }
    })
  }).then(
    (token) => {
      if (inflight === promise) inflight = null
      return token
    },
    (error) => {
      if (inflight === promise) inflight = null
      throw error
    }
  )

  inflight = promise
  inflightSessionVersion = sessionVersion
  return promise
}

/**
 * 从后台恢复时主动续期一次。
 *
 * 为什么需要：双 Token 下旧设备如果长时间不打业务接口，就收不到 401，
 * 也就无法感知「账号已在别处登录」。回前台主动刷新一次，服务端可立即按
 * 会话唯一性判定并回 KICKED_OUT，满足单设备互斥的失效要求。
 *
 * 网络失败一律静默保留登录态（断网不等于会话失效），等下一次业务 401 再判定。
 *
 * @returns {Promise<string>} 成功返回新 token；服务端明确鉴权失败时 reject 带 authFailReason 的 Error
 */
export function refreshOnResume() {
  if (!isDualTokenMode() || !getToken() || !getRefreshToken()) {
    return Promise.resolve('')
  }
  return refreshAccessToken().catch((error) => {
    if (error && error.sessionChanged) return ''

    /**
     * ★ refresh token 自身过期（EXPIRED）≠ 业务会话失效，不能据此清态。
     *
     * 后端已把 App 客户端 access token 设为不过期（expire_in = -1），会话有效性
     * 由业务接口裁决；此时本地 refresh token 到期只意味着「无法主动续期」，
     * 而用户手里的 access token 仍然有效。若这里抛 EXPIRED，会话层会
     * clearLoginState + 跳登录页 —— 表现为「隔一个月打开就要重新登录」，
     * 与「登录时长无限」的目标直接冲突。
     *
     * 真正需要踢人的原因（KICKED_OUT / DISABLED / INVALID）仍原样抛出。
     * 业务请求的 401 不走本函数（见 utils/request.js），那条链路的
     * 「401 → 刷新 → 仍失败 → 清态」语义完全不变，不会因本次放宽而漏清。
     */
    if (error && error.authFailReason === 'EXPIRED') {
      console.warn('[token-refresh] refresh token 已过期，跳过主动续期（access token 仍有效，保留登录态）')
      return ''
    }
    if (error && error.authFailReason) throw error
    console.warn('[token-refresh] 回前台续期失败（网络问题，保留登录态）:', error && error.message)
    return ''
  })
}
