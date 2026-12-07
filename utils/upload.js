import config from '@/config'
import { getToken, getSessionVersion, createSessionChangedError } from '@/utils/auth'
import {
  refreshAccessToken,
  shouldRefreshOnAuthFail
} from '@/utils/token-refresh'
import errorCode from '@/utils/errorCode'
import { toast, tansParams } from '@/utils/common'
import {
  AUTH_FAIL_MESSAGE,
  AUTH_FAIL,
  handleAuthFailure,
  isAuthFailCode,
  resolveAuthFailReason
} from '@/utils/session'

let timeout = 10000
const baseUrl = config.baseUrl
const clientId = config.clientId

/** 构造上传配置，只在入口做一次；401 重放时复用同一份 URL，避免 query 重复拼接 */
function buildOptions(origin) {
  const cfg = Object.assign({}, origin)
  // header 单独浅拷贝：401 重放会改写 Authorization，不污染调用方传入的对象
  cfg.header = Object.assign({}, origin.header || {})
  cfg.noAuthHeader = (cfg.headers || {}).isToken === false
  cfg.sessionVersion = getSessionVersion()
  if (cfg.params) {
    let url = cfg.url + '?' + tansParams(cfg.params)
    cfg.url = url.slice(0, -1)
  }
  cfg.fullUrl = baseUrl + cfg.url
  return cfg
}

/** 每次实际发出前重算 Authorization：重放时读到的是刷新后的新凭证 */
function applyAuthHeader(cfg) {
  if (cfg.noAuthHeader) return ''
  const token = getToken()
  if (token) {
    cfg.header['clientid'] = clientId
    cfg.header['Authorization'] = 'Bearer ' + token
  } else {
    delete cfg.header['Authorization']
  }
  return token
}

/** 失败提示开关：默认照旧弹 toast；silentFail=true 时把提示权交给调用方 */
function notify(cfg, message) {
  if (cfg.silentFail !== true) toast(message)
}

function handleAuthFail(result, res, cfg, attempt, resolve, reject) {
  const { sentToken, canRefresh, canReplayLatest } = attempt
  // 续期保留同一会话版本，迟到的 401 只能否定发出请求时使用的凭证。
  if (sentToken && sentToken !== getToken()) {
    if (canReplayLatest) {
      runUpload(cfg, canRefresh, false).then(resolve, reject)
    } else {
      reject(createSessionChangedError())
    }
    return
  }

  const reason = resolveAuthFailReason(result || {}, (res && res.header) || {})

  const failNow = (finalReason) => {
    const normalized = AUTH_FAIL_MESSAGE[finalReason] ? finalReason : AUTH_FAIL.EXPIRED
    handleAuthFailure(normalized, { silent: cfg.silent === true })
    const sessionError = new Error(AUTH_FAIL_MESSAGE[normalized])
    sessionError.bizCode = Number(result && result.code) || (res && res.statusCode) || 401
    sessionError.authFailReason = normalized
    reject(sessionError)
  }

  if (!canRefresh || !shouldRefreshOnAuthFail(cfg)) {
    failNow(reason)
    return
  }

  // 与 utils/request.js 一致：刷新失败与重放失败必须分开处理，
  // 否则重放自身的业务错误会被误判为「刷新失败」而清掉登录态。
  refreshAccessToken().then(
    () => {
      runUpload(cfg, false, canReplayLatest).then(resolve, reject)
    },
    (error) => {
      if (cfg.sessionVersion !== getSessionVersion() || (error && error.sessionChanged)) {
        reject(createSessionChangedError())
        return
      }
      if (error && error.networkError && !error.authFailReason) {
        const netError = new Error((error && error.message) || '续期失败，请稍后重试')
        netError.networkError = true
        reject(netError)
        return
      }
      failNow((error && error.authFailReason) || reason)
    }
  )
}

function runUpload(cfg, canRefresh, canReplayLatest = true) {
  if (cfg.sessionVersion !== getSessionVersion()) {
    return Promise.reject(createSessionChangedError())
  }
  const attempt = { sentToken: applyAuthHeader(cfg), canRefresh, canReplayLatest }

  return new Promise((resolve, reject) => {
    uni.uploadFile({
      timeout: cfg.timeout || timeout,
      url: cfg.fullUrl,
      filePath: cfg.filePath,
      name: cfg.name || 'file',
      header: cfg.header,
      formData: cfg.formData,
      success: (res) => {
        if (cfg.sessionVersion !== getSessionVersion()) {
          reject(createSessionChangedError())
          return
        }
        const statusCode = res && res.statusCode
        let result = null
        try {
          result = JSON.parse(res.data)
        } catch (error) {
          // 网关/容器异常时可能返回 HTML 错误页；解析失败不能让 Promise 永久挂起。
          // 这里先留空，若状态码是 401 仍要进入刷新链路。
          result = null
        }

        if (statusCode === 401 || statusCode === 4011) {
          handleAuthFail(result, res, cfg, attempt, resolve, reject)
          return
        }
        // HTTP 失败优先于业务体，网关错误或限流不能被旧的成功字段掩盖。
        if (statusCode < 200 || statusCode >= 300) {
          const message = statusCode === 429 ? '上传繁忙，请稍后重试' : '上传服务暂时不可用，请稍后重试'
          const error = new Error(message)
          error.statusCode = statusCode
          notify(cfg, message)
          reject(error)
          return
        }
        if (!result) {
          notify(cfg, '上传响应解析失败，请稍后重试')
          reject(new Error('上传响应解析失败'))
          return
        }

        const code = result.code || 200
        const msg = errorCode[code] || result.msg || errorCode['default']

        if (code === 200) {
          // ★ config.withMeta=true 时把响应元信息一起交出去（业务体内不含这些东西）。
          //   目前只有「判断后端到底叠没叠水印」需要它（见 api/issue.js#readWatermarkFlag）。
          //   默认仍 resolve(body)，其余上传点不受影响 —— 否则每个调用方都得改一次解构。
          //
          //   ★ 注意 App 端现状：uni.uploadFile 的官方返回类型 UploadFileSuccess
          //     只有 data 与 statusCode，**没有 header**（官方文档 upload-file.html）。
          //     所以 res.header 在这里通常是 undefined，调用方必须能容忍，不能因此报错。
          resolve(cfg.withMeta === true
            ? { body: result, header: res.header, statusCode: statusCode }
            : result)
          return
        }

        // 鉴权失效：与 utils/request.js 共用同一套刷新与清态逻辑（过期 / 顶号 / 账号异常）
        if (isAuthFailCode(code)) {
          handleAuthFail(result, res, cfg, attempt, resolve, reject)
          return
        }
        if (code === 500) {
          notify(cfg, msg)
          // ★ 必须 reject Error：调用方按 `e.message` 取文案，
          //   reject 一个字符串时 e.message 是 undefined → 静默失败（审计 P2-6）。
          const serverError = new Error(msg || '服务器处理失败')
          serverError.bizCode = code
          reject(serverError)
          return
        }
        notify(cfg, msg)
        const bizError = new Error(msg || '上传失败')
        bizError.bizCode = code
        reject(bizError)
      },
      fail: (error) => {
        if (cfg.sessionVersion !== getSessionVersion()) {
          reject(createSessionChangedError())
          return
        }
        let message = error && error.message
        if (message == 'Network Error') {
          message = '后端接口连接异常'
        } else if (message && message.includes('timeout')) {
          message = '系统接口请求超时'
        } else if (message && message.includes('Request failed with status code')) {
          message = '系统接口' + message.substr(message.length - 3) + '异常'
        }
        // ★ 把中文原因写回 error：原先只 toast 改写后的文案，reject 出去的
        //   error.message 仍是 "uploadFile:fail timeout" 这类英文，
        //   调用方 catch 里只能再兜一句笼统的「上传失败」。
        if (error && typeof error === 'object') error.message = message
        notify(cfg, message)
        reject(error)
      }
    })
  })
}

export default function upload(origin) {
  return runUpload(buildOptions(origin), true)
}
