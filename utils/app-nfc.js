/**
 * 三端 NFC NDEF 业务桥接层（Android / iOS / HarmonyOS NEXT）
 *
 * 与扫码链路（utils/app-scan.js）保持一致的载荷协议：
 *   - 读出文本先按学院/部门码（parseScanDeptQrResult）与裸数字 ID 反查分发
 *   - 否则将原始载荷交回调用方（如 publishtask.uvue 走 parseCheckpointQrResult + scanPointQr）
 *   - 写入采用方案 A：将检查点标识封装为精简 JSON（{"type":"point","checkpointId":"..."}），
 *     保证在 NTAG213（144 字节 NDEF 容量）内稳定读写，后台修改点位信息无需重刷贴纸。
 */
import { scanDeptQr } from '@/api/system/dept'
import { buildCollegeOverviewUrl, parseBareScanId, parseScanDeptQrResult } from '@/utils/scan-dept-qr'

// #ifdef APP-ANDROID || APP-IOS || APP-HARMONY
import {
  getNfcStatus as nativeGetNfcStatus,
  openNfcSettings as nativeOpenNfcSettings,
  setNfcForegroundGuard as nativeSetNfcForegroundGuard,
  startNfcRead as nativeStartNfcRead,
  startNfcWrite as nativeStartNfcWrite,
  stopNfcSession as nativeStopNfcSession
} from '@/uni_modules/zxt-nfc'
// #endif

/** NFC 功能总开关：设为 true 即可恢复前端 NFC 碰一碰、标签录入入口与前台拦截 */
export const NFC_ENABLED = false
/** 私有 NDEF MIME 类型，避免普通纯文本记录被系统或第三方软件抢占弹出「选择打开的应用」 */
export const NFC_MIME_TYPE = 'application/vnd.zxt.cp'
/** 兼容 NTAG213（144 字节净容量，扣除 MIME 头 27 字节后保留 110 字节安全上限） */
export const NFC_MAX_PAYLOAD_BYTES = 110
export const NFC_DEFAULT_SESSION_TIMEOUT_MS = 45000

const ERROR_TEXT_MAP = {
  UNSUPPORTED: '当前设备不支持 NFC',
  DISABLED: '请先开启手机 NFC 开关',
  CANCELLED: '已取消 NFC 感应',
  EMPTY: '该 NFC 贴纸内容为空',
  UNREADABLE: '无法识别该贴纸内容，请确认是否为标准 NDEF 贴纸',
  READ_ONLY: '该 NFC 贴纸已锁定为只读，无法改写',
  TOO_LARGE: '写入内容超出贴纸容量限制',
  NOT_NDEF: '该贴纸不支持 NDEF 格式（iOS 需使用出厂预格式化贴纸）',
  VERIFY_FAILED: '写入后回读校验不一致，请贴紧后重试',
  TIMEOUT: 'NFC 感应超时，请贴近后重试',
  BUSY: 'NFC 正在感应中，请稍候'
}

let activeSessionToken = 0

function resolveBridge(bridge) {
  if (bridge && typeof bridge === 'object') {
    return bridge
  }
  return {
    getNfcStatus: typeof nativeGetNfcStatus === 'function' ? nativeGetNfcStatus : null,
    openNfcSettings: typeof nativeOpenNfcSettings === 'function' ? nativeOpenNfcSettings : null,
    setNfcForegroundGuard: typeof nativeSetNfcForegroundGuard === 'function' ? nativeSetNfcForegroundGuard : null,
    startNfcRead: typeof nativeStartNfcRead === 'function' ? nativeStartNfcRead : null,
    startNfcWrite: typeof nativeStartNfcWrite === 'function' ? nativeStartNfcWrite : null,
    stopNfcSession: typeof nativeStopNfcSession === 'function' ? nativeStopNfcSession : null
  }
}

function safeParseJson(raw) {
  if (!raw) return null
  if (typeof raw === 'object') return raw
  try {
    return JSON.parse(String(raw))
  } catch (e) {
    return null
  }
}

export function utf8ByteLength(text) {
  const str = text === undefined || text === null ? '' : String(text)
  let bytes = 0
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i)
    if (code <= 0x7f) {
      bytes += 1
    } else if (code <= 0x7ff) {
      bytes += 2
    } else if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < str.length ? str.charCodeAt(i + 1) : 0
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4
        i += 1
      } else {
        bytes += 3
      }
    } else {
      bytes += 3
    }
  }
  return bytes
}

export function buildCheckpointNfcPayload(checkpointId) {
  const id = checkpointId === undefined || checkpointId === null ? '' : String(checkpointId).trim()
  if (!id) return ''
  return JSON.stringify({ type: 'point', checkpointId: id })
}

export function buildDeptNfcPayload(deptId) {
  const id = deptId === undefined || deptId === null ? '' : String(deptId).trim()
  if (!id) return ''
  return JSON.stringify({ type: 'dept', deptId: id })
}

export function parseNfcBridgeResponse(raw) {
  const parsed = safeParseJson(raw)
  if (!parsed || typeof parsed !== 'object') {
    return {
      ok: false,
      text: '',
      uid: '',
      verified: false,
      locked: false,
      code: 'ERROR',
      message: 'NFC 返回数据异常'
    }
  }
  const code = parsed.code ? String(parsed.code) : (parsed.ok ? 'OK' : 'ERROR')
  const message = parsed.message
    ? String(parsed.message)
    : (parsed.ok ? '' : (ERROR_TEXT_MAP[code] || 'NFC 操作失败'))
  return {
    ok: !!parsed.ok,
    text: parsed.text === undefined || parsed.text === null ? '' : String(parsed.text),
    uid: parsed.uid === undefined || parsed.uid === null ? '' : String(parsed.uid),
    verified: !!parsed.verified,
    locked: !!parsed.locked,
    code,
    message
  }
}

export function getNfcCapability(bridge) {
  const impl = resolveBridge(bridge)
  if (typeof impl.getNfcStatus !== 'function') {
    return {
      supported: false,
      enabled: false,
      canWrite: false,
      platform: 'unsupported',
      reason: '当前运行环境不支持 NFC 原生插件（请使用真机自定义基座）'
    }
  }
  try {
    const parsed = safeParseJson(impl.getNfcStatus())
    if (!parsed || typeof parsed !== 'object') {
      return {
        supported: false,
        enabled: false,
        canWrite: false,
        platform: 'unknown',
        reason: '获取 NFC 状态失败'
      }
    }
    const supported = !!parsed.supported
    const enabled = !!parsed.enabled
    return {
      supported,
      enabled,
      canWrite: parsed.canWrite === undefined ? (supported && enabled) : !!parsed.canWrite,
      platform: parsed.platform ? String(parsed.platform) : 'unknown',
      reason: parsed.reason ? String(parsed.reason) : ''
    }
  } catch (e) {
    return {
      supported: false,
      enabled: false,
      canWrite: false,
      platform: 'unknown',
      reason: '检测 NFC 硬件能力异常'
    }
  }
}

export function openSystemNfcSettings(bridge) {
  const impl = resolveBridge(bridge)
  if (typeof impl.openNfcSettings !== 'function') return false
  try {
    return !!impl.openNfcSettings()
  } catch (e) {
    return false
  }
}

export function setNfcForegroundGuard(enabled, bridge) {
  const impl = resolveBridge(bridge)
  if (typeof impl.setNfcForegroundGuard !== 'function') return false
  try {
    return !!impl.setNfcForegroundGuard(!!enabled)
  } catch (e) {
    return false
  }
}

export function cancelNfcSession(bridge) {
  activeSessionToken += 1
  const impl = resolveBridge(bridge)
  if (typeof impl.stopNfcSession === 'function') {
    try {
      impl.stopNfcSession()
    } catch (e) {
    }
  }
}

function runNfcSession(startFn, capability, timeoutMs, bridge) {
  const token = ++activeSessionToken
  return new Promise(resolve => {
    let settled = false
    let timer = null

    const finish = response => {
      if (settled) return
      settled = true
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
      resolve(response)
    }

    if (timeoutMs > 0 && capability.platform !== 'ios') {
      timer = setTimeout(() => {
        if (token === activeSessionToken) {
          cancelNfcSession(bridge)
        }
        finish({
          ok: false,
          text: '',
          uid: '',
          verified: false,
          locked: false,
          code: 'TIMEOUT',
          message: ERROR_TEXT_MAP.TIMEOUT
        })
      }, timeoutMs)
    }

    try {
      startFn(raw => {
        finish(parseNfcBridgeResponse(raw))
      })
    } catch (e) {
      finish({
        ok: false,
        text: '',
        uid: '',
        verified: false,
        locked: false,
        code: 'ERROR',
        message: (e && e.message) ? String(e.message) : '启动 NFC 会话失败'
      })
    }
  })
}

export function readNfcTag(options = {}) {
  const opts = options || {}
  const bridge = opts.bridge
  const impl = resolveBridge(bridge)
  const capability = getNfcCapability(impl)

  if (!capability.supported) {
    return Promise.resolve({
      ok: false,
      text: '',
      uid: '',
      verified: false,
      locked: false,
      code: 'UNSUPPORTED',
      message: capability.reason || ERROR_TEXT_MAP.UNSUPPORTED
    })
  }
  if (!capability.enabled) {
    return Promise.resolve({
      ok: false,
      text: '',
      uid: '',
      verified: false,
      locked: false,
      code: 'DISABLED',
      message: capability.reason || ERROR_TEXT_MAP.DISABLED
    })
  }
  if (typeof impl.startNfcRead !== 'function') {
    return Promise.resolve({
      ok: false,
      text: '',
      uid: '',
      verified: false,
      locked: false,
      code: 'UNSUPPORTED',
      message: ERROR_TEXT_MAP.UNSUPPORTED
    })
  }

  const alertMessage = opts.alertMessage || '请将手机靠近检查点 NFC 贴纸'
  const timeoutMs = typeof opts.timeoutMs === 'number' ? opts.timeoutMs : NFC_DEFAULT_SESSION_TIMEOUT_MS
  return runNfcSession(
    cb => impl.startNfcRead(alertMessage, cb),
    capability,
    timeoutMs,
    impl
  )
}

export function writeNfcTag(payload, options = {}) {
  const opts = options || {}
  const bridge = opts.bridge
  const impl = resolveBridge(bridge)
  const text = payload === undefined || payload === null ? '' : String(payload).trim()

  if (!text) {
    return Promise.resolve({
      ok: false,
      text: '',
      uid: '',
      verified: false,
      locked: false,
      code: 'ERROR',
      message: '写入内容不能为空'
    })
  }
  if (utf8ByteLength(text) > NFC_MAX_PAYLOAD_BYTES) {
    return Promise.resolve({
      ok: false,
      text: '',
      uid: '',
      verified: false,
      locked: false,
      code: 'TOO_LARGE',
      message: `写入内容超过 ${NFC_MAX_PAYLOAD_BYTES} 字节上限`
    })
  }

  const capability = getNfcCapability(impl)
  if (!capability.supported) {
    return Promise.resolve({
      ok: false,
      text: '',
      uid: '',
      verified: false,
      locked: false,
      code: 'UNSUPPORTED',
      message: capability.reason || ERROR_TEXT_MAP.UNSUPPORTED
    })
  }
  if (!capability.enabled) {
    return Promise.resolve({
      ok: false,
      text: '',
      uid: '',
      verified: false,
      locked: false,
      code: 'DISABLED',
      message: capability.reason || ERROR_TEXT_MAP.DISABLED
    })
  }
  if (typeof impl.startNfcWrite !== 'function') {
    return Promise.resolve({
      ok: false,
      text: '',
      uid: '',
      verified: false,
      locked: false,
      code: 'UNSUPPORTED',
      message: ERROR_TEXT_MAP.UNSUPPORTED
    })
  }

  const lockReadOnly = !!opts.lockReadOnly
  const alertMessage = opts.alertMessage || '请将手机靠近空白 NFC 贴纸写入数据'
  const timeoutMs = typeof opts.timeoutMs === 'number' ? opts.timeoutMs : NFC_DEFAULT_SESSION_TIMEOUT_MS
  return runNfcSession(
    cb => impl.startNfcWrite(text, lockReadOnly, alertMessage, cb),
    capability,
    timeoutMs,
    impl
  )
}

/**
 * 读取 NFC 贴纸并按业务类型就地分发：
 *   - 学院/部门贴纸 → 跳转学院总览，返回 { status: 'dispatched', payload: '', uid }
 *   - 裸数字 ID → 反查一次是否为部门码，是则跳转，否则按检查点载荷返回
 *   - 检查点贴纸 → 返回 { status: 'ok', payload: text, uid }
 *   - 取消 / 未开启 / 不支持 / 失败 → 返回对应 status，由页面给出引导
 */
export async function readNfcAndDispatch(options = {}) {
  const opts = options || {}
  const bridge = opts.bridge
  const impl = resolveBridge(bridge)
  const capability = getNfcCapability(impl)

  if (!capability.supported) {
    return {
      status: 'unsupported',
      payload: '',
      uid: '',
      code: 'UNSUPPORTED',
      message: capability.reason || ERROR_TEXT_MAP.UNSUPPORTED,
      capability
    }
  }
  if (!capability.enabled) {
    return {
      status: 'disabled',
      payload: '',
      uid: '',
      code: 'DISABLED',
      message: capability.reason || ERROR_TEXT_MAP.DISABLED,
      capability
    }
  }

  const onListeningChange = typeof opts.onListeningChange === 'function' ? opts.onListeningChange : null
  if (onListeningChange) {
    onListeningChange(true, capability)
  }

  let result
  try {
    result = await readNfcTag({
      alertMessage: opts.alertMessage || '请将手机靠近检查点 NFC 贴纸',
      timeoutMs: opts.timeoutMs,
      bridge: impl
    })
  } finally {
    if (onListeningChange) {
      onListeningChange(false, capability)
    }
  }

  if (!result.ok) {
    if (result.code === 'CANCELLED') {
      return {
        status: 'cancelled',
        payload: '',
        uid: result.uid || '',
        code: 'CANCELLED',
        message: '',
        capability
      }
    }
    return {
      status: 'error',
      payload: '',
      uid: result.uid || '',
      code: result.code || 'ERROR',
      message: result.message || ERROR_TEXT_MAP[result.code] || '读取 NFC 贴纸失败',
      capability
    }
  }

  const text = String(result.text || '').trim()
  if (!text) {
    return {
      status: 'error',
      payload: '',
      uid: result.uid || '',
      code: 'EMPTY',
      message: ERROR_TEXT_MAP.EMPTY,
      capability
    }
  }

  const deptQr = parseScanDeptQrResult(text)
  if (deptQr && deptQr.deptId) {
    uni.navigateTo({ url: buildCollegeOverviewUrl(deptQr.deptId) })
    return {
      status: 'dispatched',
      payload: '',
      uid: result.uid || '',
      code: 'OK',
      message: '',
      capability
    }
  }

  const bareId = parseBareScanId(text)
  if (bareId) {
    try {
      await scanDeptQr(bareId, { silent: true })
      uni.navigateTo({ url: buildCollegeOverviewUrl(bareId) })
      return {
        status: 'dispatched',
        payload: '',
        uid: result.uid || '',
        code: 'OK',
        message: '',
        capability
      }
    } catch (e) {
      // 反查非部门码 → 交由调用方按检查点 ID 处理
    }
  }

  return {
    status: 'ok',
    payload: text,
    uid: result.uid || '',
    code: 'OK',
    message: '',
    capability
  }
}
