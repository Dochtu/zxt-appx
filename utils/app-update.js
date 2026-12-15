/**
 * App 自动检查更新与安装管理（uni-app x 版）
 *
 * 职责：
 * - 读取本机安装包版本并判定当前原生运行时（Android / iOS）
 * - 统一管理检查请求去重、会话内「暂不更新」记录与强制更新约束
 * - 唤起/关闭全屏 dialogPage（不支持时降级为 uni.showModal）
 * - Android：优先通过系统 DownloadManager 后台下载（通知栏实时进度 + 切后台/锁屏不断线），
 *   旧基座无原生插件时自动降级为 uni.downloadFile，均支持 App 内后台下载并保留安装包路径
 * - iOS：通过原生 UTS 插件跳转内部分发页 / itms-services:// OTA，支持后台继续与回前台同步
 */

import { reactive } from 'vue'
import config from '@/config'
import { fetchLatestAppVersion } from '@/api/appUpdate'
import { UPDATE_DIALOG_PAGE } from '@/utils/routes'
import { splashSession, whenAppReady } from '@/utils/splash-session'
import { isDialogVisible } from '@/utils/app-dialog'
import {
  normalizeVersionName,
  normalizeVersionCode,
  isValidDownloadUrl,
  normalizeUpdatePayload,
  evaluateUpdateDecision
} from '@/utils/app-update-core'

// #ifdef APP-IOS
import { openExternalUrl } from '@/uni_modules/zxt-external-url'
// #endif

// #ifdef APP-ANDROID
import {
  startBackgroundDownload,
  queryBackgroundDownload,
  cancelBackgroundDownload,
  getSavedBackgroundDownload,
  clearSavedBackgroundDownload
} from '@/uni_modules/zxt-app-downloader'
// #endif

const NATIVE_POLL_INTERVAL_MS = 350
const UNI_PROGRESS_THROTTLE_MS = 200

export const updateState = reactive({
  visible: false,
  platform: 'android',
  status: 'idle', // 'idle' | 'prompt' | 'downloading' | 'installing' | 'ready' | 'failed'
  checking: false,
  backgrounded: false,
  downloadMode: 'none', // 'none' | 'native' | 'uni' | 'ios-link'
  backgroundTaskId: '',
  localVersionName: '',
  localVersionCode: '',
  remoteVersionName: '',
  remoteVersionCode: '',
  versionKey: '',
  title: '',
  releaseNotes: [],
  releaseNotesText: '',
  downloadUrl: '',
  forceUpdate: false,
  fileSize: '',
  publishTime: '',
  progress: 0,
  downloadedBytes: 0,
  totalBytes: 0,
  speedBytesPerSec: 0,
  downloadedFilePath: '',
  errorMessage: ''
})

let autoCheckedInSession = false
let dismissedVersionKey = ''
let inFlightCheck = null
let activeDownloadTask = null
let activeDialogPage = null
let downloadAbortedByUser = false
let nativePollTimer = null

function readAppBaseInfo() {
  try {
    if (typeof uni !== 'undefined' && typeof uni.getAppBaseInfo === 'function') {
      return uni.getAppBaseInfo() || {}
    }
  } catch (error) {
    // 忽略不支持该 API 的运行环境
  }
  return {}
}

function readDeviceInfo() {
  try {
    if (typeof uni !== 'undefined' && typeof uni.getDeviceInfo === 'function') {
      return uni.getDeviceInfo() || {}
    }
  } catch (error) {
    // 忽略不支持该 API 的运行环境
  }
  return {}
}

function parseJsonObject(raw) {
  if (raw && typeof raw === 'object') return raw
  if (typeof raw !== 'string' || !raw.trim()) return null
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch (error) {
    return null
  }
}

function hasNativeDownloader() {
  return (
    typeof startBackgroundDownload === 'function' &&
    typeof queryBackgroundDownload === 'function'
  )
}

function safeClearSavedBackgroundDownload() {
  try {
    if (typeof clearSavedBackgroundDownload === 'function') {
      clearSavedBackgroundDownload()
    }
  } catch (error) {}
}

/**
 * 停止前台轮询定时器（不取消系统的 DownloadManager 后台任务）。
 */
export function pauseUpdatePolling() {
  if (nativePollTimer) {
    clearInterval(nativePollTimer)
    nativePollTimer = null
  }
}

/**
 * 获取本地应用版本信息。
 * @returns {{versionName: string, versionCode: string}}
 */
export function getLocalAppVersion() {
  const baseInfo = readAppBaseInfo()
  const fallbackVersion = (config && config.appInfo && config.appInfo.version) || ''
  const versionName = normalizeVersionName(baseInfo.appVersion || baseInfo.appVersionName || fallbackVersion)
  const versionCode = normalizeVersionCode(baseInfo.appVersionCode)
  return { versionName, versionCode }
}

/**
 * 解析当前允许自动更新的原生平台标识：'android' | 'ios' | ''。
 * Web 预览（即使在手机浏览器打开）或其余平台统一返回空串，避免误触下载/跳链。
 * @returns {string}
 */
export function getUpdatePlatform() {
  const baseInfo = readAppBaseInfo()
  const deviceInfo = readDeviceInfo()
  const uniPlatform = String(baseInfo.uniPlatform || '').trim().toLowerCase()
  const isAppRuntime = !uniPlatform || uniPlatform === 'app' || uniPlatform.indexOf('app-') === 0
  if (!isAppRuntime) {
    return ''
  }
  const osName = String(deviceInfo.osName || deviceInfo.platform || baseInfo.osName || '').trim().toLowerCase()
  if (osName === 'android') return 'android'
  if (osName === 'ios') return 'ios'
  // #ifdef APP-ANDROID
  if (!osName) return 'android'
  // #endif
  // #ifdef APP-IOS
  if (!osName) return 'ios'
  // #endif
  return ''
}

export function isAndroidAppRuntime() {
  return getUpdatePlatform() === 'android'
}

export function isIosAppRuntime() {
  return getUpdatePlatform() === 'ios'
}

export function hasAutoCheckedUpdate() {
  return autoCheckedInSession
}

function revealDialogFromBackground() {
  const wasBackgrounded = updateState.backgrounded === true || !updateState.visible
  updateState.backgrounded = false
  if (wasBackgrounded) {
    openUpdateDialog()
  }
}

function applyNativeQueryResult(res) {
  if (!res) return false
  const status = String(res.status || '')
  const progress = Number(res.progress)
  if (Number.isFinite(progress)) {
    updateState.progress = Math.max(0, Math.min(100, Math.round(progress)))
  }
  if (Number.isFinite(Number(res.downloadedBytes))) {
    updateState.downloadedBytes = Math.max(0, Number(res.downloadedBytes))
  }
  if (Number.isFinite(Number(res.totalBytes))) {
    updateState.totalBytes = Math.max(0, Number(res.totalBytes))
  }
  if (Number.isFinite(Number(res.speedBytesPerSec))) {
    updateState.speedBytesPerSec = Math.max(0, Number(res.speedBytesPerSec))
  }

  if (status === 'completed' && res.filePath) {
    pauseUpdatePolling()
    updateState.downloadedFilePath = String(res.filePath)
    updateState.progress = 100
    updateState.speedBytesPerSec = 0
    updateState.backgroundTaskId = ''
    safeClearSavedBackgroundDownload()
    revealDialogFromBackground()
    installDownloadedApk()
    return true
  }

  if (status === 'failed' || status === 'missing') {
    pauseUpdatePolling()
    updateState.backgroundTaskId = ''
    updateState.speedBytesPerSec = 0
    safeClearSavedBackgroundDownload()
    updateState.status = 'failed'
    updateState.errorMessage = res.message || '后台下载失败，请重试或复制链接到浏览器下载'
    revealDialogFromBackground()
    return true
  }

  return false
}

function pollNativeDownloadOnce() {
  if (updateState.downloadMode !== 'native' || !updateState.backgroundTaskId) {
    pauseUpdatePolling()
    return false
  }
  if (typeof queryBackgroundDownload !== 'function') {
    pauseUpdatePolling()
    return false
  }
  try {
    const res = parseJsonObject(queryBackgroundDownload(updateState.backgroundTaskId))
    if (!res) return false
    return applyNativeQueryResult(res)
  } catch (error) {
    console.warn('[app-update] 查询后台下载状态异常:', error)
    return false
  }
}

function startNativeProgressPolling() {
  pauseUpdatePolling()
  if (updateState.downloadMode !== 'native' || !updateState.backgroundTaskId) return
  if (pollNativeDownloadOnce()) return
  nativePollTimer = setInterval(() => {
    if (updateState.status !== 'downloading' || updateState.downloadMode !== 'native') {
      pauseUpdatePolling()
      return
    }
    pollNativeDownloadOnce()
  }, NATIVE_POLL_INTERVAL_MS)
}

function tryRecoverSavedAndroidTask(payload) {
  if (typeof getSavedBackgroundDownload !== 'function' || typeof queryBackgroundDownload !== 'function') {
    return false
  }
  try {
    const saved = parseJsonObject(getSavedBackgroundDownload())
    if (!saved || !saved.taskId || saved.url !== payload.downloadUrl) {
      return false
    }
    const queryRes = parseJsonObject(queryBackgroundDownload(String(saved.taskId)))
    if (!queryRes) return false

    if (queryRes.status === 'completed' && queryRes.filePath) {
      updateState.downloadedFilePath = String(queryRes.filePath)
      updateState.progress = 100
      updateState.downloadedBytes = Number(queryRes.downloadedBytes) || 0
      updateState.totalBytes = Number(queryRes.totalBytes) || 0
      updateState.downloadMode = 'native'
      updateState.backgroundTaskId = ''
      updateState.status = 'ready'
      safeClearSavedBackgroundDownload()
      return true
    }

    if (queryRes.status === 'pending' || queryRes.status === 'running' || queryRes.status === 'paused') {
      updateState.downloadMode = 'native'
      updateState.backgroundTaskId = String(saved.taskId)
      updateState.status = 'downloading'
      updateState.progress = Math.max(0, Math.min(100, Math.round(Number(queryRes.progress) || 0)))
      updateState.downloadedBytes = Math.max(0, Number(queryRes.downloadedBytes) || 0)
      updateState.totalBytes = Math.max(0, Number(queryRes.totalBytes) || 0)
      updateState.speedBytesPerSec = Math.max(0, Number(queryRes.speedBytesPerSec) || 0)
      startNativeProgressPolling()
      return true
    }

    safeClearSavedBackgroundDownload()
  } catch (error) {
    console.warn('[app-update] 恢复后台下载状态失败:', error)
  }
  return false
}

function applyUpdatePayload(local, payload, platform) {
  const sameVersion = updateState.versionKey === payload.versionKey
  updateState.platform = platform || 'android'
  updateState.localVersionName = local.versionName
  updateState.localVersionCode = local.versionCode
  updateState.remoteVersionName = payload.versionName
  updateState.remoteVersionCode = payload.versionCode
  updateState.versionKey = payload.versionKey
  updateState.title = payload.title
  updateState.releaseNotes = payload.releaseNotes
  updateState.releaseNotesText = payload.releaseNotesText
  updateState.downloadUrl = payload.downloadUrl
  updateState.forceUpdate = payload.forceUpdate
  updateState.fileSize = payload.fileSize
  updateState.publishTime = payload.publishTime
  updateState.backgrounded = false
  updateState.progress = 0
  updateState.downloadedBytes = 0
  updateState.totalBytes = 0
  updateState.speedBytesPerSec = 0
  updateState.errorMessage = ''
  if (!sameVersion) {
    updateState.downloadedFilePath = ''
    updateState.backgroundTaskId = ''
    updateState.downloadMode = 'none'
  }
  updateState.status = 'prompt'

  if (platform === 'android' && !updateState.downloadedFilePath) {
    tryRecoverSavedAndroidTask(payload)
  }
}

function openUpdateModalFallback() {
  const localText = updateState.localVersionName ? ('v' + updateState.localVersionName) : (updateState.localVersionCode || '-')
  const remoteText = updateState.remoteVersionName ? ('v' + updateState.remoteVersionName) : (updateState.remoteVersionCode || '-')
  const content = '当前版本：' + localText + ' → 最新版本：' + remoteText + '\n\n' + updateState.releaseNotesText
  updateState.visible = false

  try {
    updateState.visible = true
    uni.showModal({
      title: updateState.title || '发现新版本',
      content,
      showCancel: !updateState.forceUpdate,
      cancelText: '暂不更新',
      confirmText: '立即更新',
      success: (res = {}) => {
        if (res.confirm === true) {
          updateState.visible = false
          startUpdateDownload()
          return
        }
        dismissUpdate()
      },
      fail: () => {
        updateState.visible = false
      }
    })
  } catch (error) {
    console.warn('[app-update] 原生更新弹窗兜底失败:', error)
    updateState.visible = false
  }
}

/**
 * 打开更新弹窗（优先使用可覆盖 tabBar 的 dialogPage）。
 */
export function openUpdateDialog() {
  updateState.visible = true
  updateState.backgrounded = false
  if (typeof uni !== 'undefined' && typeof uni.openDialogPage === 'function') {
    try {
      uni.openDialogPage({
        url: UPDATE_DIALOG_PAGE,
        success: (res) => {
          activeDialogPage = (res && res.dialogPage) || res || { route: UPDATE_DIALOG_PAGE }
          console.log('[app-update] openDialogPage success')
        },
        fail: (err) => {
          console.warn('[app-update] openDialogPage 失败，降级原生弹窗:', err)
          openUpdateModalFallback()
        }
      })
      return
    } catch (error) {
      console.warn('[app-update] openDialogPage 调用异常，降级原生弹窗:', error)
    }
  }
  openUpdateModalFallback()
}

/**
 * 关闭更新弹窗。
 */
export function closeUpdateDialog() {
  updateState.visible = false
  if (typeof uni !== 'undefined' && typeof uni.closeDialogPage === 'function') {
    try {
      uni.closeDialogPage(activeDialogPage ? { dialogPage: activeDialogPage } : {})
    } catch (error) {
      // 忽略关闭已销毁 dialogPage 时的异常
    }
  }
  activeDialogPage = null
}

/**
 * 将当前下载/更新转入后台继续执行，关闭遮罩以便用户正常操作 App 其他页面。
 * 强制更新模式下禁止转入后台。
 * @returns {boolean}
 */
export function enterBackgroundDownload() {
  if (updateState.forceUpdate) return false
  const canBackground =
    updateState.status === 'downloading' ||
    (updateState.platform === 'ios' && (updateState.status === 'ready' || updateState.status === 'installing'))
  if (!canBackground) return false

  updateState.backgrounded = true
  closeUpdateDialog()
  showSilentSafeToast(
    updateState.platform === 'ios'
      ? '已转为后台更新，可在「关于我们」再次查看'
      : '已转为后台下载，下载完成后将自动提示安装'
  )
  return true
}

/**
 * dialogPage 卸载回调：清理当前弹窗引用；后台下载任务保持继续运行。
 */
export function onUpdateDialogUnloaded() {
  activeDialogPage = null
  updateState.visible = false
  if (
    updateState.status === 'downloading' &&
    !updateState.forceUpdate &&
    !updateState.backgrounded &&
    updateState.downloadMode !== 'native'
  ) {
    cancelUpdateDownload()
  }
}

function showSilentSafeToast(title) {
  try {
    if (typeof uni !== 'undefined' && typeof uni.showToast === 'function') {
      uni.showToast({ title, icon: 'none' })
    }
  } catch (error) {}
}

/**
 * 从后台恢复到前台时同步一次更新状态：
 * - Android 原生后台下载：立即查询一次最新进度并在进行中时恢复前台轮询
 * - 强制更新：若弹窗意外关闭则重新拉起
 */
export function syncAppUpdateOnResume() {
  if (updateState.downloadMode === 'native' && updateState.backgroundTaskId && updateState.status === 'downloading') {
    const finished = pollNativeDownloadOnce()
    if (!finished && updateState.status === 'downloading') {
      startNativeProgressPolling()
    }
  }
  if (updateState.forceUpdate && updateState.versionKey && !updateState.visible && updateState.status !== 'idle') {
    openUpdateDialog()
  }
}

/**
 * 检查 App 版本更新。
 * @param {Object} [options]
 * @param {boolean} [options.manual=false] 是否为用户手动触发（关于页点击）
 * @param {boolean} [options.forceCheck=false] 是否忽略本会话自动检查去重标记
 */
export function checkAppUpdate(options = {}) {
  const manual = options.manual === true
  const forceCheck = options.forceCheck === true
  const updateCfg = (config && config.appUpdate) || {}

  if (updateCfg.enabled === false) {
    if (manual) showSilentSafeToast('当前未开启自动检查更新')
    return Promise.resolve({ checked: false, hasUpdate: false, reason: 'disabled' })
  }

  const platform = getUpdatePlatform()
  if (!platform) {
    if (manual) showSilentSafeToast('当前平台暂不支持在线检查更新')
    return Promise.resolve({ checked: false, hasUpdate: false, reason: 'unsupported-platform' })
  }

  // 手动点击「检查更新」时若已有后台进行中的下载/安装任务，直接重新打开弹窗展示实时状态
  if (
    manual &&
    updateState.backgrounded &&
    (updateState.status === 'downloading' || updateState.status === 'ready' || updateState.status === 'installing')
  ) {
    updateState.backgrounded = false
    openUpdateDialog()
    if (updateState.downloadMode === 'native' && updateState.status === 'downloading') {
      startNativeProgressPolling()
    }
    return Promise.resolve({ checked: false, hasUpdate: true, reason: 'reopened-background-update' })
  }

  if (!manual && !forceCheck && autoCheckedInSession) {
    return Promise.resolve({ checked: false, hasUpdate: false, reason: 'already-checked' })
  }

  if (updateState.visible) {
    if (manual && !activeDialogPage) {
      updateState.visible = false
    } else {
      return Promise.resolve({ checked: false, hasUpdate: true, reason: 'dialog-open' })
    }
  }

  if (inFlightCheck) {
    return inFlightCheck
  }

  const task = (async () => {
    updateState.checking = true
    try {
      const local = getLocalAppVersion()
      console.log('[app-update] check start', { manual, platform, local })
      const res = await fetchLatestAppVersion(
        {
          platform,
          versionName: local.versionName,
          versionCode: local.versionCode
        },
        { silent: true }
      )

      if (!manual) autoCheckedInSession = true

      const payload = normalizeUpdatePayload(res, { platform })
      const decision = evaluateUpdateDecision(local, payload)
      console.log('[app-update] response', {
        reason: decision.reason,
        shouldUpdate: decision.shouldUpdate,
        hasPayload: !!payload,
        rawCode: res && res.code,
        remoteVersionName: payload && payload.versionName,
        remoteVersionCode: payload && payload.versionCode
      })
      if (!decision.shouldUpdate || !payload) {
        if (manual) showSilentSafeToast('当前已是最新版本')
        return { checked: true, hasUpdate: false, reason: decision.reason }
      }

      if (!manual && !payload.forceUpdate && dismissedVersionKey === payload.versionKey) {
        return { checked: true, hasUpdate: true, reason: 'dismissed-in-session' }
      }

      if (!manual && isDialogVisible()) {
        return { checked: true, hasUpdate: true, reason: 'other-dialog-visible' }
      }

      applyUpdatePayload(local, payload, platform)

      if (!manual && !splashSession.finished) {
        whenAppReady(() => {
          if (!updateState.visible && !isDialogVisible()) {
            openUpdateDialog()
          }
        })
      } else {
        openUpdateDialog()
      }

      return { checked: true, hasUpdate: true, reason: decision.reason, remote: payload }
    } catch (error) {
      console.warn('[app-update] check failed', { manual, message: (error && error.message) || String(error) })
      if (!manual) {
        autoCheckedInSession = true
      } else {
        showSilentSafeToast('检查更新失败，请稍后重试')
      }
      return { checked: false, hasUpdate: false, reason: 'request-error', error }
    } finally {
      updateState.checking = false
      if (inFlightCheck === task) {
        inFlightCheck = null
      }
    }
  })()

  inFlightCheck = task
  return task
}

/**
 * 取消正在进行的 APK 下载（强制更新期间不可取消）。
 * @returns {boolean}
 */
export function cancelUpdateDownload() {
  if (updateState.forceUpdate) return false
  pauseUpdatePolling()
  if (updateState.downloadMode === 'native' && updateState.backgroundTaskId) {
    try {
      if (typeof cancelBackgroundDownload === 'function') {
        cancelBackgroundDownload(updateState.backgroundTaskId)
      }
    } catch (error) {}
    safeClearSavedBackgroundDownload()
    updateState.backgroundTaskId = ''
  }
  if (activeDownloadTask) {
    downloadAbortedByUser = true
    try {
      if (typeof activeDownloadTask.abort === 'function') {
        activeDownloadTask.abort()
      }
    } catch (error) {}
    activeDownloadTask = null
  }
  updateState.backgrounded = false
  updateState.downloadMode = 'none'
  updateState.status = 'prompt'
  updateState.progress = 0
  updateState.downloadedBytes = 0
  updateState.totalBytes = 0
  updateState.speedBytesPerSec = 0
  updateState.errorMessage = ''
  return true
}

/**
 * 调用系统安装器安装已下载的 APK。
 */
export function installDownloadedApk() {
  if (!updateState.downloadedFilePath) {
    startUpdateDownload()
    return
  }

  if (typeof uni === 'undefined' || typeof uni.installApk !== 'function') {
    updateState.status = 'failed'
    updateState.errorMessage = '当前运行环境不支持直接安装 APK，请复制链接到浏览器下载'
    return
  }

  updateState.status = 'installing'
  updateState.errorMessage = ''

  try {
    uni.installApk({
      filePath: updateState.downloadedFilePath,
      success: () => {
        updateState.status = 'ready'
      },
      fail: (err) => {
        console.warn('[app-update] 拉起安装失败:', err)
        updateState.status = 'failed'
        updateState.errorMessage = '拉起安装失败，请检查“允许安装未知应用”权限后重试，或复制链接到浏览器下载'
      }
    })
  } catch (error) {
    console.warn('[app-update] 调用 installApk 异常:', error)
    updateState.status = 'failed'
    updateState.errorMessage = '拉起安装失败，请检查“允许安装未知应用”权限后重试，或复制链接到浏览器下载'
  }
}

/**
 * iOS 端打开内部分发链接或 itms-services:// OTA 安装链接。
 */
export function openIosUpdateLink() {
  updateState.downloadMode = 'ios-link'
  if (!isValidDownloadUrl(updateState.downloadUrl, 'ios')) {
    updateState.status = 'failed'
    updateState.errorMessage = '更新链接无效，请联系管理员'
    return
  }

  if (typeof openExternalUrl !== 'function') {
    updateState.status = 'failed'
    updateState.errorMessage = '当前安装包暂不支持直接跳转更新链接，请点击「复制链接」后粘贴到 Safari 打开'
    return
  }

  updateState.status = 'installing'
  updateState.errorMessage = ''

  try {
    openExternalUrl(updateState.downloadUrl, (ok) => {
      if (ok === true) {
        updateState.status = 'ready'
        return
      }
      updateState.status = 'failed'
      updateState.errorMessage = '无法自动打开更新链接，请点击「复制链接」后粘贴到 Safari 浏览器打开'
    })
  } catch (error) {
    console.warn('[app-update] iOS 打开更新链接异常:', error)
    updateState.status = 'failed'
    updateState.errorMessage = '无法自动打开更新链接，请点击「复制链接」后粘贴到 Safari 浏览器打开'
  }
}

function startUniFallbackDownload() {
  updateState.downloadMode = 'uni'
  updateState.status = 'downloading'
  updateState.progress = 0
  updateState.downloadedBytes = 0
  updateState.totalBytes = 0
  updateState.speedBytesPerSec = 0
  updateState.errorMessage = ''
  downloadAbortedByUser = false
  console.log('[app-update] download started', { mode: 'uni-fallback', url: updateState.downloadUrl })

  let lastUiUpdateAt = 0
  let lastUiBytes = 0
  let lastUiProgress = -1

  try {
    const task = uni.downloadFile({
      url: updateState.downloadUrl,
      success: (res) => {
        activeDownloadTask = null
        updateState.speedBytesPerSec = 0
        if (downloadAbortedByUser) {
          downloadAbortedByUser = false
          return
        }
        if (res && res.statusCode === 200 && res.tempFilePath) {
          updateState.downloadedFilePath = res.tempFilePath
          updateState.progress = 100
          revealDialogFromBackground()
          installDownloadedApk()
          return
        }
        const statusCode = (res && res.statusCode) || '异常'
        updateState.status = 'failed'
        updateState.errorMessage = '安装包下载失败（HTTP ' + statusCode + '），请重试或复制链接到浏览器下载'
        revealDialogFromBackground()
      },
      fail: (err) => {
        activeDownloadTask = null
        updateState.speedBytesPerSec = 0
        if (downloadAbortedByUser) {
          downloadAbortedByUser = false
          return
        }
        console.warn('[app-update] APK 下载失败:', err)
        updateState.status = 'failed'
        updateState.errorMessage = '下载失败，请检查网络后重试或复制链接到浏览器下载'
        revealDialogFromBackground()
      }
    })
    activeDownloadTask = task || null
    if (task && typeof task.onProgressUpdate === 'function') {
      task.onProgressUpdate((result = {}) => {
        if (downloadAbortedByUser || updateState.status !== 'downloading') return
        const now = Date.now()
        const rawProgress = Number(result.progress)
        const nextProgress = Number.isFinite(rawProgress)
          ? Math.max(0, Math.min(100, Math.round(rawProgress)))
          : updateState.progress
        const nextBytes = Number(result.totalBytesWritten)
        const hasBytes = Number.isFinite(nextBytes) && nextBytes >= 0

        const elapsed = lastUiUpdateAt > 0 ? (now - lastUiUpdateAt) : UNI_PROGRESS_THROTTLE_MS
        const progressJump = Math.abs(nextProgress - lastUiProgress)
        if (
          lastUiUpdateAt > 0 &&
          elapsed < UNI_PROGRESS_THROTTLE_MS &&
          nextProgress < 100 &&
          progressJump < 2
        ) {
          return
        }

        if (hasBytes && lastUiUpdateAt > 0 && elapsed > 0) {
          const deltaBytes = Math.max(0, nextBytes - lastUiBytes)
          updateState.speedBytesPerSec = Math.round((deltaBytes * 1000) / elapsed)
        }
        lastUiUpdateAt = now
        if (hasBytes) {
          lastUiBytes = nextBytes
          updateState.downloadedBytes = nextBytes
        }
        lastUiProgress = nextProgress
        updateState.progress = nextProgress
        if (Number.isFinite(Number(result.totalBytesExpectedToWrite))) {
          updateState.totalBytes = Number(result.totalBytesExpectedToWrite)
        }
      })
    }
  } catch (error) {
    activeDownloadTask = null
    updateState.speedBytesPerSec = 0
    console.warn('[app-update] 发起下载异常:', error)
    updateState.status = 'failed'
    updateState.errorMessage = '下载失败，请检查网络后重试或复制链接到浏览器下载'
    revealDialogFromBackground()
  }
}

/**
 * 开始下载 APK（iOS 端走外部链接跳转；Android 端优先走原生多线程后台下载，
 * 无插件基座自动降级为 uni.downloadFile；已有缓存安装包时直接拉起安装）。
 * 注意：uni.downloadFile 返回 DownloadTask，严禁在其后链 .then()（lint E18）。
 */
export function startUpdateDownload() {
  if (updateState.platform === 'ios') {
    openIosUpdateLink()
    return
  }
  if (updateState.status === 'downloading') return
  if (updateState.downloadedFilePath) {
    installDownloadedApk()
    return
  }

  if (!isValidDownloadUrl(updateState.downloadUrl)) {
    updateState.status = 'failed'
    updateState.errorMessage = '更新包地址无效，请联系管理员'
    return
  }

  if (hasNativeDownloader()) {
    try {
      const versionTag = updateState.remoteVersionName || updateState.remoteVersionCode || 'latest'
      const fileName = 'zxt-' + versionTag + '.apk'
      const res = parseJsonObject(
        startBackgroundDownload(
          updateState.downloadUrl,
          updateState.title || '智巡通更新',
          '正在后台下载安装包...',
          fileName
        )
      )
      if (res && res.ok === true && res.taskId) {
        updateState.downloadMode = 'native'
        updateState.backgroundTaskId = String(res.taskId)
        updateState.status = 'downloading'
        updateState.progress = 0
        updateState.downloadedBytes = 0
        updateState.totalBytes = 0
        updateState.speedBytesPerSec = 0
        updateState.errorMessage = ''
        console.log('[app-update] download started', { mode: 'native-multithread', url: updateState.downloadUrl })
        startNativeProgressPolling()
        return
      }
      console.warn('[app-update] 原生多线程后台下载启动失败，降级内置下载:', res && res.message)
    } catch (error) {
      console.warn('[app-update] 调用原生后台下载异常，降级内置下载:', error)
    }
  }

  startUniFallbackDownload()
}

/**
 * 失败后重试（iOS 重新打开更新链接；Android 有缓存包优先重试安装，否则重新下载）。
 */
export function retryUpdate() {
  if (updateState.platform === 'ios') {
    openIosUpdateLink()
    return
  }
  if (updateState.downloadedFilePath) {
    installDownloadedApk()
    return
  }
  startUpdateDownload()
}

/**
 * 清除缓存包并重新下载 APK（iOS 端同样重新打开分发链接）。
 */
export function redownloadUpdate() {
  if (updateState.platform === 'ios') {
    openIosUpdateLink()
    return
  }
  updateState.downloadedFilePath = ''
  updateState.backgroundTaskId = ''
  safeClearSavedBackgroundDownload()
  startUpdateDownload()
}

/**
 * 复制下载链接到剪贴板，作为浏览器外部下载兜底。
 */
export function copyUpdateDownloadUrl() {
  if (!updateState.downloadUrl) {
    showSilentSafeToast('暂无可复制的下载链接')
    return
  }
  const okToast = updateState.platform === 'ios'
    ? '已复制更新链接，请粘贴到 Safari 浏览器打开'
    : '已复制下载链接，请粘贴到浏览器打开'
  try {
    uni.setClipboardData({
      data: updateState.downloadUrl,
      success: () => showSilentSafeToast(okToast),
      fail: () => showSilentSafeToast('复制链接失败，请稍后重试')
    })
  } catch (error) {
    showSilentSafeToast('复制链接失败，请稍后重试')
  }
}

/**
 * 点击「暂不更新」：本次会话内不再自动弹出同一版本，并关闭弹窗。
 * 强制更新模式下禁止忽略。
 * @returns {boolean}
 */
export function dismissUpdate() {
  if (updateState.forceUpdate) return false
  if (updateState.status === 'downloading') {
    cancelUpdateDownload()
  }
  updateState.backgrounded = false
  if (updateState.versionKey) {
    dismissedVersionKey = updateState.versionKey
  }
  closeUpdateDialog()
  return true
}
