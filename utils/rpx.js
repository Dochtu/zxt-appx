/**
 * rpx → px 换算（跨端兼容封装）
 *
 * 为什么需要这层：uni-app x 的 API 是 `uni.rpx2px()`，
 * 而老工程（uni-app Vue2/3 时代）用的是 `uni.upx2px()`。
 * 直接写 `uni.upx2px()` 在 uni-app x 运行时会抛
 *   TypeError: uni.upx2px is not a function
 * 且它在页面 setup 阶段就会被调用，表现为「一进页面就报错」。
 *
 * 三级降级顺序：
 *   1. uni.rpx2px（uni-app x 正确 API）
 *   2. uni.upx2px（其它平台/版本兜底）
 *   3. 按屏宽自行换算（rpx 基准 750），最后一道保险，绝不抛错
 */

let cachedScreenWidth = 0

function screenWidth() {
  if (cachedScreenWidth > 0) return cachedScreenWidth
  try {
    const info = uni.getWindowInfo()
    cachedScreenWidth = (info && info.screenWidth) || 375
  } catch (e) {
    cachedScreenWidth = 375
  }
  return cachedScreenWidth
}

/**
 * 把 rpx 数值换算成 px。
 * @param {number} value rpx 数值
 * @returns {number} px 数值（四舍五入到整数，避免亚像素误差累积）
 */
export function rpx2px(value) {
  const rpx = Number(value) || 0
  if (rpx === 0) return 0

  try {
    if (typeof uni !== 'undefined') {
      if (typeof uni.rpx2px === 'function') {
        return Math.round(uni.rpx2px(rpx))
      }
      if (typeof uni.upx2px === 'function') {
        return Math.round(uni.upx2px(rpx))
      }
    }
  } catch (e) {
    // 落到下面的自算分支
  }

  return Math.round((rpx * screenWidth()) / 750)
}
