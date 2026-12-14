/**
 * 路由常量（唯一来源）
 *
 * 为什么要有这个文件：
 *   迁移把登录页从 `pages/login` 改成了目录式 `pages/login/index`，
 *   但 `utils/session.js`、`utils/push.js`、`permission.js` 里还留着旧字面量，
 *   静态闸门 check-routes.py 对 `a/b` 与 `a/b/index` 是宽容匹配（能命中文件），
 *   于是全绿通过，真机上 reLaunch 却必然失败（运行时严格按注册路径匹配）。
 *
 * 约定：
 *   - 任何跳登录页/首页的代码都必须 import 这里的常量，禁止再写字面量。
 *   - 新增常量时同步 `scripts/check-routes.py` 的严格校验思路（见 tmp/strict_routes.py）。
 */

import { resetDialog } from '@/utils/app-dialog'

/** 登录页（pages.json 注册的是目录形态，必须带 /index） */
export const LOGIN_PAGE = '/pages/login/index'

/** 首页（tabBar 第一项） */
export const HOME_PAGE = '/pages/home/index'

/**
 * 启动页（pages.json 的第一个页面，冷启动唯一首屏）。
 * 不是 tabBar 页，只能用 reLaunch 离开；播放完毕后由本页自己决定落地页。
 */
export const SPLASH_PAGE = '/pages/splash/index'

/** App 版本更新弹窗页（uni-app x dialogPage） */
export const UPDATE_DIALOG_PAGE = '/pages/common/update-dialog/index'

/**
 * 跳登录页：reLaunch 失败时退化为 redirectTo，并打日志。
 * 不吞错误 —— 登录页打不开等于用户无路可走，必须能在 logcat 里看到。
 * @param {Object} [extra] 透传给 uni.reLaunch 的额外字段
 */
export function reLaunchToLogin(extra = {}) {
  // ★ 先关掉当前页可能开着的弹窗再跳。
  //   dialogState 是模块级单例，reLaunch 销毁页面不会重置它；
  //   残留的 visible=true 会让登录页的 <app-dialog/> 一挂载就渲染
  //   上一页的卡片，表现为「重新登录时 Dialog 盖在登录页上」。
  resetDialog()

  // 原生 loading 也要关：reLaunch 不会自动 hide 它，
  // 上一个页面（如提交中的表单）留下的转圈会一直转在登录页上。
  try {
    uni.hideLoading()
  } catch (error) {
    // 没有正在显示的 loading 时部分基座会抛错，忽略
  }

  uni.reLaunch({
    ...extra,
    url: LOGIN_PAGE,
    fail: (error) => {
      console.error('[routes] reLaunch 登录页失败，尝试 redirectTo:', error)
      uni.redirectTo({
        url: LOGIN_PAGE,
        fail: (err2) => {
          console.error('[routes] redirectTo 登录页也失败:', err2)
        }
      })
    }
  })
}
