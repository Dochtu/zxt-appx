import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import storage from '@/utils/storage'
import constant from '@/utils/constant'
import { isEmpty } from "@/utils/validate"
import { getInfo, login, logout, selectLoginUnit, switchLoginUnit } from '@/api/login'
import { cancelAccount as cancelAccountApi } from '@/api/system/user'
import { getToken, setCredentials, getSessionVersion, createSessionChangedError } from '@/utils/auth'
import { bindPushClientId, unbindPushClientId } from '@/utils/push'
import { clearLoginState, registerLoginStateCleanup } from '@/utils/session'
import { clearRememberedLogin } from '@/utils/remember-login'
import {
  getAccountRoleTitle,
  resolveAccountRoleKey,
  resolveAccountRoles
} from '@/utils/safety-role'
import {
  findUnitIdentity,
  normalizeUnitIdentities
} from '@/utils/safety-identity'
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
  const deptId = ref(String(storage.get(constant.deptId) || ''))
  const deptName = ref(String(storage.get(constant.deptName) || ''))
  const unitIdentities = ref(normalizeUnitIdentities(storage.get(constant.unitIdentities)))

/** 账号唯一身份 key（未命中任何安全角色时为 ''）。 */
  const accountRoleKey = computed(() => resolveAccountRoleKey(roles.value))

/** 按账号唯一身份收窄后的角色集合 —— 所有「按身份判定」的地方都应读这个，而不是 roles。 */
  const accountRoles = computed(() => resolveAccountRoles(roles.value))

/** 当前生效身份展示文案（安全角色标题）。 */
  const activeIdentityLabel = computed(() => getAccountRoleTitle(roles.value || []))

/** 当前激活的单位身份对象（若 unitIdentities 已缓存或后端已下发）。 */
  const currentUnitIdentity = computed(() => findUnitIdentity(unitIdentities.value, deptId.value))

/** 当前账号是否关联了多个单位身份，可在 APP 内直接切换。 */
  const canSwitchUnit = computed(() => Array.isArray(unitIdentities.value) && unitIdentities.value.length > 1)

  let inflightInfoPromise = null
  let inflightInfoSession = -1
  let inflightInfoAvatarRev = -1
  let lastInfoAt = 0
  let lastInfoRes = null
  let lastInfoSession = -1

  function resetGetInfoCache() {
    inflightInfoPromise = null
    inflightInfoSession = -1
    inflightInfoAvatarRev = -1
    lastInfoAt = 0
    lastInfoRes = null
    lastInfoSession = -1
  }

  function sameJson(a, b) {
    if (a === b) return true
    try {
      return JSON.stringify(a) === JSON.stringify(b)
    } catch (e) {
      return false
    }
  }

  function persistAllUserFields() {
    const entries = {
      [constant.id]: id.value,
      [constant.name]: name.value,
      [constant.avatar]: avatar.value,
      [constant.roles]: roles.value,
      [constant.permissions]: permissions.value,
      [constant.deptId]: deptId.value,
      [constant.deptName]: deptName.value,
      [constant.unitIdentities]: unitIdentities.value
    }
    if (typeof storage.setMany === 'function') {
      storage.setMany(entries)
      return
    }
    Object.keys(entries).forEach(k => storage.set(k, entries[k]))
  }

  const SET_TOKEN = (val) => {
    token.value = val
  }
  const SET_ID = (val, options = {}) => {
    const changed = id.value !== val
    if (changed) id.value = val
    if (changed && options.persist !== false) storage.set(constant.id, val)
    return changed
  }
  const SET_NAME = (val, options = {}) => {
    const changed = name.value !== val
    if (changed) name.value = val
    if (changed && options.persist !== false) storage.set(constant.name, val)
    return changed
  }
  const SET_AVATAR = (val, options = {}) => {
    const changed = avatar.value !== val
    if (changed) avatar.value = val
    if (changed && options.persist !== false) storage.set(constant.avatar, val)
    return changed
  }
  const SET_ROLES = (val, options = {}) => {
    const changed = !Array.isArray(roles.value) || !sameJson(roles.value, val)
    if (changed) roles.value = val
    if (changed && options.persist !== false) storage.set(constant.roles, val)
    return changed
  }
  const SET_PERMISSIONS = (val, options = {}) => {
    const changed = !Array.isArray(permissions.value) || !sameJson(permissions.value, val)
    if (changed) permissions.value = val
    if (changed && options.persist !== false) storage.set(constant.permissions, val)
    return changed
  }
  const SET_DEPT = (deptIdVal, deptNameVal, options = {}) => {
    const idStr = deptIdVal === undefined || deptIdVal === null ? '' : String(deptIdVal).trim()
    const nameStr = deptNameVal === undefined || deptNameVal === null ? '' : String(deptNameVal).trim()
    const idChanged = deptId.value !== idStr
    const nameChanged = deptName.value !== nameStr
    if (idChanged) deptId.value = idStr
    if (nameChanged) deptName.value = nameStr
    if (options.persist !== false) {
      if (idChanged) storage.set(constant.deptId, idStr)
      if (nameChanged) storage.set(constant.deptName, nameStr)
    }
    return idChanged || nameChanged
  }
  const SET_UNIT_IDENTITIES = (val, options = {}) => {
    const normalized = normalizeUnitIdentities(val)
    const changed = !Array.isArray(unitIdentities.value) || !sameJson(unitIdentities.value, normalized)
    if (changed) unitIdentities.value = normalized
    if (changed && options.persist !== false) storage.set(constant.unitIdentities, normalized)
    return changed
  }

  // ★ 401 / 被顶号 / 会话过期时，session.clearLoginState() 只清 storage 与 token，
  //   不会动本 store 的 ref —— 旧角色/昵称会继续驱动界面（审计 P1-3：
  //   旧账号身份下仍能看到发布/审批/归档入口）。
  //   注册清理钩子后，失效即刻把内存态一起清掉；注意这里**不写 storage**，
  //   storage 已由 clearLoginState 清理，回写空值反而制造脏键。
  registerLoginStateCleanup(() => {
    resetGetInfoCache()
    token.value = ''
    id.value = ''
    name.value = ''
    avatar.value = ''
    avatarPreview.value = ''
    avatarRevision++
    awaitingAvatarUrl = false
    roles.value = []
    permissions.value = []
    deptId.value = ''
    deptName.value = ''
    unitIdentities.value = []
  })

  function applyLoginCredentials(res) {
    // 适配后端返回的嵌套数据结构 res.data.access_token
    const accessToken = res?.data?.access_token || res?.data?.token || res?.access_token || res?.token
    // 双 Token：refresh_token 由后端登录时一并签发，只用于 /auth/refresh，
    // 绝不随业务请求外发。字段名同时兼容下划线与驼峰。
    const refresh = res?.data?.refresh_token || res?.data?.refreshToken
      || res?.refresh_token || res?.refreshToken
    // 关键：拿不到 token 时必须按失败处理，否则页面会误以为登录成功而继续跳转，
    // 跳转又被路由守卫拦回登录页，表现为“点了登录没反应”
    if (!accessToken) {
      throw new Error((res && res.msg) || '登录失败：未获取到登录凭证')
    }
    // 一次写入两个凭证；refresh 为空时 setCredentials 会清掉旧值，
    // 避免上一账号的 refresh token 被复用到新会话（跨账号串号）。
    setCredentials(accessToken, refresh)
    resetGetInfoCache()
    SET_TOKEN(accessToken)
    return accessToken
  }

  // 登录（支持多单位账号检测：返回 { requireUnitSelection, ... }）
  const loginAction = (userInfo) => {
    const username = String(userInfo.username || '').trim()
    const password = userInfo.password
    const code = userInfo.code
    const uuid = userInfo.uuid
    const options = {
      deptId: userInfo.deptId,
      tenantId: userInfo.tenantId
    }
    return new Promise((resolve, reject) => {
      login(username, password, code, uuid, options).then(res => {
        const payload = (res && res.data && typeof res.data === 'object') ? res.data : res
        if (payload && payload.requireUnitSelection === true) {
          const preAuthToken = payload.preAuthToken === undefined || payload.preAuthToken === null
            ? ''
            : String(payload.preAuthToken).trim()
          const units = normalizeUnitIdentities(payload.unitIdentities)
          if (!preAuthToken || !units.length) {
            reject(new Error((res && res.msg) || '未获取到可选单位身份，请重新登录'))
            return
          }
          resolve({
            requireUnitSelection: true,
            preAuthToken,
            unitIdentities: units
          })
          return
        }

        const accessToken = applyLoginCredentials(res)
        if (Array.isArray(payload && payload.unitIdentities)) {
          SET_UNIT_IDENTITIES(payload.unitIdentities)
        }
        resolve({
          requireUnitSelection: false,
          token: accessToken
        })
      }).catch(error => {
        reject(error)
      })
    })
  }

  // 登录第二步：提交选择的单位身份并签发正式令牌
  const selectUnitAction = ({ preAuthToken, deptId: targetDeptId, unitIdentities: loginUnits } = {}) => {
    const tokenArg = preAuthToken === undefined || preAuthToken === null ? '' : String(preAuthToken).trim()
    const deptArg = targetDeptId === undefined || targetDeptId === null ? '' : String(targetDeptId).trim()
    if (!tokenArg || !deptArg) {
      return Promise.reject(new Error('缺少单位登录参数，请重新登录'))
    }
    return new Promise((resolve, reject) => {
      selectLoginUnit(tokenArg, deptArg).then(res => {
        const accessToken = applyLoginCredentials(res)
        if (Array.isArray(loginUnits) && loginUnits.length) {
          SET_UNIT_IDENTITIES(loginUnits)
          const matched = findUnitIdentity(loginUnits, deptArg)
          SET_DEPT(deptArg, matched ? matched.deptName : '')
        } else {
          SET_DEPT(deptArg, '')
        }
        resolve(accessToken)
      }).catch(error => {
        reject(error)
      })
    })
  }

  // 获取用户信息
  const getInfoAction = (options = {}) => {
    const opts = options && typeof options === 'object' ? options : {}
    const force = opts.force === true
    const maxAgeMs = Number(opts.maxAgeMs) || 0
    const sessionVersion = getSessionVersion()

    if (!force && maxAgeMs > 0 && lastInfoAt > 0 && lastInfoSession === sessionVersion &&
        Date.now() - lastInfoAt < maxAgeMs && lastInfoRes !== null) {
      return Promise.resolve(lastInfoRes)
    }
    if (!force && inflightInfoPromise && inflightInfoSession === sessionVersion &&
        inflightInfoAvatarRev === avatarRevision) {
      return inflightInfoPromise
    }

    const requestedAvatarRevision = avatarRevision
    const task = new Promise((resolve, reject) => {
      getInfo().then(res => {
        // 实际用户信息在 res.data.user
        const user = res.data?.user || res.user || res
        // 头像地址三种返回形态（字符串 / data.imgUrl / imgUrl）统一由 utils/avatar 解析，
        // 空值回落默认头像 —— 这里不再各写一份拼接逻辑
        const avatarUrl = resolveAvatarUrl(user.avatar)
        const userid = (isEmpty(user) || isEmpty(user.userId)) ? "" : user.userId
        const username = (isEmpty(user) || isEmpty(user.nickName)) ? "" : user.nickName
        const nextDeptId = user?.deptId ?? user?.dept?.deptId ?? ''
        const nextDeptName = user?.deptName || user?.dept?.deptName || ''
        // roles 和 permissions 在 res.data 下
        const nextRoles = res.data?.roles || res.roles
        const nextPermissions = res.data?.permissions || res.permissions
        const nextUnitIdentities = res.data?.unitIdentities || res.unitIdentities
        let changed = false
        if (SET_PERMISSIONS(Array.isArray(nextPermissions) ? nextPermissions : [], { persist: false })) changed = true
        if (Array.isArray(nextRoles) && nextRoles.length > 0) {
          if (SET_ROLES(nextRoles, { persist: false })) changed = true
        } else {
          if (SET_ROLES(['ROLE_DEFAULT'], { persist: false })) changed = true
        }
        if (SET_ID(userid, { persist: false })) changed = true
        if (SET_NAME(username, { persist: false })) changed = true
        if (SET_DEPT(nextDeptId, nextDeptName, { persist: false })) changed = true
        if (Array.isArray(nextUnitIdentities)) {
          if (SET_UNIT_IDENTITIES(nextUnitIdentities, { persist: false })) changed = true
        }
        if (requestedAvatarRevision === avatarRevision) {
          if (awaitingAvatarUrl && avatarUrl !== DEFAULT_AVATAR) {
            if (SET_AVATAR(avatarUrl, { persist: false })) changed = true
            awaitingAvatarUrl = false
          } else if (!awaitingAvatarUrl && avatarUrl !== avatar.value && !(avatarPreview.value && avatarUrl === DEFAULT_AVATAR)) {
            avatarPreview.value = ''
            if (SET_AVATAR(avatarUrl, { persist: false })) changed = true
          }
        }
        if (changed && sessionVersion === getSessionVersion()) {
          persistAllUserFields()
        }
        if (sessionVersion === getSessionVersion()) {
          lastInfoAt = Date.now()
          lastInfoRes = res
          lastInfoSession = sessionVersion
        }
        bindPushClientId().catch(() => {})
        resolve(res)
      }).catch(error => {
        reject(error)
      })
    })
    inflightInfoPromise = task
    inflightInfoSession = sessionVersion
    inflightInfoAvatarRev = requestedAvatarRevision
    const clear = () => {
      if (inflightInfoPromise === task) inflightInfoPromise = null
    }
    task.then(clear, clear)
    return task
  }

  // 登录后在 APP 内切换账号自身关联的单位身份
  const switchUnitAction = async (targetDeptId) => {
    const target = targetDeptId === undefined || targetDeptId === null ? '' : String(targetDeptId).trim()
    if (!target) {
      throw new Error('请选择要切换的身份')
    }
    if (deptId.value && target === deptId.value) {
      throw new Error('当前已处于该身份')
    }
    const sessionVersion = getSessionVersion()
    const res = await switchLoginUnit(target)
    if (sessionVersion !== getSessionVersion()) {
      throw createSessionChangedError()
    }
    const payload = (res && res.data && typeof res.data === 'object') ? res.data : res
    const nextToken = payload && (payload.access_token || payload.token)
    if (nextToken) {
      applyLoginCredentials(res)
    }
    if (Array.isArray(payload && payload.unitIdentities)) {
      SET_UNIT_IDENTITIES(payload.unitIdentities)
    }
    resetGetInfoCache()
    await getInfoAction({ force: true })
    if (deptId.value && deptId.value !== target) {
      throw new Error('身份切换未生效，请稍后重试')
    }
    return {
      deptId: deptId.value || target,
      deptName: deptName.value
    }
  }

  const setUploadedAvatar = (filePath, response) => {
    const url = resolveAvatarUrl(response)
    avatarRevision++
    resetGetInfoCache()
    avatarPreview.value = filePath
    awaitingAvatarUrl = url === DEFAULT_AVATAR
    if (awaitingAvatarUrl) {
      getInfoAction({ force: true }).catch(() => {})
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
          resetGetInfoCache()
          SET_TOKEN('')
          SET_ROLES([])
          SET_PERMISSIONS([])
          SET_DEPT('', '')
          SET_UNIT_IDENTITIES([])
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
        resetGetInfoCache()
        SET_TOKEN('')
        SET_ROLES([])
        SET_PERMISSIONS([])
        SET_DEPT('', '')
        SET_UNIT_IDENTITIES([])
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
    deptId,
    deptName,
    unitIdentities,
    currentUnitIdentity,
    canSwitchUnit,
    accountRoleKey,
    accountRoles,
    activeIdentityLabel,
    setUploadedAvatar,
    login: loginAction,
    selectUnit: selectUnitAction,
    getInfo: getInfoAction,
    switchUnit: switchUnitAction,
    logOut: logOutAction,
    /** 注销账号（不可逆）：成功后本地登录态已清空，调用方只需跳转登录页 */
    cancelAccount: cancelAccountAction
  }
})
