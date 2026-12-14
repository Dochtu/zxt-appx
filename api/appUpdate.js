import request from '@/utils/request'
import config from '@/config'

/**
 * 查询后端最新 App 版本信息（免登录鉴权）。
 * @param {Object} [params]
 * @param {string} [params.platform] 运行平台标识（android）
 * @param {string} [params.versionName] 当前安装包版本名
 * @param {string} [params.versionCode] 当前安装包构建号
 * @param {Object} [options]
 * @param {boolean} [options.silent=true] 是否静默请求错误
 */
export function fetchLatestAppVersion(params = {}, options = {}) {
  const updateCfg = (config && config.appUpdate) || {}
  const checkPath = updateCfg.checkPath || '/system/app/version/latest'
  const timeout = typeof updateCfg.timeout === 'number' && updateCfg.timeout > 0
    ? updateCfg.timeout
    : 8000

  return request({
    url: checkPath,
    method: 'get',
    params,
    headers: {
      isToken: false
    },
    header: {
      clientid: config.clientId
    },
    timeout,
    silent: options.silent !== false
  })
}
