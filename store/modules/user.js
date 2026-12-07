import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import storage from '@/utils/storage'
import constant from '@/utils/constant'
import { isEmpty } from "@/utils/validate"
import { getInfo, login, logout } from '@/api/login'
import { cancelAccount as cancelAccountApi } from '@/api/system/user'
import { getToken, setCredentials, getSessionVersion } from '@/utils/auth'
import { bindPushClientId, unbindPushClientId } from '@/utils/push'
import { clearLoginState, registerLoginStateCleanup } from '@/utils/session'
import { clearRememberedLogin } from '@/utils/remember-login'
import { resolveAccountRoleKey, resolveAccountRoles } from '@/utils/safety-role'
import { DEFAULT_AVATAR, resolveAvatarUrl } from '@/utils/avatar'

/**
 * 注：桌面角标已接回（见 utils/badge.js）。
 * 「角标清理」钩子由 badge.js 自己在模块加载时 registerLoginStateCleanup，
 * 不在这里注册 —— store 只负责清态，角标是它的订阅方。
 */

export const useUserStore = defineStore('user', () => {
  const token = ref(getToken())
  const id = ref(storage.get(constant.id))
  const name = ref(storage.get(constant.name))
  const avatar = ref(storage.get(constant.avatar))
  const avatarPreview = ref('')
  let avatarRevision = 0
  let awaitingAvatarUrl = false
  const roles = ref(storage.get(constant.roles))
  const permissions = ref(storage.get(constant.permissions))

/** 账号唯一身份 key（未命中任何安全角色时为 ''）。 */
  const accountRoleKey = computed(() => resolveAccountRoleKey(roles.value))

/** 按账号唯一身份收窄后的角色集合 —— 所有「按身份判定」的地方都应读这个，而不是 roles。 */
  const accountRoles = computed(() => resolveAccountRoles(roles.value))

  const SET_TOKEN = (val) => {
    token.value = val
  }
  const SET_ID = (val) => {
    id.value = val
    storage.set(constant.id, val)
  }
  const SET_NAME = (val) => {
    name.value = val
    storage.set(constant.name, val)
  }
  const SET_AVATAR = (val) => {
    avatar.value = val
    storage.set(constant.avatar, val)
  }
  const SET_ROLES = (val) => {
    roles.value = val
    storage.set(constant.roles, val)
  }
  const SET_PERMISSIONS = (val) => {
    permissions.value = val
    storage.set(constant.permissions, val)
  }

  // ★ 401 / 被顶号 / 会话过期时，session.clearLoginState() 只清 storage 与 token，
  //   不会动本 store 的 ref —— 旧角色/昵称会继续驱动界面（审计 P1-3：
  //   旧账号身份下仍能看到发布/审批/归档入口）。
  //   注册清理钩子后，失效即刻把内存态一起清掉；注意这里**不写 storage**，
  //   storage 已由 clearLoginState 清理，回写空值反而制造脏键。
  registerLoginStateCleanup(() => {
    token.value = ''
    id.value = ''
    name.value = ''
    avatar.value = ''
    avatarPreview.value = ''
    avatarRevision++
    awaitingAvatarUrl = false
    roles.value = []
    permissions.value = []
  })

  // 登录
  const loginAction = (userInfo) => {
    const username = userInfo.username.trim()
    const password = userInfo.password
    const code = userInfo.code
    const uuid = userInfo.uuid
    return new Promise((resolve, reject) => {
      login(username, password, code, uuid).then(res => {
        // 适配后端返回的嵌套数据结构 res.data.access_token
        const token = res.data?.access_token || res.data?.token || res.access_token || res.token
        // 双 Token：refresh_token 由后端登录时一并签发，只用于 /auth/refresh，
        // 绝不随业务请求外发。字段名同时兼容下划线与驼峰。
        const refresh = res.data?.refresh_token || res.data?.refreshToken
          || res.refresh_token || res.refreshToken
        // 关键：拿不到 token 时必须按失败处理，否则页面会误以为登录成功而继续跳转，
        // 跳转又被路由守卫拦回登录页，表现为“点了登录没反应”
        if (!token) {
          reject(new Error(res.msg || '登录失败：未获取到登录凭证'))
          return
        }
        // 一次写入两个凭证；refresh 为空时 setCredentials 会清掉旧值，
        // 避免上一账号的 refresh token 被复用到新会话（跨账号串号）。
        setCredentials(token, refresh)
        SET_TOKEN(token)
        resolve(token)
      }).catch(error => {
        reject(error)
      })
    })
  }

  // 获取用户信息
  const getInfoAction = () => {
    const requestedAvatarRevision = avatarRevision
    return new Promise((resolve, reject) => {
      getInfo().then(res => {
        // 实际用户信息在 res.data.user
        const user = res.data?.user || res.user || res
        // 头像地址三种返回形态（字符串 / data.imgUrl / imgUrl）统一由 utils/avatar 解析，
        // 空值回落默认头像 —— 这里不再各写一份拼接逻辑
        const avatarUrl = resolveAvatarUrl(user.avatar)
        const userid = (isEmpty(user) || isEmpty(user.userId)) ? "" : user.userId
        const username = (isEmpty(user) || isEmpty(user.nickName)) ? "" : user.nickName
        // roles 和 permissions 在 res.data 下
        const roles = res.data?.roles || res.roles
        const permissions = res.data?.permissions || res.permissions
        SET_PERMISSIONS(Array.isArray(permissions) ? permissions : [])
        if (Array.isArray(roles) && roles.length > 0) {
          SET_ROLES(roles)
        } else {
          SET_ROLES(['ROLE_DEFAULT'])
        }
		SET_ID(userid)
        SET_NAME(username)
        if (requestedAvatarRevision === avatarRevision) {
          if (awaitingAvatarUrl && avatarUrl !== DEFAULT_AVATAR) {
            SET_AVATAR(avatarUrl)
            awaitingAvatarUrl = false
          } else if (!awaitingAvatarUrl && avatarUrl !== avatar.value) {
            avatarPreview.value = ''
            SET_AVATAR(avatarUrl)
          }
        }
        bindPushClientId().catch(() => {})
        resolve(res)
      }).catch(error => {
        reject(error)
      })
    })
  }

  const setUploadedAvatar = (filePath, response) => {
    const url = resolveAvatarUrl(response)
    avatarRevision++
    avatarPreview.value = filePath
    awaitingAvatarUrl = url === DEFAULT_AVATAR
    if (awaitingAvatarUrl) {
      getInfoAction().catch(() => {})
    } else {
      SET_AVATAR(url)
    }
  }

  const logOutAction = () => {
    const sessionVersion = getSessionVersion()
    return new Promise((resolve) => {
      Promise.resolve()
        .then(() => sessionVersion === getSessionVersion() ? unbindPushClientId() : undefined)
        .catch(() => {})
        // ★ 不传参：api/login.js#logout 声明无参，且此时 token 还没清
        //   （clearLoginState 在下面的 finally 里），鉴权头由 utils/request.js
        //   读 getToken() 自动带上 —— 原来传的 token.value 是被忽略的死参数。
        .then(() => sessionVersion === getSessionVersion() ? logout() : undefined)
        .catch(() => {})
        .finally(() => {
          if (sessionVersion !== getSessionVersion()) {
            resolve()
            return
          }
          SET_TOKEN('')
          SET_ROLES([])
          SET_PERMISSIONS([])
          // token / refresh_token / storage_data / notice_read_keys / 角标 统一由此清除。
          // 服务端侧：上面的 /auth/logout 必须同时吊销本设备的 refresh token，
          // 否则用户主动退出后，旧 refresh token 仍可换出新的 access token。
          clearLoginState()
          resolve()
        })
    })
  }

  /**
   * 注销账号：调用后端注销接口，成功后只清本地登录态。
   *
   * 与 logOutAction 的区别（不要合并）：
   * - 注销成功后服务端账号已删除、token 已失效，再调 /auth/logout 必然 401，
   *   所以这里**不**走 logout()，也不做 unbindPushClientId（同样需要有效 token）；
   * - 失败时不清理任何本地状态：账号仍然存在，用户应停留在当前页看到失败原因。
   *
   * @param {{reason?: string}} [payload] 注销原因（可选，后端可留档）
   * @returns {Promise<Object>} 接口原始响应
   */
  const cancelAccountAction = (payload) => {
    return new Promise((resolve, reject) => {
      cancelAccountApi(payload).then(res => {
        clearRememberedLogin()
        SET_TOKEN('')
        SET_ROLES([])
        SET_PERMISSIONS([])
        // token / storage_data / notice_read_keys / 检查表草稿 等统一由此清除
        clearLoginState()
        resolve(res)
      }).catch(reject)
    })
  }

  return {
    token,
    id,
    name,
    avatar,
    avatarPreview,
    roles,
    permissions,
    accountRoleKey,
    accountRoles,
    setUploadedAvatar,
    login: loginAction,
    getInfo: getInfoAction,
    logOut: logOutAction,
    /** 注销账号（不可逆）：成功后本地登录态已清空，调用方只需跳转登录页 */
    cancelAccount: cancelAccountAction
  }
})
