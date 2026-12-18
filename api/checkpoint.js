import request from '@/utils/request'
import { isAuthFailCode } from '@/utils/session'

/**
 * 扫描检查点二维码
 * @param {string|number} checkpointId - 检查点二维码中的 ID
 */
export function scanPointQr(checkpointId, options = {}) {
  return request({
    url: `/checkpoint/scanPointQr/${encodeURIComponent(checkpointId)}`,
    method: 'get',
    ...options
  })
}

/**
 * 查询全部检查点列表
 */
export function getAllCheckpointList() {
  return request({
    url: '/checkpoint/list/all',
    method: 'get'
  })
}

/**
 * 获取可选检查点列表（APP 检查点联想 / 下拉数据源）
 * @param {string|number} scannedCheckpointId 当前扫码的检查点 ID；
 * @param {string} keyword 名称关键字（后端 LIKE 兜底；APP 端主要走本地匹配）
 * @param {object} options 透传给 request 的额外配置；默认 silent:true（见函数内注释）
 */
export function getCheckpointListByScan(scannedCheckpointId, keyword, options = {}) {
  const params = {}
  const scannedId = scannedCheckpointId === undefined || scannedCheckpointId === null
    ? ''
    : String(scannedCheckpointId).trim()
  if (scannedId) {
    params.scannedCheckpointId = scannedId
  }
  if (keyword && keyword.trim()) {
    params.keyword = keyword.trim()
  }
  return request({
    url: '/checkpoint/list/by-scan',
    method: 'get',
    params,
    silent: true,
    ...options
  })
}

/**
 * 检查点候选池降级时的分页容量（一次取回候选池，前端本地匹配）。
 *
 * 2000 是按实测最大院系（化材学院 1197 条）留的余量：一次拿全，避免本地检索被截断。
 * 该值同时被 app-checkpoint-popup 用作「池子是否可能不完整」的判定基准，
 * 调整时必须同步考虑那边的补全逻辑（poolMayBeIncomplete）。
 */
export const CHECKPOINT_POOL_PAGE_SIZE = 2000

/** 分页契约与旧版全量 by-scan 分开，避免老服务忽略 pageNum 而重复第一页。 */
export async function getSelectableCheckpointPage(keyword, pageNum, pageSize) {
  const res = await request({
    url: '/checkpoint/selectable/page',
    method: 'get',
    params: { keyword: keyword.trim(), pageNum, pageSize },
    silent: true
  })
  const body = res && res.data && Array.isArray(res.data.rows) ? res.data : res
  const hasExplicitPageNum = body && body.pageNum !== undefined && body.pageNum !== null && body.pageNum !== ''
  const hasExplicitPageSize = body && body.pageSize !== undefined && body.pageSize !== null && body.pageSize !== ''
  const resolvedPageSize = hasExplicitPageSize ? Number(body.pageSize) : Number(pageSize)
  if (!body || !Array.isArray(body.rows) ||
      (hasExplicitPageNum && Number(body.pageNum) !== pageNum) ||
      !Number.isInteger(resolvedPageSize) || resolvedPageSize <= 0 ||
      body.total == null || !Number.isInteger(Number(body.total)) || Number(body.total) < 0) {
    throw new Error('检查点分页响应异常，请重试')
  }
  return { list: body.rows, hasMore: body.rows.length > 0 && pageNum * resolvedPageSize < Number(body.total) }
}

/** 从任意形态的响应体里取出检查点数组。 */
function pickCheckpointArray(payload) {
  if (Array.isArray(payload)) return payload
  if (!payload || typeof payload !== 'object') return []
  const KEYS = ['rows', 'records', 'list', 'items', 'checkpointList', 'checkpoints']
  for (const key of KEYS) {
    if (Array.isArray(payload[key])) return payload[key]
  }
  if (Array.isArray(payload.data)) return payload.data
  if (payload.data && typeof payload.data === 'object') {
    for (const key of KEYS) {
      if (Array.isArray(payload.data[key])) return payload.data[key]
    }
  }
  return []
}

/**
 * 从响应体里取出**总数**（服务端分页返回的 total）。
 *
 * 用途：精确判断候选池是否被分页截断（`返回条数 < total`）。
 * 拿不到时返回 0 —— 调用方需退回「按容量阈值保守判断」。
 * 只认数字型，字符串形式的 total 也接受（部分网关会把数字序列化成字符串）。
 */
function pickTotal(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return 0
  const readNumber = value => {
    if (typeof value === 'number' && isFinite(value)) return value
    if (typeof value === 'string' && value !== '') {
      const n = Number(value)
      if (isFinite(n)) return n
    }
    return 0
  }
  const KEYS = ['total', 'totalCount', 'totalNum', 'count']
  for (const key of KEYS) {
    const n = readNumber(payload[key])
    if (n > 0) return n
  }
  if (payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data)) {
    for (const key of KEYS) {
      const n = readNumber(payload.data[key])
      if (n > 0) return n
    }
  }
  return 0
}

/** 鉴权类失败不可降级：换接口同样拿不到数据，还会多弹一次会话过期提示 */
export function isCheckpointAccessError(error) {
  const code = error && (error.bizCode || error.statusCode || error.code)
  // 401 = 过期/被顶下线（原因见 body.data.authFailReason），4011 = 独立顶号码，403 = 无权限
  return !!(error && error.sessionChanged) || isAuthFailCode(Number(code)) || Number(code) === 403
}

/**
 * 【降级通道】按登录用户部门范围取检查点（管理端同款分页接口）。
 * @param {object} options 透传给 request 的额外配置；默认 silent:true（见函数内注释）
 */
export function getDeptCheckpointList(options = {}) {
  return request({
    url: '/checkpoint/list',
    method: 'get',
    params: {
      pageNum: 1,
      pageSize: CHECKPOINT_POOL_PAGE_SIZE
    },
    // 静默：降级通道，失败时上层会抛出首个通道的真实错误并在对话框内展示，
    // 这里若再弹一次 Toast 只会造成重复惊扰。
    silent: true,
    ...options
  })
}

/**
 * 获取「可选检查点候选池」——APP 检查点联想 / 下拉的数据源（带降级）。
 *
 * 字段契约：每行**必须**包含 `checkpointId`、`checkpointName`、`bcName`（所属楼宇）、
 * `roomNum`（房间号）。楼宇缺失时前端不做任何猜测或二次补齐——
 * 地址首位留空、按楼宇搜索无结果，属于后端字段缺失，应修数据/接口而非在客户端兜。
 *
 * @param {string|number} scannedCheckpointId 扫码得到的检查点 ID；手动选择时传空
 * @param {string} keyword 名称关键字（服务端兜底用，APP 端主要走本地匹配）
 * @returns {Promise<Array>} 检查点原始对象数组（未归一化）
 */
export function getSelectableCheckpointList(scannedCheckpointId, keyword) {
  return getSelectableCheckpointPool(scannedCheckpointId, keyword).then(pool => pool.list)
}

/**
 * 【候选池 + 总数】同上，但同时返回服务端总数，供调用方**精确判断**是否被分页截断。
 *
 * `total` 为 0 表示响应里没有总数（by-scan 常直接返回数组）——
 * 此时调用方必须退回「按容量阈值保守判断」，不能当成"数据为空"。
 *
 * @returns {Promise<{ list: Array, total: number }>}
 */
export function getSelectableCheckpointPool(scannedCheckpointId, keyword) {
  return getCheckpointListByScan(scannedCheckpointId, keyword)
    .then(res => ({ list: pickCheckpointArray(res), total: pickTotal(res) }))
    .catch(primaryError => {
      const code = Number(primaryError && (primaryError.bizCode || primaryError.statusCode))
      if (code !== 404 && code !== 405) {
        throw primaryError
      }
      return getDeptCheckpointList()
        .then(res => ({ list: pickCheckpointArray(res), total: pickTotal(res) }))
    })
}

/**
 * 【关键词检索通道】按关键字向服务端要检查点（不走本地候选池）。
 *
 * ★ 连写输入的切分由**后端**完成（见《检查点模糊搜索_前端需求》§2）：
 *   `理科软件学院` 这类不带空格、不带「1号」的输入，前端**只 trim、不拆词、不去空格**，
 *   原样作为 keyword 发出，由服务端做切分匹配。前端不做 DP 切分，避免两套算法不一致。
 *   request 层的 tansParams 会对参数值做 encodeURIComponent。
 *
 * ★ 与 getSelectableCheckpointList 的区别：**不做降级**。
 *   降级通道 /checkpoint/list 忽略 keyword，会把全量数据当成"检索结果"返回，
 *   造成"搜什么都有一堆结果"的假象。这里失败就是失败，由调用方静默处理。
 *
 * @param {string} keyword 关键字（单位 / 楼宇 / 房间号 / 名称，可含空格、可连写）
 * @param {string|number} scannedCheckpointId 扫码进入时的检查点 ID；手动选择传空
 * @returns {Promise<{ list: Array, failed: boolean }>}
 *          failed=true 表示请求失败（区别于「服务端确实没有匹配结果」），
 *          供上层按需求文档 §6.1 显示网络问题文案；本函数自身不弹任何提示。
 */
export function searchCheckpointByKeywordWithStatus(keyword, scannedCheckpointId) {
  const kw = keyword === undefined || keyword === null ? '' : String(keyword).trim()
  if (!kw) return Promise.resolve({ list: [], failed: false })
  const scannedId = scannedCheckpointId === undefined || scannedCheckpointId === null
    ? '' : String(scannedCheckpointId).trim()
  return getCheckpointListByScan(scannedId, kw)
    .then(res => ({ list: pickCheckpointArray(res), failed: false }))
    .catch(error => {
      if (isCheckpointAccessError(error)) throw error
      return { list: [], failed: true }
    })
}

/**
 * 同上，只取结果数组（保留旧调用方契约：失败静默返回空数组）。
 * 需要区分「无结果」与「请求失败」的界面请改用 searchCheckpointByKeywordWithStatus。
 */
export function searchCheckpointByKeyword(keyword) {
  return searchCheckpointByKeywordWithStatus(keyword, '').then(result => result.list)
}

/**
 * 查询检查点对应的危险源列表
 * @param {string|number} checkpointId - 检查点 ID
 */
export function getCheckpointDangerSourceList(checkpointId) {
  return request({
    url: '/dangerSource/list/checkpoint-id',
    method: 'get',
    params: {
      checkpointId
    }
  })
}

/**
 * 按检查点查询后台配置的标签项（一级匹配）
 * @param {string|number} checkpointId - 检查点 ID
 */
export function getCheckpointTagItems(checkpointId) {
  return request({
    url: `/checkpoint/tag-items/${encodeURIComponent(checkpointId)}`,
    method: 'get'
  })
}
