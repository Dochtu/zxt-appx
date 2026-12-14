// #ifndef APP-IOS
// iOS 上架版本暂不提供生成式 AI 能力：整文件不参与 iOS 编译，
// 避免 /app/ai/hazard-detect 与相关文案残留在安装包内。
// 备案完成后恢复：删除本行与文件末尾的条件编译结束标记即可（Android / 鸿蒙 / H5 不受影响）。
/**
 * AI 隐患识别 —— 改调后端接口 `POST /app/ai/hazard-detect`
 *
 * 历史：这里原来是**直连 Dify**（硬编码 BASE_URL / WORKFLOW_ID / API_KEY，先传
 * `/v1/files/upload` 拿文件 ID，再用 `/v1/workflows/run` 跑工作流）。2026-11 起
 * 后端已改为自己接大模型，提供 `/app/ai/hazard-detect`，前端不再依赖 Dify，原因有三：
 *
 *   1. Dify 的证书已于 2026-10-15 过期（实测 `certificate has expired`），
 *      App 走标准 TLS 校验必然失败；而后端接口没有这个问题；
 *   2. 原来把 Dify 的 API Key 硬编码在客户端，打包后可被提取、刷额度；
 *   3. 原来那条「备用上传到 /common/upload」只兜住了上传、兜不住分析
 *      （分析仍直连 Dify），是一条注定走不通的链路 —— 已一并删除。
 *
 * 接口契约（来自后端 /v3/api-docs）：
 *   POST /app/ai/hazard-detect
 *   鉴权：需要登录（同其它业务接口，带 Authorization + clientid）
 *   请求：multipart/form-data，文件字段名固定为 `file`
 *   响应：{ code, msg, data }，data 为 Map，语义为「风险等级 / 类别 / 描述 / 整改建议」
 *
 * ★ 关于 data 的字段名：后端声明的是泛型 Map，文档没有列出具体键名，
 *   所以这里按**别名容错**读取（与项目里 checkpoint / form 等归一化工具同一套路），
 *   并保留一次原始报文日志，便于首次真机运行时确认实际键名后收敛成唯一字段。
 */

import config from '@/config'
import { getToken, getSessionVersion, createSessionChangedError } from '@/utils/auth'
import {
  refreshAccessToken,
  shouldRefreshOnAuthFail
} from '@/utils/token-refresh'
import {
  AUTH_FAIL_MESSAGE,
  AUTH_FAIL,
  handleAuthFailure,
  resolveAuthFailReason
} from '@/utils/session'
import {
  canCompressImage,
  isImageCompressed,
  compressImageForUpload,
  FIELD_PHOTO_COMPRESS_OPTIONS,
  removeTempImage
} from '@/utils/image-compress'

/** multipart 的文件字段名 —— 后端固定要求叫 file，改成别的会直接 400 */
const FILE_FIELD = 'file'

/** 识别接口路径 */
const DETECT_PATH = '/app/ai/hazard-detect'

/** 单张识别的等待上限：大模型出结果通常 5~20 秒，给足 60 秒 */
const ANALYZE_TIMEOUT = 60000

/** 只打过一次原始报文日志，避免批量识别时刷屏 */
let rawLogged = false

/** 按候选键取第一个非空值 */
function firstOf(source, keys, fallback) {
  if (!source || typeof source !== 'object') return fallback
  for (let i = 0; i < keys.length; i++) {
    const value = source[keys[i]]
    if (value !== undefined && value !== null && value !== '') return value
  }
  return fallback
}

/** 建议可能是数组，也可能是一段带换行的文本 —— 统一成数组 */
function toSuggestions(raw) {
  if (Array.isArray(raw)) {
    return raw.map(item => String(item === undefined || item === null ? '' : item)).filter(Boolean)
  }
  if (typeof raw === 'string' && raw.trim()) {
    return raw
      .split(/\r?\n/)
      .map(line => line.replace(/^\s*\d+[.、)]\s*/, '').trim())
      .filter(Boolean)
  }
  return []
}

/**
 * 把后端 data 归一成页面消费的形状。
 * publishtask 读的是 { issueLevel, issueCategory, issueDesc, ai_suggestions }，
 * 这里保持该形状不变，页面侧无需改动。
 */
function normalizeResult(data) {
  // data 可能是对象，也可能是一段 JSON 字符串（个别实现会把结构化结果塞进字符串）
  let body = data
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body)
    } catch (e) {
      // 不是 JSON：整段当描述用
      return { issueLevel: '', issueCategory: '', issueDesc: body, ai_suggestions: [] }
    }
  }
  if (!body || typeof body !== 'object') {
    return { issueLevel: '', issueCategory: '', issueDesc: '', ai_suggestions: [] }
  }

  return {
    issueLevel: String(firstOf(body, ['issueLevel', 'level', 'riskLevel', 'hazardLevel', 'severity'], '')),
    issueCategory: String(firstOf(body, ['issueCategory', 'category', 'hazardCategory', 'issueType'], '')),
    issueDesc: String(firstOf(body, ['issueDesc', 'desc', 'description', 'hazardDesc', 'summary'], '')),
    ai_suggestions: toSuggestions(
      firstOf(body, ['ai_suggestions', 'suggestions', 'advice', 'measures', 'rectification', 'issueSol'], [])
    )
  }
}

/**
 * 识别一张隐患照片。
 *
 * @param {string} imagePath 本地图片路径（拍照/相册得到的临时路径，或已落盘的文件路径）
 * @returns {Promise<{success: boolean, data?: Object, msg?: string}>}
 *          success=false 时 data 不存在，msg 为可直接展示的原因；
 *          调用方（publishtask）以 success 计数失败张数，不会因单张失败中断整批。
 */
export function analyzeImage(imagePath) {
  const sessionVersion = getSessionVersion()
  return new Promise((resolve, reject) => {
    if (!imagePath) {
      resolve({ success: false, msg: '图片路径为空' })
      return
    }

    let uploadPath = imagePath
    let cleanupTemp = null
    let cleaned = false
    const runCleanup = () => {
      if (cleaned) return
      cleaned = true
      if (typeof cleanupTemp === 'function') cleanupTemp()
    }
    const finishResolve = value => {
      runCleanup()
      resolve(value)
    }
    const finishReject = error => {
      runCleanup()
      reject(error)
    }

    /**
     * 鉴权失效：先静默续期并重放一次；仍失败才按统一链路清态跳登录页。
     * 网络类刷新失败不清态——断网不等于会话失效。
     */
    function failAuth(error, body) {
      if (sessionVersion !== getSessionVersion() || (error && error.sessionChanged)) {
        finishReject(createSessionChangedError())
        return
      }
      if (error && error.networkError && !error.authFailReason) {
        finishResolve({ success: false, msg: '识别服务暂时不可用，请稍后重试' })
        return
      }
      const raw = (error && error.authFailReason) || resolveAuthFailReason(body || {}, {})
      const reason = AUTH_FAIL_MESSAGE[raw] ? raw : AUTH_FAIL.EXPIRED
      handleAuthFailure(reason, { silent: true })
      finishResolve({ success: false, msg: AUTH_FAIL_MESSAGE[reason] })
    }

    function send(canRefresh, canReplayLatest = true) {
      if (sessionVersion !== getSessionVersion()) {
        finishReject(createSessionChangedError())
        return
      }
      const sentToken = getToken()
      const header = {
        'Authorization': 'Bearer ' + sentToken
      }
      // clientid 是本后端的必需头（缺失时统一返回 401「认证失败，请重新登录」）
      if (config.clientId) header['clientid'] = config.clientId

      uni.uploadFile({
        url: config.baseUrl + DETECT_PATH,
        filePath: uploadPath,
        name: FILE_FIELD,
        header: header,
        timeout: ANALYZE_TIMEOUT,
        success: res => {
          if (sessionVersion !== getSessionVersion()) {
            finishReject(createSessionChangedError())
            return
          }
          const statusCode = res && res.statusCode
          const text = res && res.data ? String(res.data) : ''
          let body = null
          try {
            body = JSON.parse(text)
          } catch (e) {
            // 网关错误页不是 JSON；先留空，若状态码是 401 仍要走刷新链路
            body = null
          }

          const code = body && body.code !== undefined ? body.code : 200
          const isAuthFail = statusCode === 401 || statusCode === 4011 || code === 401 || code === 4011
          if (isAuthFail) {
            // 旧凭证的 401 只允许用当前凭证补发一次，不能清除已续期的会话。
            if (sentToken && sentToken !== getToken()) {
              if (canReplayLatest) {
                send(canRefresh, false)
              } else {
                finishReject(createSessionChangedError())
              }
              return
            }
            if (canRefresh && shouldRefreshOnAuthFail()) {
              // 同 utils/request.js：刷新失败与重放失败分开处理，重放结果直接透传
              refreshAccessToken().then(
                () => send(false, canReplayLatest),
                error => failAuth(error, body)
              )
              return
            }
            failAuth(null, body)
            return
          }

          if (statusCode && (statusCode < 200 || statusCode >= 300)) {
            finishResolve({ success: false, msg: '识别服务异常(' + statusCode + ')' })
            return
          }
          if (!body) {
            if (!rawLogged) {
              rawLogged = true
              console.warn('[imageAnalysis] 响应不是 JSON：', text.slice(0, 300))
            }
            finishResolve({ success: false, msg: '识别服务返回格式异常' })
            return
          }

          if (!rawLogged) {
            rawLogged = true
            // 只打一次：后端 data 是泛型 Map，这里用于首次确认真实键名
            console.log('[imageAnalysis] 首次识别响应：', JSON.stringify(body).slice(0, 400))
          }

          if (code !== 200) {
            finishResolve({
              success: false,
              msg: (body && body.msg) || '识别失败，请稍后重试'
            })
            return
          }

          finishResolve({ success: true, data: normalizeResult(body.data) })
        },
        fail: err => {
          if (sessionVersion !== getSessionVersion()) {
            finishReject(createSessionChangedError())
            return
          }
          const message = (err && (err.errMsg || err.message)) || ''
          if (message.indexOf('timeout') > -1) {
            finishReject(new Error('识别超时，请检查网络后重试'))
            return
          }
          finishReject(new Error('无法连接识别服务，请检查网络'))
        }
      })
    }

    if (!canCompressImage() || isImageCompressed(imagePath)) {
      send(true)
      return
    }

    compressImageForUpload(imagePath, FIELD_PHOTO_COMPRESS_OPTIONS).then(prepared => {
      uploadPath = (prepared && prepared.path) || imagePath
      if (prepared && prepared.cleanup && uploadPath !== imagePath) {
        cleanupTemp = () => removeTempImage(uploadPath)
      }
      if (sessionVersion !== getSessionVersion()) {
        finishReject(createSessionChangedError())
        return
      }
      send(true)
    })
  })
}
// #endif
