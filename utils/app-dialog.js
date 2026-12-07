/**
 * 命令式弹窗调用层（uni-app x 版）
 *
 * 与老工程 utils/app-dialog.js 的根本差异：
 *   老版靠 `$refs.appDialog` 找宿主组件，还要轮询等挂载、找不到就降级成 uni.showModal，
 *   于是同一处交互在首屏和页面内会出现两套视觉（老代码注释记录过 2026-10-30 的事故）。
 *   新版改成「模块级响应式状态」：调用方只管调函数，弹窗组件订阅同一份状态，
 *   不存在「找不到宿主」，也就不需要降级路径与轮询等待。
 *
 * 用法：
 *   import { alertDialog, confirmDialog, promptDialog } from '@/utils/app-dialog'
 *   await alertDialog({ title: '提示', content: '请输入账号', tone: 'warning' })
 *   const ok = await confirmDialog({ title: '删除确认', content: '确定删除？' })
 *   const { confirm, content } = await promptDialog({ title: '备注', placeholder: '请输入' })
 *
 * 兼容性：仍接受老签名 alertDialog(vm, options) —— 第二个参数存在时以它为准，
 *        后续批次从老工程搬页面时，调用点可以暂时不改。
 */

import { reactive } from 'vue'
import { splashSession, whenAppReady } from '@/utils/splash-session'

/** 弹窗共享状态：由 app-dialog 组件订阅渲染 */
export const dialogState = reactive({
  visible: false,
  mode: 'alert',
  tone: 'primary',
  title: '',
  content: '',
  confirmText: '确定',
  cancelText: '取消',
  showCancel: false,
  editable: false,
  required: false,
  placeholder: '',
  maxlength: 200,
  maskClosable: false,
  inputValue: ''
})

/** 当前这次 open 的 resolve（由 open 写入、close 取走调用） */
let resolver = null
// 包含尚未挂载和原生兜底的弹窗；替换/重置后迟到回调不得再确认旧操作。
let dialogRevision = 0
let resetRevision = 0

/**
 * 已挂载的 <app-dialog/> 宿主数量 / 按页面路由计数。
 *
 * ★ 为什么需要它（2026-11-03 审计 P0-3 的根因收口）：
 *   openDialog 返回的 Promise 只有宿主组件调用 closeDialog() 才会 resolve。
 *   页面没放 <app-dialog/> 时，Promise 永久挂起 —— 调用方 await 卡死、
 *   状态锁（如 401 去重）也永不释放。
 *   现在无宿主时自动降级到 uni.showModal，保证「任何页面调用弹窗都不会挂起」。
 *
 * ★ 为什么要按路由计数：页面栈下层页面也可能挂着宿主，只看总数会把
 *   「当前页没有宿主」误判成「有」——弹窗状态设了却没人渲染，照样挂起。
 */
let dialogHostCount = 0
const hostRoutes = {}
/** 拿不到路由的宿主记在这把"未知桶"里：宁可信任它（避免误降级），也不要错判成无宿主 */
const UNKNOWN_ROUTE_KEY = '__unknown__'

/** 当前栈顶页面路由（uni-app x 的页面实例上为 route；取不到返回空串） */
function currentRoute() {
  try {
    if (typeof getCurrentPages !== 'function') return ''
    const pages = getCurrentPages()
    if (!pages || !pages.length) return ''
    const top = pages[pages.length - 1]
    return String((top && (top.route || top.__route__)) || '')
  } catch (error) {
    return ''
  }
}

/** 由 <app-dialog/> 在 setup 阶段调用（route 由组件在自身页面创建时捕获） */
export function registerDialogHost(route) {
  dialogHostCount += 1
  const key = route || currentRoute() || UNKNOWN_ROUTE_KEY
  hostRoutes[key] = (hostRoutes[key] || 0) + 1
}

/** 由 <app-dialog/> 在卸载时调用（必须传与注册相同的 route） */
export function unregisterDialogHost(route) {
  dialogHostCount = Math.max(0, dialogHostCount - 1)
  const key = route || currentRoute() || UNKNOWN_ROUTE_KEY
  if (hostRoutes[key]) hostRoutes[key] = hostRoutes[key] - 1
}

/** 当前栈顶页面是否有自绘弹窗宿主 */
function hasHostForCurrentPage() {
  const key = currentRoute()
  if (key && (hostRoutes[key] || 0) > 0) return true
  // 路由捕获失败的宿主也认（否则会在有宿主的页面上误走原生弹窗）
  if ((hostRoutes[UNKNOWN_ROUTE_KEY] || 0) > 0) return true
  if (!key) return dialogHostCount > 0
  return false
}

/** 结掉上一次未完成的 Promise，避免调用方 await 永久挂起 */
function settle(result) {
  const fn = resolver
  resolver = null
  if (typeof fn === 'function') fn(result)
}

/**
 * 打开弹窗。
 * @param {Object} a 选项；或老签名里的 vm（此时选项在 b）
 * @param {Object} [b]
 * @returns {Promise<{confirm: boolean, cancel: boolean, content: string}>}
 */
export function openDialog(a, b) {
  // ★ 启动门禁：启动页播放期间不允许弹出任何 Dialog 卡片。
  //   既不渲染自绘卡片，也不降级成原生 showModal（那同样是"盖在启动页上"）。
  //   把这次请求排队，等启动页播完、目标页的 <app-dialog/> 宿主挂上后再真正打开。
  if (!splashSession.finished) {
    const waitingRevision = resetRevision
    return new Promise((resolve, reject) => {
      whenAppReady(
        () => waitingRevision === resetRevision
          ? openDialog(a, b).then(resolve, reject)
          : resolve({ confirm: false, cancel: true, content: '' }),
        () => resolve({ confirm: false, cancel: true, content: '' })
      )
    })
  }

  const revision = ++dialogRevision
  const options = b === undefined ? (a || {}) : (b || {})

  settle({ confirm: false, cancel: true, content: '' })
  dialogState.visible = false

  const editable = options.editable === true || options.mode === 'prompt'
  let mode = options.mode
  if (!mode) {
    if (editable) mode = 'prompt'
    else if (options.showCancel === false) mode = 'alert'
    else mode = 'confirm'
  }

  dialogState.mode = mode
  dialogState.editable = editable
  dialogState.tone = options.tone || 'primary'
  dialogState.title = options.title || '提示'
  dialogState.content = options.content || ''
  dialogState.confirmText = options.confirmText || '确定'
  dialogState.cancelText = options.cancelText || '取消'
  dialogState.showCancel = options.showCancel === undefined ? mode !== 'alert' : options.showCancel !== false
  dialogState.required = options.required === true
  dialogState.placeholder = options.placeholder || ''
  dialogState.maxlength = typeof options.maxlength === 'number' && options.maxlength > 0 ? options.maxlength : 200
  dialogState.maskClosable = options.maskClosable === true
  dialogState.inputValue = typeof options.value === 'string' ? options.value : ''

  return new Promise(resolve => {
    // 必须同步登记，连续 open 或跳转 reset 才能取消尚未执行的定时器。
    resolver = resolve
    // 等一个宏任务再判定：同一帧内挂载的宿主（页面 onLoad 里调弹窗的常见时序）
    // 有机会先 registerDialogHost()，避免误降级成原生弹窗造成两套视觉。
    setTimeout(() => {
      if (revision !== dialogRevision) return
      if (hasHostForCurrentPage()) {
        dialogState.visible = true
        return
      }
      // 无宿主：降级原生 showModal，绝不让调用方永久 await
      openNativeFallback(options, editable, dialogState.showCancel).then(result => {
        if (revision === dialogRevision) closeDialog(result)
      })
    }, 0)
  })
}

/**
 * 无 <app-dialog/> 宿主时的原生弹窗兜底。
 * 返回与自绘弹窗同构的结果，调用方无感知。
 * @param {Object} options
 * @param {boolean} editable 是否输入型（原生 showModal 的 editable 能力由基座决定，不支持时退回纯确认）
 * @param {boolean} showCancel
 */
function openNativeFallback(options, editable, showCancel) {
  return new Promise(resolve => {
    const fallback = {
      title: options.title || '提示',
      content: options.content || '',
      showCancel: showCancel === true,
      confirmText: options.confirmText || '确定',
      cancelText: options.cancelText || '取消',
      success: (res = {}) => {
        resolve({
          confirm: res.confirm === true,
          cancel: res.cancel === true,
          content: typeof res.content === 'string' ? res.content : ''
        })
      },
      fail: () => resolve({ confirm: false, cancel: true, content: '' })
    }
    if (editable === true) {
      // uni-app x 的 showModal 支持 editable/placeholderText；老基座会忽略这两个字段，
      // 此时表现为「只有确认/取消、不能输入」，但至少不会挂起。
      fallback.editable = true
      if (options.placeholder) fallback.placeholderText = options.placeholder
    }
    try {
      uni.showModal(fallback)
    } catch (error) {
      console.warn('[app-dialog] 原生弹窗兜底失败:', error)
      resolve({ confirm: false, cancel: true, content: '' })
    }
  })
}

/**
 * 关闭弹窗（由组件在按钮点击/遮罩点击时调用）。
 * @param {{confirm: boolean, cancel: boolean, content: string}} result
 */
export function closeDialog(result) {
  dialogRevision += 1
  dialogState.visible = false
  settle(result || { confirm: false, cancel: true, content: '' })
}

/**
 * 强制关闭并清空弹窗状态（无过渡、不等待用户操作）。
 *
 * ★ 为什么必须有它（本次「重新登录时 Dialog 遮挡界面」的根因）：
 *   dialogState 是模块级单例，页面被 reLaunch 销毁**不会**重置它。
 *   会话失效链路是 clearLoginState() → reLaunchToLogin()：
 *   首页销毁时 visible 仍为 true，登录页的 <app-dialog/> 一挂载
 *   就把上一页的卡片原样渲染出来，盖住登录表单和「登录中」提示。
 *
 * 因此凡是「清空页面栈」的跳转（跳登录页、启动页落地）都必须先调用本函数。
 * 与 closeDialog 的差别：本函数同时清掉输入内容与绑定态，
 * 保证下一个页面不会看到上一次的标题 / 文案 / 输入框残留。
 */
export function resetDialog() {
  dialogRevision += 1
  resetRevision += 1
  dialogState.visible = false
  dialogState.editable = false
  dialogState.required = false
  dialogState.inputValue = ''
  // 结掉未完成的 Promise：否则 await 弹窗结果的调用方会永久挂起
  // （典型场景：401 打断了一个 await confirmDialog() 的业务流程）
  settle({ confirm: false, cancel: true, content: '' })
}

/** 当前是否有弹窗正在显示（供页面在关键动作前判断） */
export function isDialogVisible() {
  return dialogState.visible === true
}

/** 提示框（只有一个确定键） */
export function alertDialog(a, b) {
  const options = b === undefined ? (a || {}) : (b || {})
  return openDialog({
    ...options,
    mode: 'alert',
    showCancel: false,
    confirmText: options.confirmText || '知道了'
  })
}

/** 确认框 → 只关心「点没点确定」 */
export function confirmDialog(a, b) {
  const options = b === undefined ? (a || {}) : (b || {})
  return openDialog({
    ...options,
    mode: 'confirm',
    showCancel: true
  }).then(res => res.confirm === true)
}

/** 输入框弹窗 */
export function promptDialog(a, b) {
  const options = b === undefined ? (a || {}) : (b || {})
  return openDialog({
    ...options,
    mode: 'prompt',
    editable: true
  }).then(res => ({ confirm: res.confirm === true, content: res.content || '' }))
}

/**
 * 当前栈顶页面实例（给拿不到 vm 的工具函数用）。
 *
 * 为什么保留这个导出：老工程调用点是 `openDialog(getActivePageVm(), options)`，
 * 新版 openDialog 的签名是 (a, b) —— 当第二个参数存在时直接取它作为选项，
 * 因此第一个参数传 vm 会被安全忽略，老调用点无需修改即可工作。
 *
 * 注意：新版不再需要宿主组件定位（见文件头说明），所以没有 getDialogHost / DIALOG_REF，
 * 若后续从老工程搬页面时遇到这两个名字的引用，属于必须改写的调用点。
 */
export function getActivePageVm() {
  try {
    if (typeof getCurrentPages !== 'function') return null
    const pages = getCurrentPages()
    if (!pages || !pages.length) return null
    return pages[pages.length - 1]
  } catch (e) {
    return null
  }
}
