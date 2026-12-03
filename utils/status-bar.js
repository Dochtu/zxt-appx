/**
 * 状态栏高度（px）—— 自定义导航栏页面必须自己把这一块让出来
 *
 * 为什么必须有这个文件：
 * pages.json 里首页、安全管理、我的、pages/index、dailyReview 都设了
 * `navigationStyle: "custom"`，页面从屏幕最顶端 y=0 开始绘制，原生不会再帮你让开状态栏。
 * 头部若只写固定的 padding-top，就会在不同机型上表现不一：
 * 刘海屏/灵动岛/挖孔屏的状态栏高度从 20px 到 59px 不等，
 * 写死小了不起作用（头像、姓名被系统时间与电量压住），写死大了又会在无状态栏的设备上多出一截空白。
 * 唯一可靠的做法是运行时读真实高度。
 *
 * 取值优先级：
 *   1. uni.getWindowInfo()（uni-app x 的正确 API）
 *   2. uni.getSystemInfoSync()（旧版/其它端兜底）
 *   3. 都拿不到 → 20px（宁可少让几像素，也不能 throw 把整页打崩）
 *
 * 结果做模块级缓存：同一进程内状态栏高度不会变，页面反复 onShow 时不必重复取值。
 */
import { rpx2px } from './rpx'

/** -1 = 还没取过；>=0 = 已缓存 */
let cachedHeight = -1

/**
 * 状态栏高度（px）。
 * @returns {number} 整数 px
 */
export function getStatusBarHeight() {
  if (cachedHeight >= 0) return cachedHeight

  let height = 0
  try {
    if (typeof uni !== 'undefined') {
      if (typeof uni.getWindowInfo === 'function') {
        const info = uni.getWindowInfo()
        height = Number(info && info.statusBarHeight) || 0
      }
      if (height <= 0 && typeof uni.getSystemInfoSync === 'function') {
        const info = uni.getSystemInfoSync()
        height = Number(info && info.statusBarHeight) || 0
      }
    }
  } catch (e) {
    // 取不到就走下面的兜底值，不向上抛
    height = 0
  }

  cachedHeight = height > 0 ? Math.round(height) : 20
  return cachedHeight
}

/**
 * 自定义导航栏顶部需要的内联样式：状态栏高度 + 一档设计留白。
 *
 * 为什么返回字符串而不是数值：uvue 里对象式 style 绑定支持不稳，
 * 本工程既有代码统一用字符串拼接（见 pages/work/index.uvue 的 role.color 用法）。
 *
 * @param {number} gapRpx 状态栏之下的设计留白（rpx），传 0 表示紧贴状态栏
 * @returns {string} 形如 "padding-top:64px"
 */
export function buildStatusBarPaddingTop(gapRpx) {
  const gap = rpx2px(gapRpx) || 0
  return 'padding-top:' + (getStatusBarHeight() + gap) + 'px'
}
