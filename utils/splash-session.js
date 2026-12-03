/**
 * 智巡通 · 启动门禁（唯一来源）
 *
 * 【为什么从「跨页续播」升级成「启动门禁」】
 *   旧实现把 <zxt-splash> 当页面内 fixed 浮层挂在首页/登录页：
 *   - app-agreement-guide 的 z-index 是 9995、app-dialog 是 9990，
 *     都高于浮层的 999 —— 协议卡片会直接盖在启动页上；
 *   - 更根本的问题是首页/登录页此时已经创建，业务组件已经挂载、
 *     已经触发生命周期、可能已经打接口。视觉覆盖不等于「没显示」。
 *
 *   现在启动页是 pages.json 的第一个页面（独立页面），启动期间页面栈里
 *   只有它，业务组件根本不会被创建。本模块再提供一层显式门禁做兜底：
 *   - 弹窗/协议卡片等浮层组件的 v-if 读 splashSession.finished
 *   - 命令式弹窗（openDialog）排队到落地页 onReady，此时自绘弹窗宿主已挂载
 *
 * 【默认值为什么是 true】
 *   finished = true 表示「没有启动门禁」。只有启动页在 setup 里调用
 *   beginSplash() 才会把它置为 false。这样从推送 / scheme 深链冷启动
 *   直接落到业务页（没经过启动页）时不会被永久挡在空白页上。
 *
 * 【uvue 兼容】
 *   用 vue 的 reactive：utils/app-dialog.js 已验证同款写法可用。
 *   模板中直接读 splashSession.finished 即可响应。
 */
import { reactive } from 'vue'

export const splashSession = reactive({
  /** 本次启动页开始播放的时刻（0 = 尚未开始） */
  startedAt: 0,
  /** 启动页是否正在播放（门禁生效中） */
  running: false,
  /** 是否允许挂载 / 显示业务组件（true = 门禁已开） */
  finished: true
})

/** 门禁打开后才执行的回调队列（启动期间的命令式弹窗挂在这里） */
const readyWaiters = []

/**
 * 启动页挂载时调用：立刻关闭门禁。
 * 必须在 setup 阶段同步执行，早于任何子组件的渲染判断。
 */
export function beginSplash() {
  splashSession.startedAt = Date.now()
  splashSession.running = true
  splashSession.finished = false
}

function openGate() {
  splashSession.finished = true
  splashSession.running = false
}

/** 落地页 onReady 时打开门禁。返回是否完成了一次 Splash。 */
export function finishSplash() {
  if (splashSession.finished) return false
  openGate()
  flushWaiters(readyWaiters.splice(0, readyWaiters.length))
  return true
}

async function flushWaiters(waiters) {
  // 自绘弹窗共用一个宿主和一份状态，等待上一条结束再显示下一条。
  for (const { run } of waiters) {
    try {
      await run()
    } catch (error) {
      console.warn('[splash] 启动后回调执行失败:', error)
    }
  }
}

/** 异常离开启动页时打开门禁，并结束排队的弹窗请求。 */
export function cancelSplash() {
  if (splashSession.finished) return
  openGate()
  readyWaiters.splice(0, readyWaiters.length).forEach(({ cancel }) => cancel())
}

/**
 * 等启动门禁打开后再执行。门禁已开时同步执行。
 * @param {Function} run
 * @param {Function} cancel
 */
export function whenAppReady(run, cancel) {
  if (splashSession.finished) {
    run()
    return
  }
  readyWaiters.push({ run, cancel })
}

let launchAt = 0
const milestones = new Set()

export function startLaunchTiming() {
  launchAt = Date.now()
  milestones.clear()
}

export function markLaunchTiming(name) {
  if (!launchAt || milestones.has(name)) return
  milestones.add(name)
  console.log('[startup] ' + name + ' ' + (Date.now() - launchAt) + 'ms')
}
