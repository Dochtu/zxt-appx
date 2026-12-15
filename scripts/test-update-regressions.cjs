// Run with node --experimental-vm-modules --no-warnings --test scripts/test-update-regressions.cjs
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { test } = require('node:test')

const root = path.resolve(__dirname, '..')

function createUpdateRuntime(options = {}) {
  const requests = []
  const downloads = []
  const installs = []
  const modals = []
  const toasts = []
  const clipboard = []
  const openedDialogs = []
  const closedDialogs = []
  const externalUrls = []
  const modules = new Map()

  const baseInfo = {
    uniPlatform: 'app',
    appVersion: '2.0.2',
    appVersionCode: '211',
    ...(options.baseInfo || {})
  }
  const deviceInfo = {
    osName: 'android',
    platform: 'android',
    ...(options.deviceInfo || {})
  }
  const splashSession = {
    finished: options.splashFinished !== undefined ? options.splashFinished : true
  }
  const readyWaiters = []
  let otherDialogVisible = options.otherDialogVisible === true

  const uni = {
    getAppBaseInfo: () => baseInfo,
    getDeviceInfo: () => deviceInfo,
    getStorageSync: () => '',
    setStorageSync() {},
    removeStorageSync() {},
    request(reqOptions) {
      requests.push(reqOptions)
      if (typeof options.onRequest === 'function') {
        options.onRequest(reqOptions)
      }
      return {}
    },
    downloadFile(dlOptions) {
      let progressHandler = null
      let aborted = false
      const task = {
        options: dlOptions,
        abort() { aborted = true },
        onProgressUpdate(cb) { progressHandler = cb },
        emitProgress(data) { if (progressHandler) progressHandler(data) },
        isAborted() { return aborted }
      }
      downloads.push(task)
      return task
    },
    installApk(installOptions) {
      installs.push(installOptions)
    },
    showModal(modalOptions) {
      modals.push(modalOptions)
    },
    showToast(toastOptions) {
      toasts.push(toastOptions)
    },
    setClipboardData(clipOptions) {
      clipboard.push(clipOptions)
      if (typeof clipOptions.success === 'function') clipOptions.success()
    }
  }

  if (options.supportDialogPage !== false) {
    uni.openDialogPage = (dialogOptions) => {
      openedDialogs.push(dialogOptions)
      if (options.failOpenDialogPage) {
        if (typeof dialogOptions.fail === 'function') {
          dialogOptions.fail({ errMsg: 'openDialogPage:fail' })
        }
        return
      }
      const instance = { id: 'dialog-' + openedDialogs.length }
      if (typeof dialogOptions.success === 'function') {
        dialogOptions.success({ dialogPage: instance })
      }
    }
    uni.closeDialogPage = (closeOptions) => {
      closedDialogs.push(closeOptions)
    }
  }

  const intervals = new Map()
  let nextIntervalId = 0
  let now = 1_000_000

  const context = vm.createContext({
    console: { log() {}, warn() {}, error() {} },
    Date: { now: () => now },
    setTimeout: (fn) => { fn(); return 1 },
    clearTimeout() {},
    setInterval: (fn) => {
      const id = ++nextIntervalId
      intervals.set(id, fn)
      return id
    },
    clearInterval: (id) => {
      intervals.delete(id)
    },
    uni
  })

  function mockModule(spec, values) {
    modules.set(spec, new vm.SyntheticModule(Object.keys(values), function () {
      for (const [key, value] of Object.entries(values)) this.setExport(key, value)
    }, { context }))
  }

  mockModule('vue', {
    reactive: value => value,
    computed: getter => ({ get value() { return getter() } })
  })
  mockModule('@/utils/auth', {
    getToken: () => '',
    getSessionVersion: () => 1,
    createSessionChangedError: () => new Error('session changed')
  })
  mockModule('@/utils/token-refresh', {
    refreshAccessToken: () => Promise.reject(new Error('unused')),
    shouldRefreshOnAuthFail: () => false
  })
  mockModule('@/utils/session', {
    AUTH_FAIL_MESSAGE: {},
    AUTH_FAIL: { EXPIRED: 'EXPIRED' },
    handleAuthFailure() {},
    isAuthFailCode: () => false,
    resolveAuthFailReason: () => 'EXPIRED'
  })
  mockModule('@/utils/splash-session', {
    splashSession,
    whenAppReady(onReady) {
      if (splashSession.finished) {
        onReady()
      } else {
        readyWaiters.push(onReady)
      }
    }
  })
  mockModule('@/utils/app-dialog', {
    isDialogVisible: () => otherDialogVisible,
    resetDialog() {}
  })
  mockModule('@/uni_modules/zxt-external-url', {
    openExternalUrl: options.hasExternalUrlPlugin === false
      ? undefined
      : (url, callback) => {
          externalUrls.push({ url, callback })
          if (typeof options.onOpenExternalUrl === 'function') {
            options.onOpenExternalUrl(url, callback)
          }
        }
  })

  const nativeDownloader = options.downloaderState || {
    started: [],
    cancelled: [],
    cleared: 0,
    saved: { taskId: '', url: '', filePath: '' },
    tasks: new Map()
  }

  mockModule('@/uni_modules/zxt-app-downloader', options.hasDownloaderPlugin === true
    ? {
        startBackgroundDownload: (url, title, description, fileName) => {
          const taskId = String(nativeDownloader.started.length + 100)
          const filePath = '/storage/downloads/' + fileName
          nativeDownloader.started.push({ taskId, url, title, description, fileName, filePath })
          nativeDownloader.saved = { taskId, url, filePath }
          nativeDownloader.tasks.set(taskId, {
            ok: true,
            taskId,
            status: 'running',
            progress: 0,
            downloadedBytes: 0,
            totalBytes: 10000,
            speedBytesPerSec: 0,
            filePath,
            message: ''
          })
          return JSON.stringify({ ok: true, taskId, filePath, message: '' })
        },
        queryBackgroundDownload: (taskId) => {
          const task = nativeDownloader.tasks.get(String(taskId))
          if (!task) {
            return JSON.stringify({
              ok: false,
              taskId: String(taskId),
              status: 'missing',
              progress: 0,
              downloadedBytes: 0,
              totalBytes: 0,
              filePath: '',
              message: '下载任务不存在'
            })
          }
          return JSON.stringify(task)
        },
        cancelBackgroundDownload: (taskId) => {
          nativeDownloader.cancelled.push(String(taskId))
          nativeDownloader.tasks.delete(String(taskId))
          nativeDownloader.saved = { taskId: '', url: '', filePath: '' }
          return true
        },
        getSavedBackgroundDownload: () => JSON.stringify(nativeDownloader.saved),
        clearSavedBackgroundDownload: () => {
          nativeDownloader.cleared += 1
          nativeDownloader.saved = { taskId: '', url: '', filePath: '' }
          return true
        }
      }
    : {
        startBackgroundDownload: undefined,
        queryBackgroundDownload: undefined,
        cancelBackgroundDownload: undefined,
        getSavedBackgroundDownload: undefined,
        clearSavedBackgroundDownload: undefined
      })

  function load(spec, from = path.join(root, 'entry.js')) {
    if (modules.has(spec)) return modules.get(spec)
    let file = spec.startsWith('@/')
      ? path.join(root, spec.slice(2))
      : path.resolve(path.dirname(from), spec)
    if (!path.extname(file)) file += '.js'
    if (!modules.has(file)) {
      modules.set(file, new vm.SourceTextModule(fs.readFileSync(file, 'utf8'), {
        context, identifier: file
      }))
    }
    return modules.get(file)
  }

  async function moduleOf(spec) {
    const mod = load(spec)
    if (mod.status === 'unlinked') {
      await mod.link((child, parent) => load(child, parent.identifier))
    }
    if (mod.status === 'linked') await mod.evaluate()
    return mod.namespace
  }

  return {
    requests,
    downloads,
    installs,
    modals,
    toasts,
    clipboard,
    openedDialogs,
    closedDialogs,
    externalUrls,
    nativeDownloader,
    intervals,
    tickIntervals() {
      for (const fn of [...intervals.values()]) fn()
    },
    advanceTime(ms) {
      now += ms
    },
    splashSession,
    flushReadyWaiters() {
      splashSession.finished = true
      while (readyWaiters.length) {
        readyWaiters.shift()()
      }
    },
    setOtherDialogVisible(val) { otherDialogVisible = val },
    moduleOf
  }
}

test('app-update-core normalizes versions, evaluates strict inequality and parses release notes', async () => {
  const runtime = createUpdateRuntime()
  const core = await runtime.moduleOf('@/utils/app-update-core')

  assert.equal(core.normalizeVersionName(' v2.1.0 '), '2.1.0')
  assert.equal(core.normalizeVersionName('V2.0.2'), '2.0.2')
  assert.equal(core.normalizeVersionName(null), '')

  assert.equal(core.parseForceUpdate(true), true)
  assert.equal(core.parseForceUpdate(1), true)
  assert.equal(core.parseForceUpdate('1'), true)
  assert.equal(core.parseForceUpdate('true'), true)
  assert.equal(core.parseForceUpdate(false), false)
  assert.equal(core.parseForceUpdate(0), false)

  assert.deepEqual(Array.from(core.parseReleaseNotes('1. 修复闪烁\n\n2. 优化速度')), ['1. 修复闪烁', '2. 优化速度'])
  assert.deepEqual(Array.from(core.parseReleaseNotes([' 第一条 ', '第二条\n第三条'])), ['第一条', '第二条', '第三条'])
  assert.deepEqual(Array.from(core.parseReleaseNotes('')), ['优化应用体验并修复已知问题'])

  assert.equal(core.formatBytes(0), '')
  assert.equal(core.formatBytes(512), '512 B')
  assert.equal(core.formatBytes(2048), '2.0 KB')
  assert.equal(core.formatBytes(5 * 1024 * 1024), '5.0 MB')

  // Higher version triggers update
  const higher = core.normalizeUpdatePayload({
    data: {
      versionName: 'v2.1.0',
      versionCode: 212,
      releaseNotes: '新增自动更新\n修复已知问题',
      downloadUrl: 'https://app.zxtong.site/app-2.1.0.apk',
      forceUpdate: false
    }
  })
  assert.ok(higher)
  assert.equal(higher.title, '发现新版本 v2.1.0')
  assert.equal(core.evaluateUpdateDecision({ versionName: '2.0.2', versionCode: '211' }, higher).shouldUpdate, true)

  // Lower/rollback version also triggers update under strict inequality
  const rollback = core.normalizeUpdatePayload({
    data: {
      versionName: '2.0.1',
      downloadUrl: 'https://app.zxtong.site/app-2.0.1.apk'
    }
  })
  assert.equal(core.evaluateUpdateDecision({ versionName: '2.0.2', versionCode: '211' }, rollback).shouldUpdate, true)

  // Equal versionName does not trigger update
  const same = core.normalizeUpdatePayload({
    data: {
      versionName: 'V2.0.2',
      downloadUrl: 'https://app.zxtong.site/app-2.0.2.apk'
    }
  })
  assert.equal(core.evaluateUpdateDecision({ versionName: '2.0.2', versionCode: '211' }, same).shouldUpdate, false)

  // versionCode fallback when versionName omitted
  const codeOnly = core.normalizeUpdatePayload({
    data: {
      versionCode: 215,
      downloadUrl: 'https://app.zxtong.site/app-215.apk'
    }
  })
  assert.equal(core.evaluateUpdateDecision({ versionName: '2.0.2', versionCode: '211' }, codeOnly).shouldUpdate, true)
  assert.equal(core.evaluateUpdateDecision({ versionName: '2.0.2', versionCode: '215' }, codeOnly).shouldUpdate, false)

  // Invalid / missing downloadUrl or null data returns null
  assert.equal(core.normalizeUpdatePayload({ data: null }), null)
  assert.equal(core.normalizeUpdatePayload({ data: { versionName: '2.1.0', downloadUrl: 'ftp://invalid' } }), null)
  assert.equal(core.normalizeUpdatePayload({ data: { versionName: '2.1.0', downloadUrl: '' } }), null)

  // iOS accepts itms-services:// and itms-apps:// whereas Android rejects them
  const otaUrl = 'itms-services://?action=download-manifest&url=https://app.zxtong.site/ios/manifest.plist'
  assert.equal(core.isValidDownloadUrl(otaUrl, 'android'), false)
  assert.equal(core.isValidDownloadUrl(otaUrl, 'ios'), true)
  assert.equal(core.isValidDownloadUrl('itms-apps://itunes.apple.com/app/id123', 'ios'), true)
  const iosPayload = core.normalizeUpdatePayload({
    data: {
      versionName: '2.1.0',
      downloadUrl: otaUrl,
      releaseNotes: '1. 支持 iOS OTA 内部分发'
    }
  }, { platform: 'ios' })
  assert.ok(iosPayload)
  assert.equal(iosPayload.downloadUrl, otaUrl)
})

test('Web preview and unsupported platforms skip auto-check and toast on manual check', async () => {
  for (const overrides of [
    { baseInfo: { uniPlatform: 'web' }, deviceInfo: { osName: 'android' } },
    { baseInfo: { uniPlatform: 'web' }, deviceInfo: { osName: 'ios', platform: 'ios' } },
    { baseInfo: { uniPlatform: 'app' }, deviceInfo: { osName: 'harmonyos', platform: 'harmony' } }
  ]) {
    const runtime = createUpdateRuntime(overrides)
    const mod = await runtime.moduleOf('@/utils/app-update')

    const autoRes = await mod.checkAppUpdate({ manual: false })
    assert.equal(autoRes.reason, 'unsupported-platform')
    assert.equal(runtime.requests.length, 0)
    assert.equal(runtime.toasts.length, 0)

    const manualRes = await mod.checkAppUpdate({ manual: true })
    assert.equal(manualRes.reason, 'unsupported-platform')
    assert.equal(runtime.requests.length, 0)
    assert.equal(runtime.toasts.length, 1)
  }
})

test('auto-check deduplicates concurrent requests, opens dialogPage after splash, and respects session dismissal vs forceUpdate', async () => {
  const runtime = createUpdateRuntime({
    splashFinished: false,
    onRequest(req) {
      req.success({
        statusCode: 200,
        data: {
          code: 200,
          data: {
            versionName: '2.1.0',
            versionCode: 212,
            releaseNotes: '1. 支持自动更新\n2. 界面优化',
            downloadUrl: 'https://app.zxtong.site/zxt-2.1.0.apk',
            forceUpdate: false
          }
        }
      })
    }
  })
  const mod = await runtime.moduleOf('@/utils/app-update')

  // Concurrent calls share the same request
  const [r1, r2] = await Promise.all([
    mod.checkAppUpdate({ manual: false }),
    mod.checkAppUpdate({ manual: false })
  ])
  assert.equal(runtime.requests.length, 1)
  assert.equal(runtime.requests[0].header.clientid, '428a8310cd442757ae699df5d894f051')
  assert.equal(runtime.requests[0].header.Authorization, undefined)
  assert.equal(r1.hasUpdate, true)
  assert.equal(r2.hasUpdate, true)

  // Not opened while splash is still running
  assert.equal(runtime.openedDialogs.length, 0)
  runtime.flushReadyWaiters()
  assert.equal(runtime.openedDialogs.length, 1)
  assert.equal(mod.updateState.visible, true)
  assert.equal(mod.updateState.status, 'prompt')
  assert.deepEqual(Array.from(mod.updateState.releaseNotes), ['1. 支持自动更新', '2. 界面优化'])

  // Dismiss in current session suppresses repeat auto-check for same version, but manual check still opens
  assert.equal(mod.dismissUpdate(), true)
  assert.equal(mod.updateState.visible, false)
  assert.equal(runtime.closedDialogs.length, 1)

  const repeatAuto = await mod.checkAppUpdate({ manual: false, forceCheck: true })
  assert.equal(repeatAuto.reason, 'dismissed-in-session')
  assert.equal(runtime.openedDialogs.length, 1)

  const manualReopen = await mod.checkAppUpdate({ manual: true })
  assert.equal(manualReopen.hasUpdate, true)
  assert.equal(runtime.openedDialogs.length, 2)
})

test('auto-check remains silent on request failure while manual check shows toast', async () => {
  const runtime = createUpdateRuntime({
    onRequest(req) {
      req.fail({ errMsg: 'request:fail timeout' })
    }
  })
  const mod = await runtime.moduleOf('@/utils/app-update')

  const autoRes = await mod.checkAppUpdate({ manual: false })
  assert.equal(autoRes.checked, false)
  assert.equal(autoRes.reason, 'request-error')
  assert.equal(runtime.toasts.length, 0)

  const manualRes = await mod.checkAppUpdate({ manual: true })
  assert.equal(manualRes.checked, false)
  assert.equal(runtime.toasts.length, 1)
})

test('download, progress, installApk caching, cancel, error recovery and forceUpdate guard work end-to-end', async () => {
  let forceFlag = false
  const runtime = createUpdateRuntime({
    onRequest(req) {
      req.success({
        statusCode: 200,
        data: {
          code: 200,
          data: {
            versionName: '2.2.0',
            downloadUrl: 'https://app.zxtong.site/zxt-2.2.0.apk',
            releaseNotes: '修复关键缺陷',
            forceUpdate: forceFlag
          }
        }
      })
    }
  })
  const mod = await runtime.moduleOf('@/utils/app-update')

  await mod.checkAppUpdate({ manual: true })
  assert.equal(mod.updateState.status, 'prompt')

  // Start and cancel download when non-force
  mod.startUpdateDownload()
  assert.equal(mod.updateState.status, 'downloading')
  assert.equal(runtime.downloads.length, 1)
  runtime.downloads[0].emitProgress({ progress: 42, totalBytesWritten: 4200, totalBytesExpectedToWrite: 10000 })
  assert.equal(mod.updateState.progress, 42)
  assert.equal(mod.cancelUpdateDownload(), true)
  assert.equal(runtime.downloads[0].isAborted(), true)
  assert.equal(mod.updateState.status, 'prompt')

  // Start download again and complete -> triggers installApk
  mod.startUpdateDownload()
  assert.equal(runtime.downloads.length, 2)
  runtime.downloads[1].options.success({ statusCode: 200, tempFilePath: '/cache/zxt-2.2.0.apk' })
  assert.equal(mod.updateState.downloadedFilePath, '/cache/zxt-2.2.0.apk')
  assert.equal(runtime.installs.length, 1)
  assert.equal(runtime.installs[0].filePath, '/cache/zxt-2.2.0.apk')
  assert.equal(mod.updateState.status, 'installing')

  // Simulate install failure (e.g. missing unknown-sources permission) -> retry reuses cached APK
  runtime.installs[0].fail({ errMsg: 'installApk:fail permission' })
  assert.equal(mod.updateState.status, 'failed')
  mod.copyUpdateDownloadUrl()
  assert.equal(runtime.clipboard[0].data, 'https://app.zxtong.site/zxt-2.2.0.apk')

  mod.retryUpdate()
  assert.equal(runtime.downloads.length, 2, 'retry should reuse downloadedFilePath instead of re-downloading')
  assert.equal(runtime.installs.length, 2)
  runtime.installs[1].success()
  assert.equal(mod.updateState.status, 'ready')

  // Force update mode blocks dismiss and cancel
  mod.closeUpdateDialog()
  forceFlag = true
  await mod.checkAppUpdate({ manual: true })
  assert.equal(mod.updateState.forceUpdate, true)
  assert.equal(mod.dismissUpdate(), false)
  assert.equal(mod.updateState.visible, true)
  mod.redownloadUpdate()
  assert.equal(mod.updateState.status, 'downloading')
  assert.equal(mod.cancelUpdateDownload(), false)
  assert.equal(mod.updateState.status, 'downloading')
})

test('falls back to uni.showModal when uni.openDialogPage is unavailable', async () => {
  const runtime = createUpdateRuntime({
    supportDialogPage: false,
    onRequest(req) {
      req.success({
        statusCode: 200,
        data: {
          code: 200,
          data: {
            versionName: '2.3.0',
            downloadUrl: 'https://app.zxtong.site/zxt-2.3.0.apk',
            releaseNotes: '支持原生兜底弹窗'
          }
        }
      })
    }
  })
  const mod = await runtime.moduleOf('@/utils/app-update')

  await mod.checkAppUpdate({ manual: false })
  assert.equal(runtime.modals.length, 1)
  assert.match(runtime.modals[0].content, /2\.0\.2/)
  assert.match(runtime.modals[0].content, /2\.3\.0/)
  assert.match(runtime.modals[0].content, /支持原生兜底弹窗/)

  runtime.modals[0].success({ confirm: true, cancel: false })
  assert.equal(runtime.downloads.length, 1)
})

test('iOS App supports internal link and itms-services OTA updates with Safari copy fallback', async () => {
  const otaLink = 'itms-services://?action=download-manifest&url=https://app.zxtong.site/ios/manifest.plist'
  const runtime = createUpdateRuntime({
    baseInfo: { uniPlatform: 'app', appVersion: '2.0.2', appVersionCode: '211' },
    deviceInfo: { osName: 'ios', platform: 'ios' },
    onRequest(req) {
      req.success({
        statusCode: 200,
        data: {
          code: 200,
          data: {
            versionName: '2.1.0',
            downloadUrl: otaLink,
            releaseNotes: '1. 支持 iOS 内部分发更新',
            forceUpdate: false
          }
        }
      })
    }
  })
  const mod = await runtime.moduleOf('@/utils/app-update')

  assert.equal(mod.getUpdatePlatform(), 'ios')
  assert.equal(mod.isIosAppRuntime(), true)
  assert.equal(mod.isAndroidAppRuntime(), false)

  const checkRes = await mod.checkAppUpdate({ manual: false })
  assert.equal(checkRes.hasUpdate, true)
  assert.equal(runtime.requests[0].url.includes('platform=ios'), true)
  assert.equal(mod.updateState.platform, 'ios')
  assert.equal(runtime.openedDialogs.length, 1)

  // Clicking update opens external link via UTS plugin instead of uni.downloadFile/installApk
  mod.startUpdateDownload()
  assert.equal(runtime.downloads.length, 0)
  assert.equal(runtime.installs.length, 0)
  assert.equal(runtime.externalUrls.length, 1)
  assert.equal(runtime.externalUrls[0].url, otaLink)
  assert.equal(mod.updateState.status, 'installing')

  // Simulate iOS system open failure -> failed state + retry + Safari clipboard hint
  runtime.externalUrls[0].callback(false)
  assert.equal(mod.updateState.status, 'failed')
  assert.match(mod.updateState.errorMessage, /Safari/)

  mod.copyUpdateDownloadUrl()
  assert.equal(runtime.clipboard[0].data, otaLink)
  assert.match(runtime.toasts[0].title, /Safari/)

  mod.retryUpdate()
  assert.equal(runtime.externalUrls.length, 2)
  runtime.externalUrls[1].callback(true)
  assert.equal(mod.updateState.status, 'ready')

  // Missing native plugin degrades gracefully to failed state with Safari fallback
  const noPluginRuntime = createUpdateRuntime({
    baseInfo: { uniPlatform: 'app', appVersion: '2.0.2', appVersionCode: '211' },
    deviceInfo: { osName: 'ios', platform: 'ios' },
    hasExternalUrlPlugin: false,
    onRequest(req) {
      req.success({
        statusCode: 200,
        data: {
          code: 200,
          data: {
            versionName: '2.2.0',
            downloadUrl: 'https://app.zxtong.site/ios-download.html',
            releaseNotes: '内部分发页面',
            forceUpdate: true
          }
        }
      })
    }
  })
  const noPluginMod = await noPluginRuntime.moduleOf('@/utils/app-update')
  await noPluginMod.checkAppUpdate({ manual: true })
  assert.equal(noPluginMod.dismissUpdate(), false, 'forceUpdate must still block dismiss on iOS')
  noPluginMod.startUpdateDownload()
  assert.equal(noPluginMod.updateState.status, 'failed')
  assert.match(noPluginMod.updateState.errorMessage, /Safari/)
})

test('update-dialog page intercepts hardware back press and adapts labels for iOS vs Android', () => {
  const source = fs.readFileSync(path.join(root, 'pages/common/update-dialog/index.uvue'), 'utf8')
  const setup = source.match(/^<script setup>\r?\n([\s\S]*?)<\/script>/m)[1]
    .replace(/^\s*import[\s\S]*?from\s+['"][^'"]+['"]\s*$/gm, '')

  let backHandler = null
  let unloadHandler = null
  let dismissed = 0
  let backgrounded = 0
  let unloaded = 0
  const updateState = {
    platform: 'android',
    status: 'prompt',
    forceUpdate: false,
    progress: 0,
    downloadedFilePath: '/cache/a.apk',
    releaseNotes: ['修复问题']
  }

  const page = vm.runInNewContext(setup + '\n;({ readyActionText, retryButtonText, canRedownload, readySecondaryText })', {
    computed: getter => ({ get value() { return getter() } }),
    onBackPress(fn) { backHandler = fn },
    onUnload(fn) { unloadHandler = fn },
    updateState,
    startUpdateDownload() {},
    enterBackgroundDownload() { backgrounded += 1; return true },
    cancelUpdateDownload() {},
    retryUpdate() {},
    redownloadUpdate() {},
    copyUpdateDownloadUrl() {},
    dismissUpdate() { dismissed += 1 },
    onUpdateDialogUnloaded() { unloaded += 1 },
    formatBytes: () => ''
  })

  assert.equal(page.readyActionText.value, '立即安装')
  assert.equal(page.readySecondaryText.value, '稍后安装')
  updateState.status = 'failed'
  assert.equal(page.retryButtonText.value, '重试安装')
  assert.equal(page.canRedownload.value, true)

  updateState.platform = 'ios'
  assert.equal(page.readyActionText.value, '再次打开')
  assert.equal(page.readySecondaryText.value, '后台继续')
  assert.equal(page.retryButtonText.value, '重新打开')
  assert.equal(page.canRedownload.value, false)

  updateState.status = 'prompt'
  assert.equal(typeof backHandler, 'function')
  assert.equal(backHandler(), true)
  assert.equal(dismissed, 1)

  updateState.status = 'downloading'
  assert.equal(backHandler(), true)
  assert.equal(backgrounded, 1, 'non-force download back press should minimize to background')
  assert.equal(dismissed, 1)

  updateState.status = 'prompt'
  updateState.forceUpdate = true
  assert.equal(backHandler(), true)
  assert.equal(dismissed, 1, 'must not dismiss during forceUpdate')
  assert.equal(backgrounded, 1, 'must not background during forceUpdate')

  unloadHandler()
  assert.equal(unloaded, 1)
})

test('accepts app-android / app-ios uniPlatform variants and recovers manual check from stale visible flag', async () => {
  for (const [uniPlatform, osName, expected] of [
    ['app-android', 'android', 'android'],
    ['app-ios', 'ios', 'ios'],
    ['app-plus', 'android', 'android']
  ]) {
    const runtime = createUpdateRuntime({
      baseInfo: { uniPlatform },
      deviceInfo: { osName, platform: osName }
    })
    const mod = await runtime.moduleOf('@/utils/app-update')
    assert.equal(mod.getUpdatePlatform(), expected)
  }

  const runtime = createUpdateRuntime({
    onRequest(req) {
      req.success({
        statusCode: 200,
        data: {
          code: 200,
          data: {
            versionName: '2.0.6',
            downloadUrl: 'https://app.zxtong.site/zxt-2.0.6.apk',
            releaseNotes: '恢复手动检查'
          }
        }
      })
    }
  })
  const mod = await runtime.moduleOf('@/utils/app-update')
  mod.updateState.visible = true
  const res = await mod.checkAppUpdate({ manual: true })
  assert.equal(res.checked, true)
  assert.equal(res.hasUpdate, true)
  assert.equal(runtime.openedDialogs.length, 1)
})

test('Android DownloadManager supports background download, pause/resume polling, auto-install on completion, and cancellation', async () => {
  const runtime = createUpdateRuntime({
    hasDownloaderPlugin: true,
    onRequest(req) {
      req.success({
        statusCode: 200,
        data: {
          code: 200,
          data: {
            versionName: '2.0.7',
            downloadUrl: 'https://app.zxtong.site/zxt-2.0.7.apk',
            releaseNotes: '支持系统级后台下载'
          }
        }
      })
    }
  })
  const mod = await runtime.moduleOf('@/utils/app-update')

  await mod.checkAppUpdate({ manual: false })
  mod.startUpdateDownload()
  assert.equal(runtime.downloads.length, 0, 'native DownloadManager should be used instead of uni.downloadFile')
  assert.equal(runtime.nativeDownloader.started.length, 1)
  assert.equal(mod.updateState.downloadMode, 'native')
  assert.equal(mod.updateState.status, 'downloading')
  assert.equal(runtime.intervals.size, 1)

  // Poll progress & live speed while dialog open
  const taskId = mod.updateState.backgroundTaskId
  runtime.nativeDownloader.tasks.get(taskId).progress = 55
  runtime.nativeDownloader.tasks.get(taskId).downloadedBytes = 5500
  runtime.nativeDownloader.tasks.get(taskId).speedBytesPerSec = 12 * 1024 * 1024
  runtime.tickIntervals()
  assert.equal(mod.updateState.progress, 55)
  assert.equal(mod.updateState.speedBytesPerSec, 12 * 1024 * 1024)

  // Minimize to background -> closes dialog WITHOUT cancelling DownloadManager
  assert.equal(mod.enterBackgroundDownload(), true)
  assert.equal(mod.updateState.backgrounded, true)
  assert.equal(mod.updateState.visible, false)
  assert.equal(runtime.nativeDownloader.cancelled.length, 0)
  assert.equal(runtime.closedDialogs.length, 1)
  mod.onUpdateDialogUnloaded()
  assert.equal(mod.updateState.status, 'downloading')

  // App goes to background -> stops JS polling interval
  mod.pauseUpdatePolling()
  assert.equal(runtime.intervals.size, 0)

  // Download finishes in Android OS while App is backgrounded -> onAppShow syncs, reopens dialog & installs
  const task = runtime.nativeDownloader.tasks.get(taskId)
  task.status = 'completed'
  task.progress = 100
  task.downloadedBytes = 10000
  mod.syncAppUpdateOnResume()
  assert.equal(mod.updateState.backgrounded, false)
  assert.equal(mod.updateState.downloadedFilePath, task.filePath)
  assert.equal(runtime.openedDialogs.length, 2)
  assert.equal(runtime.installs.length, 1)
  assert.equal(runtime.installs[0].filePath, task.filePath)

  // Cancel native download removes DownloadManager task
  mod.redownloadUpdate()
  assert.equal(runtime.nativeDownloader.started.length, 2)
  const taskId2 = mod.updateState.backgroundTaskId
  assert.equal(mod.cancelUpdateDownload(), true)
  assert.deepEqual(runtime.nativeDownloader.cancelled, [taskId2])
  assert.equal(mod.updateState.status, 'prompt')
  assert.equal(runtime.intervals.size, 0)
})

test('Android recovers a completed DownloadManager APK across App restarts without re-downloading', async () => {
  const apkUrl = 'https://app.zxtong.site/zxt-2.0.8.apk'
  const cachedPath = '/storage/downloads/zxt-2.0.8.apk'
  const runtime = createUpdateRuntime({
    hasDownloaderPlugin: true,
    downloaderState: {
      started: [],
      cancelled: [],
      cleared: 0,
      saved: { taskId: '777', url: apkUrl, filePath: cachedPath },
      tasks: new Map([
        ['777', {
          ok: true,
          taskId: '777',
          status: 'completed',
          progress: 100,
          downloadedBytes: 20480,
          totalBytes: 20480,
          filePath: cachedPath,
          message: ''
        }]
      ])
    },
    onRequest(req) {
      req.success({
        statusCode: 200,
        data: {
          code: 200,
          data: {
            versionName: '2.0.8',
            downloadUrl: apkUrl,
            releaseNotes: '重启后恢复已下载包'
          }
        }
      })
    }
  })
  const mod = await runtime.moduleOf('@/utils/app-update')

  await mod.checkAppUpdate({ manual: false })
  assert.equal(mod.updateState.status, 'ready')
  assert.equal(mod.updateState.downloadedFilePath, cachedPath)
  assert.equal(mod.updateState.progress, 100)
  mod.startUpdateDownload()
  assert.equal(runtime.nativeDownloader.started.length, 0)
  assert.equal(runtime.installs.length, 1)
  assert.equal(runtime.installs[0].filePath, cachedPath)
})

test('fallback uni.downloadFile supports backgrounding, manual reopen, and iOS background continuation', async () => {
  // 1. Android fallback uni.downloadFile background flow
  const runtime = createUpdateRuntime({
    hasDownloaderPlugin: false,
    onRequest(req) {
      req.success({
        statusCode: 200,
        data: {
          code: 200,
          data: {
            versionName: '2.0.9',
            downloadUrl: 'https://app.zxtong.site/zxt-2.0.9.apk',
            releaseNotes: '内置后台下载兜底'
          }
        }
      })
    }
  })
  const mod = await runtime.moduleOf('@/utils/app-update')

  await mod.checkAppUpdate({ manual: false })
  mod.startUpdateDownload()
  assert.equal(mod.updateState.downloadMode, 'uni')
  assert.equal(mod.enterBackgroundDownload(), true)
  mod.onUpdateDialogUnloaded()
  assert.equal(runtime.downloads[0].isAborted(), false)

  // Manual check reopens live backgrounded download without firing a duplicate HTTP check
  const reopenRes = await mod.checkAppUpdate({ manual: true })
  assert.equal(reopenRes.reason, 'reopened-background-update')
  assert.equal(runtime.requests.length, 1)
  assert.equal(runtime.openedDialogs.length, 2)

  // Put back into background and finish download -> reopens dialog and triggers installApk
  mod.enterBackgroundDownload()
  runtime.downloads[0].options.success({ statusCode: 200, tempFilePath: '/cache/zxt-2.0.9.apk' })
  assert.equal(mod.updateState.backgrounded, false)
  assert.equal(runtime.openedDialogs.length, 3)
  assert.equal(runtime.installs.length, 1)

  // 2. iOS background continuation & forceUpdate resume guard
  let iosForce = false
  const iosRuntime = createUpdateRuntime({
    baseInfo: { uniPlatform: 'app', appVersion: '2.0.5', appVersionCode: '212' },
    deviceInfo: { osName: 'ios', platform: 'ios' },
    onRequest(req) {
      req.success({
        statusCode: 200,
        data: {
          code: 200,
          data: {
            versionName: '2.0.9',
            downloadUrl: 'itms-services://?action=download-manifest&url=https://app.zxtong.site/ios/manifest.plist',
            releaseNotes: 'iOS 后台更新测试',
            forceUpdate: iosForce
          }
        }
      })
    }
  })
  const iosMod = await iosRuntime.moduleOf('@/utils/app-update')
  await iosMod.checkAppUpdate({ manual: false })
  iosMod.startUpdateDownload()
  iosRuntime.externalUrls[0].callback(true)
  assert.equal(iosMod.updateState.status, 'ready')
  assert.equal(iosMod.enterBackgroundDownload(), true)
  assert.equal(iosMod.updateState.backgrounded, true)

  const iosReopen = await iosMod.checkAppUpdate({ manual: true })
  assert.equal(iosReopen.reason, 'reopened-background-update')
  assert.equal(iosRuntime.openedDialogs.length, 2)

  // Force update re-surfaces on resume if closed
  iosMod.closeUpdateDialog()
  iosForce = true
  await iosMod.checkAppUpdate({ manual: true })
  assert.equal(iosMod.enterBackgroundDownload(), false)
  iosMod.updateState.visible = false
  iosMod.syncAppUpdateOnResume()
  assert.equal(iosMod.updateState.visible, true)
})

test('uni.downloadFile fallback throttles high-frequency progress updates and computes download speed', async () => {
  const runtime = createUpdateRuntime({
    hasDownloaderPlugin: false,
    onRequest(req) {
      req.success({
        statusCode: 200,
        data: {
          code: 200,
          data: {
            versionName: '2.0.10',
            downloadUrl: 'https://app.zxtong.site/zxt-2.0.10.apk',
            releaseNotes: '测试进度节流与速率计算'
          }
        }
      })
    }
  })
  const mod = await runtime.moduleOf('@/utils/app-update')

  await mod.checkAppUpdate({ manual: true })
  mod.startUpdateDownload()
  const dl = runtime.downloads[0]

  // First tick updates immediately
  dl.emitProgress({ progress: 10, totalBytesWritten: 4_000_000, totalBytesExpectedToWrite: 40_000_000 })
  assert.equal(mod.updateState.progress, 10)
  assert.equal(mod.updateState.downloadedBytes, 4_000_000)

  // Rapid tick within 50ms & <2% progress jump is throttled
  runtime.advanceTime(50)
  dl.emitProgress({ progress: 11, totalBytesWritten: 4_400_000, totalBytesExpectedToWrite: 40_000_000 })
  assert.equal(mod.updateState.progress, 10)
  assert.equal(mod.updateState.downloadedBytes, 4_000_000)

  // After 250ms, progress & speed update cleanly
  runtime.advanceTime(250)
  dl.emitProgress({ progress: 25, totalBytesWritten: 10_000_000, totalBytesExpectedToWrite: 40_000_000 })
  assert.equal(mod.updateState.progress, 25)
  assert.equal(mod.updateState.downloadedBytes, 10_000_000)
  assert.equal(mod.updateState.speedBytesPerSec, 20_000_000)

  // 100% completion is never dropped even within throttle window
  runtime.advanceTime(10)
  dl.emitProgress({ progress: 100, totalBytesWritten: 40_000_000, totalBytesExpectedToWrite: 40_000_000 })
  assert.equal(mod.updateState.progress, 100)

  dl.options.success({ statusCode: 200, tempFilePath: '/cache/zxt-2.0.10.apk' })
  assert.equal(mod.updateState.speedBytesPerSec, 0)
})
