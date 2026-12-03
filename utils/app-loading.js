/**
 * 智巡通 · 全局加载态（命令层）
 *
 * 【为什么不再用 uni.showLoading】
 *   1) 层级不可控：它是基座自己绘制的一层，页面内的 fixed 浮层
 *      （残留的 app-dialog z-index 9990、协议卡片 9995）在某些机型上会压住它，
 *      表现为「加载提示被 Dialog 卡片挡住」；
 *   2) 位置与样式不可控：无法保证「图标 + 文案」严格落在屏幕正中，
 *      也无法与品牌色、圆角、字重保持一致；
 *   3) 无法与启动门禁 / 弹窗状态联动，异常路径可能留下一个关不掉的转圈。
 *
 * 【现在的实现】
 *   模块级单例状态 + <app-loading/> 渲染：
 *   - 组件 fixed 全屏，z-index 99990 —— 高于 app-dialog(9990)、
 *     协议卡片(9995)、选择器(9970~9985)，低于启动页 zxt-splash(99999)；
 *   - 内容用 flex 双向居中，任何机型都落在屏幕正中；
 *   - 图标由 JS 驱动旋转（uvue 的 CSS animation 支持不完整，不能依赖 @keyframes）。
 *
 * 【语义】
 *   与 uni.showLoading 一致：show 覆盖、hide 关闭，不做引用计数，
 *   调用点可以直接一对一替换，不必重排业务逻辑。
 *   另加 30s 兜底：请求永远不 settle 或页面被意外销毁时，不会永久遮挡界面。
 */
import { reactive } from 'vue'

export const loadingState = reactive({
  /** 是否显示加载层 */
  visible: false,
  /** 主文案（为空时回落到默认文案） */
  text: '加载中...'
})

const DEFAULT_TEXT = '加载中...'

/** 兜底时长（ms）：超过即自动关闭，防止异常路径永久遮挡 */
const FALLBACK_MS = 30000

let fallbackTimer = 0

function clearFallback() {
  if (fallbackTimer) {
    clearTimeout(fallbackTimer)
    fallbackTimer = 0
  }
}

/**
 * 显示加载层。重复调用只更新文案，不叠加、不排队。
 * @param {string} [text] 文案，缺省沿用上一次 / 默认「加载中...」
 */
export function showLoading(text) {
  const value = String(text === undefined || text === null ? '' : text).trim()
  loadingState.text = value || DEFAULT_TEXT
  loadingState.visible = true

  clearFallback()
  fallbackTimer = setTimeout(() => {
    hideLoading()
  }, FALLBACK_MS)
}

/** 关闭加载层 */
export function hideLoading() {
  clearFallback()
  loadingState.visible = false
}

/**
 * 强制关闭（页面卸载 / 会话失效 / 路由跳转时用）。
 * 与 hideLoading 行为一致，单独命名是为了让调用点的语义更明确。
 */
export function hideAllLoading() {
  hideLoading()
}

export default {
  loadingState,
  showLoading,
  hideLoading,
  hideAllLoading
}
