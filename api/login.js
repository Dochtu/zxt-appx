import request from '@/utils/request'
import config from '@/config'
const clientId = config.clientId
// 登录方法
export function login(username, password, code, uuid, options = {}) {
  const data = {
    clientId: clientId,
    grantType: 'password',
    username,
    password,
    code,
    uuid
  }
  if (options && options.deptId !== undefined && options.deptId !== null && String(options.deptId).trim() !== '') {
    data.deptId = String(options.deptId).trim()
  }
  if (options && options.tenantId !== undefined && options.tenantId !== null && String(options.tenantId).trim() !== '') {
    data.tenantId = String(options.tenantId).trim()
  }
  return request({
    url: '/auth/login',
    headers: {
      isToken: false
    },
    header: {
      clientid: clientId
    },
    method: 'post',
    data: data
  })
}

// 登录时多单位身份选择（第二步确认单位并签发正式令牌）
export function selectLoginUnit(preAuthToken, deptId) {
  return request({
    url: '/auth/login/select-unit',
    headers: {
      isToken: false
    },
    header: {
      clientid: clientId
    },
    method: 'post',
    silent: true,
    data: {
      preAuthToken: String(preAuthToken || ''),
      deptId: String(deptId === undefined || deptId === null ? '' : deptId),
      clientId: clientId
    }
  })
}

// 登录后在 APP 内切换账号所属单位身份
export function switchLoginUnit(deptId) {
  return request({
    url: '/auth/switch-unit',
    method: 'post',
    silent: true,
    data: {
      deptId: String(deptId === undefined || deptId === null ? '' : deptId),
      clientId: clientId
    }
  })
}

// 注册方法
export function register(data) {
  return request({
    url: '/auth/register',
    headers: {
      isToken: false
    },
    method: 'post',
    data: data
  })
}

// 获取用户详细信息
export function getInfo() {
  return request({
    'url': '/system/user/getInfo',
    'method': 'get'
  })
}

// 退出方法
export function logout() {
  return request({
    'url': '/auth/logout',
    'method': 'post'
  })
}

// 获取验证码
export function getCodeImg() {
  return request({
    'url': '/captchaImage',
    headers: {
      isToken: false
    },
    method: 'get',
    timeout: 20000
  })
}
