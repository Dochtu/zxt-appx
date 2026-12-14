/**
 * 应用前后台状态与表单草稿冲刷事件协调。
 *
 * 用于替代各常驻页面/组件的轮询或无条件后台定时器：
 * - 前后台切换通过事件通知各常驻组件暂停/恢复工作；
 * - 退后台时通知带防抖草稿的表单立即落盘，避免系统杀进程丢内容。
 */

export const APP_VISIBILITY_EVENT = 'app:visibility-changed'
export const SAFETY_DRAFT_FLUSH_EVENT = 'safety-form:flush-draft'

let appActive = true

export function isAppActive() {
  return appActive
}

export function setAppActive(next) {
  const normalized = next === true
  if (appActive === normalized) return
  appActive = normalized
  try {
    if (typeof uni !== 'undefined' && typeof uni.$emit === 'function') {
      uni.$emit(APP_VISIBILITY_EVENT, appActive)
    }
  } catch (e) {
    // 广播失败不影响前后台生命周期主流程
  }
}

export function flushPendingFormDrafts() {
  try {
    if (typeof uni !== 'undefined' && typeof uni.$emit === 'function') {
      uni.$emit(SAFETY_DRAFT_FLUSH_EVENT)
    }
  } catch (e) {
    // 广播失败不影响退后台收尾
  }
}
