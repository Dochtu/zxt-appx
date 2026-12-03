import config from '@/config'

// #ifdef APP-ANDROID || APP-IOS || APP-HARMONY
import { readLoginSecret, writeLoginSecret, removeLoginSecret } from '@/uni_modules/zxt-login-secret'
// #endif

// 普通存储只保留服务地址，避免跨环境回填，也避免重装后回填残留的钥匙串记录。
const REMEMBERED_LOGIN_SERVER_KEY = 'remembered_login_server'

export const canRememberLogin = typeof readLoginSecret === 'function'

export function readRememberedLogin() {
  if (!canRememberLogin) return null
  try {
    if (uni.getStorageSync(REMEMBERED_LOGIN_SERVER_KEY) !== config.baseUrl) return null
    const raw = readLoginSecret()
    if (!raw) return null
    const credentials = JSON.parse(raw)
    if (typeof credentials?.username !== 'string' || !credentials.username) return null
    const rememberUsername = credentials.rememberUsername !== false
    const password = typeof credentials.password === 'string' ? credentials.password : ''
    if (rememberUsername || password) return { username: credentials.username, password, rememberUsername }
  } catch (error) {}
  return null
}

export function saveRememberedLogin(username, password, rememberUsername, rememberPassword) {
  if (!canRememberLogin) return false
  if (!rememberUsername && !rememberPassword) return clearRememberedLogin()
  // 仅记住密码时，安全存储中的账号用来校验归属，登录页不回填账号。
  const credentials = { username, password: rememberPassword ? password : '', rememberUsername }
  try {
    uni.removeStorageSync(REMEMBERED_LOGIN_SERVER_KEY)
    if (writeLoginSecret(JSON.stringify(credentials))) {
      uni.setStorageSync(REMEMBERED_LOGIN_SERVER_KEY, config.baseUrl)
      return true
    }
  } catch (error) {}
  clearRememberedLogin()
  return false
}

export function clearRememberedLogin() {
  if (!canRememberLogin) return true
  try {
    uni.removeStorageSync(REMEMBERED_LOGIN_SERVER_KEY)
  } catch (error) {
    // 仍尝试删除系统安全存储中的凭据。
  }
  try {
    return removeLoginSecret()
  } catch (error) {
    return false
  }
}
