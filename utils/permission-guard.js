/**
 * 路由守卫（uni-app x 版）
 *
 * 与老工程 permission.js 的差异：
 *   老版在模块顶层直接 `uni.addInterceptor`，一旦该 API 在 uni-app x 上不可用，
 *   整个应用启动就崩。这里改成「先探测再安装 + 全程 try/catch」：
 *   - 可用 → 行为与老工程一致（未登录跳登录页、已登录不许回登录页）
 *   - 不可用 → 打一条 warn，不阻断启动；此时由各页面自己校验 token 兜底
 *
 * 待验证项：uni-app x 是否支持 uni.addInterceptor（README「六、待验证的技术假设」）。
 * 验证结果决定这里是「保留」还是「改用页面级守卫 composable」。
 */

import { getToken } from '@/utils/auth'
import { LOGIN_PAGE, HOME_PAGE, SPLASH_PAGE, UPDATE_DIALOG_PAGE, reLaunchToLogin } from '@/utils/routes'

/**
 * ★ 迁移期开关：为 true 时，未登录也允许跳转到非白名单页面。
 *
 * 为什么需要它：
 *   本项目的路由守卫在未登录时会把任何非白名单跳转 reLaunch 到登录页。
 *   迁移阶段还没有 tabBar，页面之间靠基座验证页的「页面导航」直达，
 *   守卫会把每一次点击都打回登录页 —— 于是表现为「点进去看不到那个页面」。
 *
 * 发布前必须改成 false（或在验收清单里逐项确认已关闭）。
 */
const MIGRATION_MODE = false

/** 已提示过迁移模式，避免每次跳转都刷日志 */
let migrationWarned = false

/**
 * 免登录白名单。
 * - 协议页：登录页的勾选行、首次引导弹框在未登录时就要能打开
 * - 启动页：冷启动首屏，此时 token 可能还没从存储里读出来，绝不能被守卫打回
 */
const WHITE_LIST = [
  SPLASH_PAGE,
  LOGIN_PAGE,
  '/pages/common/agreement/index',
  UPDATE_DIALOG_PAGE
]

function checkWhite(url) {
  const path = String(url || '').split('?')[0]
  return WHITE_LIST.indexOf(path) !== -1
}

function checkLoginPage(url) {
  return String(url || '').split('?')[0] === LOGIN_PAGE
}

/**
 * 安装路由拦截器。
 * @returns {boolean} 是否安装成功
 */
export function installPermissionGuard() {
  if (typeof uni === 'undefined' || typeof uni.addInterceptor !== 'function') {
    console.warn('[permission] 当前运行时无 uni.addInterceptor，路由守卫未安装，依赖页面级 token 校验兜底')
    return false
  }

  try {
    const methods = ['navigateTo', 'redirectTo', 'reLaunch', 'switchTab']
    methods.forEach(method => {
      uni.addInterceptor(method, {
        invoke(to) {
          if (getToken()) {
            // 已有登录态时不允许回到登录页
            if (checkLoginPage(to.url)) {
              uni.reLaunch({ url: HOME_PAGE })
              return false
            }
            return true
          }
          if (checkWhite(to.url)) return true

          // 迁移期：允许未登录直达页面（否则没有 tabBar 时任何页面都进不去）
          if (MIGRATION_MODE) {
            if (!migrationWarned) {
              migrationWarned = true
              console.warn('[permission] 迁移模式：未登录放行跳转。发布前必须把 MIGRATION_MODE 改为 false')
            }
            return true
          }

          reLaunchToLogin()
          return false
        },
        fail() {}
      })
    })
    return true
  } catch (e) {
    console.warn('[permission] 路由守卫安装失败：' + ((e && e.message) || '未知原因'))
    return false
  }
}
