/**
 * 登录凭证的本地存取。
 *
 * 双 Token 机制（见 config.js#auth）：
 *   - access token：短效，随每个业务请求发送，服务端校验其有效性；
 *   - refresh token：长效且一次性轮换，仅在 /auth/refresh 时使用，绝不随业务请求外发。
 * 两者都做与旧版一致的轻量混淆落盘（防肉眼直读，不构成加密，见 TOKEN_SALT 注释）。
 *
 * ★ 这里不再做任何「本地有效期」判定。会话是否有效的唯一权威是服务端：
 *   本地时间戳既能被改系统时间绕过，也会与服务端会话状态漂移。
 *   失效统一由 401 → 刷新失败 → utils/session.js#handleAuthFailure 处理。
 */

import config from '@/config'

const CredentialServerKey = 'App-Credential-Server'
const TokenKey = 'App-Token'
const RefreshTokenKey = 'App-Refresh-Token'
/** 旧版本遗留的时间戳键：不再写入，仅在清态时顺手删掉，避免脏键永久残留 */
const LEGACY_TokenTimeKey = 'App-Token-Time'

// 登录与清态都会换代。正常续期沿用同一代，供在途请求判断归属。
let sessionVersion = 0

// 内存写穿缓存：避免每次请求/路由守卫/角标同步都做 2 次同步 Storage IPC + 逐字 hex 解码
let cacheLoaded = false
let cachedServer = ''
let cachedAccess = ''
let cachedRefresh = ''

function sanitizeTokenValue(value) {
  return (!value || value === 'undefined' || value === 'null') ? '' : value
}

function ensureCredentialCache() {
  if (cacheLoaded) return
  const server = uni.getStorageSync(CredentialServerKey)
  cachedServer = server === undefined || server === null ? '' : String(server)
  cachedAccess = sanitizeTokenValue(unwrapToken(uni.getStorageSync(TokenKey)))
  cachedRefresh = sanitizeTokenValue(unwrapToken(uni.getStorageSync(RefreshTokenKey)))
  cacheLoaded = true
}

export function getSessionVersion() {
  return sessionVersion
}

export function createSessionChangedError() {
  const error = new Error('登录状态已变化，请重新操作')
  error.sessionChanged = true
  return error
}

/**
 * 落盘格式版本标记。带此前缀的按混淆格式解，不带的按历史明文直读，
 * 保证老用户升级后不会被强制重新登录。
 */
const TOKEN_MARK = 'v2:'

/** 异或盐。仅用于让落盘内容不可肉眼直读，**不构成加密**——盐就在包里。 */
const TOKEN_SALT = 'zxt-token-salt-2026'

/**
 * 轻量混淆：逐字符异或后转十六进制。
 * 目的只有一个：手机文件区/备份里翻到的是一串 hex，而不是可直接复制去调接口的 JWT。
 * 真正的防线必须在服务端（refresh token 一次性轮换、绑定设备、可主动吊销）。
 * @param {string} text
 * @returns {string}
 */
function wrapToken(text) {
  let out = ''
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    // 单字节以外的字符异或后无法用两位 hex 表达，宁可不混淆也不能写坏数据
    if (code > 0xff) return text
    const mixed = code ^ TOKEN_SALT.charCodeAt(i % TOKEN_SALT.length)
    // 不依赖 padStart，兼容低版本运行时
    out += ('0' + (mixed & 0xff).toString(16)).slice(-2)
  }
  return TOKEN_MARK + out
}

/**
 * 还原 token。兼容历史明文格式（无标记）。
 * @param {string} stored 存储中的原始值
 * @returns {string} 解不出时返回空串
 */
function unwrapToken(stored) {
  const raw = String(stored === undefined || stored === null ? '' : stored)
  if (!raw) return ''
  if (raw.indexOf(TOKEN_MARK) !== 0) return raw

  const hex = raw.slice(TOKEN_MARK.length)
  if (!hex || hex.length % 2 !== 0 || /[^0-9a-f]/i.test(hex)) return ''

  let out = ''
  for (let i = 0; i < hex.length; i += 2) {
    const mixed = parseInt(hex.slice(i, i + 2), 16)
    if (isNaN(mixed)) return ''
    out += String.fromCharCode(mixed ^ TOKEN_SALT.charCodeAt((i / 2) % TOKEN_SALT.length))
  }
  return out
}

/** 读一条落盘凭证，顺带过滤历史脏数据（'undefined' / 'null' 字符串） */
function readCredential(key) {
  ensureCredentialCache()
  if (cachedServer !== config.baseUrl) {
    // 历史凭证没有服务归属，升级后需要重新登录，避免发往其他服务。
    if (cachedAccess || cachedRefresh || uni.getStorageSync(TokenKey) || uni.getStorageSync(RefreshTokenKey)) {
      removeToken()
    }
    return ''
  }
  return key === TokenKey ? cachedAccess : cachedRefresh
}

/**
 * 读取 access token。
 * 注意：这里只判断「有没有」，不判断「过期没过期」——过期由服务端 401 告知。
 * @returns {string} 无凭证时返回空串
 */
export function getToken() {
  return readCredential(TokenKey)
}

/** 读取 refresh token（仅 /auth/refresh 使用，禁止拼进业务请求头） */
export function getRefreshToken() {
  return readCredential(RefreshTokenKey)
}

/**
 * 写入 access token。
 * 保留此导出供兼容调用；新代码请直接用 setCredentials 一次写入两个凭证。
 * @param {string} token
 */
export function setToken(token) {
  if (!token) {
    removeToken()
    return ''
  }
  if (!cacheLoaded) ensureCredentialCache()
  const raw = String(token)
  uni.setStorageSync(CredentialServerKey, config.baseUrl)
  uni.setStorageSync(TokenKey, wrapToken(raw))
  cacheLoaded = true
  cachedServer = config.baseUrl
  cachedAccess = sanitizeTokenValue(raw)
  sessionVersion += 1
  return token
}

/** 写入 refresh token；空值即删除，避免跨账号残留旧会话凭证 */
export function setRefreshToken(token) {
  if (!cacheLoaded) ensureCredentialCache()
  if (!token) {
    uni.removeStorageSync(RefreshTokenKey)
    cachedRefresh = ''
    return ''
  }
  const raw = String(token)
  uni.setStorageSync(CredentialServerKey, config.baseUrl)
  uni.setStorageSync(RefreshTokenKey, wrapToken(raw))
  cacheLoaded = true
  cachedServer = config.baseUrl
  cachedRefresh = sanitizeTokenValue(raw)
  return token
}

/**
 * 一次性写入一对凭证（登录成功 / 刷新成功时调用）。
 *
 * ★ refreshToken 为空时必须显式清掉旧值：后端灰度期可能只返回 access_token，
 *   若留着上一账号的 refresh token，会出现「用 A 的 refresh token 换 B 的 access token」。
 *   清掉后本会话退化为单 Token，401 走统一失效处理，不会串账号。
 *
 * @param {string} accessToken
 * @param {string} [refreshToken]
 * @param {number} [expectedSessionVersion] 续期时传入发起版本，登录时省略以开启新会话
 */
export function setCredentials(accessToken, refreshToken = '', expectedSessionVersion) {
  if (expectedSessionVersion !== undefined && expectedSessionVersion !== sessionVersion) {
    throw createSessionChangedError()
  }
  if (!accessToken) {
    removeToken()
    return ''
  }
  const keys = [TokenKey, RefreshTokenKey, CredentialServerKey]
  const previous = keys.map(key => uni.getStorageSync(key))
  try {
    uni.setStorageSync(CredentialServerKey, config.baseUrl)
    // 先保存轮换后的 refresh token，全部成功后再推进会话版本。
    if (refreshToken) uni.setStorageSync(RefreshTokenKey, wrapToken(String(refreshToken)))
    else uni.removeStorageSync(RefreshTokenKey)
    uni.setStorageSync(TokenKey, wrapToken(String(accessToken)))
    cacheLoaded = true
    cachedServer = config.baseUrl
    cachedAccess = sanitizeTokenValue(String(accessToken))
    cachedRefresh = refreshToken ? sanitizeTokenValue(String(refreshToken)) : ''
  } catch (error) {
    cacheLoaded = false
    cachedServer = ''
    cachedAccess = ''
    cachedRefresh = ''
    keys.forEach((key, index) => {
      try {
        if (previous[index]) uni.setStorageSync(key, previous[index])
        else uni.removeStorageSync(key)
      } catch (restoreError) {}
    })
    throw error
  }
  if (expectedSessionVersion === undefined) sessionVersion += 1
  return accessToken
}

/** 清除全部登录凭证（主动登出 / 顶号 / 刷新失败时调用） */
export function removeToken() {
  sessionVersion += 1
  cacheLoaded = true
  cachedServer = ''
  cachedAccess = ''
  cachedRefresh = ''
  uni.removeStorageSync(TokenKey)
  uni.removeStorageSync(RefreshTokenKey)
  uni.removeStorageSync(LEGACY_TokenTimeKey)
  uni.removeStorageSync(CredentialServerKey)
}

/**
 * 是否存在可用于自动续期的 refresh token。
 * 供请求层决定「401 时先刷新」还是「直接清态」。
 */
export function canRefreshSession() {
  return !!getRefreshToken()
}
