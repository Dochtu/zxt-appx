/**
 * App 自动检查更新 · 纯函数层（零 uni/vue 依赖，便于单元测试与平台复用）
 */

const DEFAULT_RELEASE_NOTES = ['优化应用体验并修复已知问题']

/**
 * 归一化版本名：去除首尾空白并剥离前导 v/V。
 * @param {*} raw
 * @returns {string}
 */
export function normalizeVersionName(raw) {
  if (raw === null || raw === undefined) return ''
  const text = String(raw).trim()
  if (!text) return ''
  return text.replace(/^[vV]+/, '').trim()
}

/**
 * 归一化构建号：转成纯空白裁剪后的字符串。
 * @param {*} raw
 * @returns {string}
 */
export function normalizeVersionCode(raw) {
  if (raw === null || raw === undefined || typeof raw === 'boolean') return ''
  if (typeof raw === 'number' && !Number.isFinite(raw)) return ''
  const text = String(raw).trim()
  if (!text || text === 'NaN') return ''
  return text
}

/**
 * 解析是否强制更新。
 * @param {*} raw
 * @returns {boolean}
 */
export function parseForceUpdate(raw) {
  if (raw === true || raw === 1) return true
  if (typeof raw === 'string') {
    const normalized = raw.trim().toLowerCase()
    return normalized === 'true' || normalized === '1'
  }
  return false
}

/**
 * 校验更新包/安装链接是否为合法地址。
 * Android 端仅允许 http(s)://；iOS 端额外允许 itms-services://（企业 OTA）及 itms-apps://。
 * @param {*} url
 * @param {string} [platform='android']
 * @returns {boolean}
 */
export function isValidDownloadUrl(url, platform = 'android') {
  if (typeof url !== 'string' && typeof url !== 'number') return false
  const text = String(url).trim()
  if (platform === 'ios') {
    return /^(?:https?:|itms-services:|itms-apps:)\/\/\S+$/i.test(text)
  }
  return /^https?:\/\/\S+$/i.test(text)
}

/**
 * 解析更新详情为非空文本条目数组。
 * @param {*} raw
 * @returns {string[]}
 */
export function parseReleaseNotes(raw) {
  const lines = []
  const pushLines = (value) => {
    if (value === null || value === undefined) return
    String(value)
      .split(/\r?\n/)
      .forEach((segment) => {
        const trimmed = segment.trim()
        if (trimmed) lines.push(trimmed)
      })
  }

  if (Array.isArray(raw)) {
    raw.forEach(pushLines)
  } else {
    pushLines(raw)
  }

  return lines.length ? lines : DEFAULT_RELEASE_NOTES.slice()
}

/**
 * 格式化字节数，用于下载进度展示。
 * @param {number} bytes
 * @returns {string}
 */
export function formatBytes(bytes) {
  const num = Number(bytes)
  if (!Number.isFinite(num) || num <= 0) return ''
  if (num < 1024) return Math.round(num) + ' B'
  const kb = num / 1024
  if (kb < 1024) return kb.toFixed(1) + ' KB'
  const mb = kb / 1024
  if (mb < 1024) return mb.toFixed(1) + ' MB'
  return (mb / 1024).toFixed(2) + ' GB'
}

/**
 * 归一化后端返回的更新载荷；无效或缺少必要字段时返回 null。
 * @param {*} raw
 * @param {Object} [options]
 * @param {string} [options.platform='android']
 * @returns {Object|null}
 */
export function normalizeUpdatePayload(raw, options = {}) {
  if (!raw || typeof raw !== 'object') return null
  const src = (raw.data && typeof raw.data === 'object' && !Array.isArray(raw.data))
    ? raw.data
    : raw
  if (!src || typeof src !== 'object' || Array.isArray(src)) return null

  const platform = (options && options.platform) || 'android'
  const versionName = normalizeVersionName(src.versionName)
  const versionCode = normalizeVersionCode(src.versionCode)
  const downloadUrl = String(src.downloadUrl || '').trim()

  if ((!versionName && !versionCode) || !isValidDownloadUrl(downloadUrl, platform)) {
    return null
  }

  const releaseNotes = parseReleaseNotes(src.releaseNotes)
  const displayVersion = versionName ? ('v' + versionName) : versionCode
  const title = String(src.title || '').trim() || ('发现新版本 ' + displayVersion)

  return {
    versionName,
    versionCode,
    versionKey: versionName ? ('name:' + versionName) : ('code:' + versionCode),
    title,
    releaseNotes,
    releaseNotesText: releaseNotes.join('\n'),
    downloadUrl,
    forceUpdate: parseForceUpdate(src.forceUpdate),
    fileSize: String(src.fileSize || '').trim(),
    publishTime: String(src.publishTime || '').trim()
  }
}

/**
 * 根据本地版本与后端载荷判定是否需要更新（严格不等比对）。
 * @param {{versionName?: string, versionCode?: string|number}} localVersion
 * @param {Object|null} remotePayload
 */
export function evaluateUpdateDecision(localVersion, remotePayload) {
  const localVersionName = normalizeVersionName(localVersion && localVersion.versionName)
  const localVersionCode = normalizeVersionCode(localVersion && localVersion.versionCode)

  if (!remotePayload) {
    return {
      shouldUpdate: false,
      reason: 'invalid-payload',
      matchedBy: '',
      localVersionName,
      localVersionCode,
      remote: null
    }
  }

  if (remotePayload.versionName) {
    const shouldUpdate = remotePayload.versionName !== localVersionName
    return {
      shouldUpdate,
      reason: shouldUpdate ? 'version-name-diff' : 'up-to-date',
      matchedBy: 'versionName',
      localVersionName,
      localVersionCode,
      remote: remotePayload
    }
  }

  if (remotePayload.versionCode && localVersionCode) {
    const shouldUpdate = remotePayload.versionCode !== localVersionCode
    return {
      shouldUpdate,
      reason: shouldUpdate ? 'version-code-diff' : 'up-to-date',
      matchedBy: 'versionCode',
      localVersionName,
      localVersionCode,
      remote: remotePayload
    }
  }

  return {
    shouldUpdate: false,
    reason: 'version-uncomparable',
    matchedBy: '',
    localVersionName,
    localVersionCode,
    remote: remotePayload
  }
}
