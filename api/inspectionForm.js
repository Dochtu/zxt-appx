/** 安全检查全流程 —— 检查表接口（11 个） */

import request from '@/utils/request'

const BASE = '/inspectionForm'

/** 信封 A 适配：{ code, msg, data } → data。 */
function unwrap(res) {
  if (res === null || res === undefined) return res
  if (typeof res === 'object' && res.data !== undefined) return res.data
  return res
}

/**
 * 信封 B 适配：{ code, msg, rows, total } → { rows, total }。
 * @returns {{ rows: Array, total: number|null }}
 */
function unwrapPage(res) {
  const body = res === null || res === undefined ? {} : res

  // ★ 后端「本周期没有任何检查表记录」的真实返回是 { code:200, msg:'查询成功', data:null }
  //   —— 已用真实账号验证：/my、/todo、/subordinate 在无数据时一律如此（9 种
  //   formKey×submitRoleKey 组合全为 null）。
  //   这是**正常空结果**，必须等同于 { rows: [], total: null }。
  //   原来把它当契约违约抛错，后果是：安全工作台把「本周期待填写」显示成「状态未知」，
  //   待我确认 / 我方记录 / 下级汇总把「暂无记录」显示成加载失败。这是迁移后才暴露的口径差异。
  if (body && typeof body === 'object'
      && Object.prototype.hasOwnProperty.call(body, 'data')
      && body.data === null) {
    return { rows: [], total: null }
  }

  const rows = Array.isArray(body.rows)
    ? body.rows
    : (body.data && Array.isArray(body.data.rows) ? body.data.rows : [])

  // 除明确的 data:null 空结果外，列表必须携带数组；畸形数据不能伪装成暂无记录。
  const hasRowsField = Array.isArray(body.rows) || (body.data && Array.isArray(body.data.rows))
  if (!hasRowsField) {
    throw new Error('[inspectionForm] 列表返回体缺少 rows 字段：' + JSON.stringify(body).slice(0, 200))
  }

  let total = null
  const candidates = [body.total, body.data && body.data.total, body.count]
  for (let i = 0; i < candidates.length; i += 1) {
    const value = candidates[i]
    if (value === undefined || value === null || value === '') continue
    const parsed = Number(value)
    if (Number.isFinite(parsed)) {
      total = parsed
      break
    }
  }

  return { rows, total }
}

/** 静默开关：silent=true 时不弹全局错误提示，由调用方自行展示错误态 */
function silentOf(options) {
  return !!(options && options.silent === true)
}

/** 乐观锁冲突的错误码白名单。 */
const VERSION_CONFLICT_CODES = [409, 40901]

/**
 * 该错误是否为「记录已被他人更新」的乐观锁冲突。
 * @param {Error|Object} error utils/request.js reject 出来的错误对象
 * @returns {boolean}
 */
export function isFormWriteConflict(error) {
  if (!error) return false
  if (Number(error.statusCode) === 409) return true
  if (VERSION_CONFLICT_CODES.indexOf(Number(error.bizCode)) !== -1) return true
  const message = String(error.message || '')
  return message.indexOf('version') !== -1 || message.indexOf('刷新记录') !== -1
}

/* =====================================================================
 * 1. 保存草稿
 * ===================================================================== */

/**
 * 保存草稿（formId 有值 = 更新，无值 = 新建）。
 * @param {Object} data { formId, submitRoleKey, contentJson, formId?, taskId?, version? }
 * @returns {Promise<{ formId: string, formStatus: string }>}
 */
export function saveInspectionForm(data = {}) {
  return request({
    url: `${BASE}/save`,
    method: 'post',
    data
  }).then(unwrap)
}

/* =====================================================================
 * 2. 提交并流转
 * ===================================================================== */

/**
 * 提交并流转（formId 可空，空 = 直接提交，后端先落库再流转）。
 * @param {Object} data { formId?, formKey, submitRoleKey, contentJson, signatureImage?, taskId?, version?, clientSubmissionId? }
 */
export function submitInspectionForm(data = {}) {
  return request({
    url: `${BASE}/submit`,
    method: 'post',
    data
  }).then(unwrap)
}

/* =====================================================================
 * 3. 我的表单（信封 B）
 * ===================================================================== */

/**
 * 我的表单。
 * @param {Object} params { formKey?, submitRoleKey?, beginTime?, endTime?, pageNum?, pageSize? }
 * @param {Object} [options] { silent }
 * @returns {Promise<{ rows: Array, total: number|null }>}
 */
export function getMyInspectionForm(params = {}, options = {}) {
  return request({
    url: `${BASE}/my`,
    method: 'get',
    params,
    silent: silentOf(options)
  }).then(unwrapPage)
}

/** 信封 C 适配（数组接口）：{ code, msg, data: [...] } / { rows } / null → 数组。 */
function unwrapList(res) {
  if (res === null || res === undefined) return []
  if (Array.isArray(res)) return res
  if (typeof res !== 'object') return []
  if (res.data === null) return []
  if (Array.isArray(res.data)) return res.data
  if (Array.isArray(res.rows)) return res.rows
  if (res.data && typeof res.data === 'object') {
    if (Array.isArray(res.data.rows)) return res.data.rows
    if (Array.isArray(res.data.list)) return res.data.list
  }
  return []
}

/**
 * 我的**直接下级**已提交的表单列表。
 * @param {Object} params { formKey, beginTime, endTime, submitUserName?, pageNum?, pageSize? }
 * @param {Object} [options] { silent }
 * @returns {Promise<{ rows: Array, total: number|null }>}
 */
export function getSubordinateInspectionForms(params = {}, options = {}) {
  return request({
    url: `${BASE}/subordinate`,
    method: 'get',
    params,
    silent: silentOf(options)
  }).then(unwrapPage)
}

/**
 * 我的下级提交人名单（预留接口，后端未部署时调用方静默降级为从已提交记录提取）。
 * @param {Object} [params] { formKey? }
 * @param {Object} [options] { silent }
 * @returns {Promise<Array<Object>>} 每项建议包含 { userId, userName, roleKey, roleName, deptName }
 */
export function getSubordinateUsers(params = {}, options = {}) {
  return request({
    url: `${BASE}/subordinate/users`,
    method: 'get',
    params,
    silent: silentOf(options)
  }).then(unwrapList)
}

/* =====================================================================
 * 4. 详情
 * ===================================================================== */

/**
 * 表单详情（比列表多一个 contentJson，**表格完整内容**）。
 * @param {string} formId
 * @param {Object} [options] { silent }
 * @returns {Promise<Object>} 与列表行同构 + contentJson + version
 */
export function getInspectionFormDetail(formId, options = {}) {
  const id = formId === undefined || formId === null ? '' : String(formId).trim()
  if (!id) return Promise.reject(new Error('formId 不能为空'))
  return request({
    url: `${BASE}/detail/${encodeURIComponent(id)}`,
    method: 'get',
    silent: silentOf(options)
  }).then(unwrap)
}

/* =====================================================================
 * 5. 待我确认（信封 B）★核心
 * ===================================================================== */

/**
 * 待我确认列表 —— 保留确认环节的表共用的唯一入口。
 * @param {Object} params { pageNum, pageSize }
 * @param {Object} [options] { silent }
 * @returns {Promise<{ rows: Array, total: number|null }>}
 */
export function getInspectionTodo(params = {}, options = {}) {
  return request({
    url: `${BASE}/todo`,
    method: 'get',
    params,
    silent: silentOf(options)
  }).then(unwrapPage)
}

/* =====================================================================
 * 7. 确认（签收 + 签字）★核心
 * ===================================================================== */

/**
 * 确认。会议已明确「点确认 = 签字」，故本接口 = 签收 + 签字 + 状态迁移三合一，**不是"已读"**。
 * @param {Object} data { formId, confirmRoleKey, signatureImage?, remark?, version? }
 */
export function confirmInspectionForm(data = {}) {
  return request({
    url: `${BASE}/confirm`,
    method: 'post',
    data
  }).then(unwrap)
}

/* =====================================================================
 * 8. 驳回
 * ===================================================================== */

/**
 * 驳回。仅 formStatus='1' 的记录可驳回。
 * @param {Object} data { formId, rejectRoleKey, rejectReason, version? }
 * @returns {Promise<{ formId: string, formStatus: string, archiveFileUrl: null }>}
 */
export function rejectInspectionForm(data = {}) {
  return request({
    url: `${BASE}/reject`,
    method: 'post',
    data
  }).then(unwrap)
}

/* =====================================================================
 * 9. 自动汇总 ★核心
 * ===================================================================== */

/**
 * 自动汇总（服务周巡表与月调度表两个环节）。
 * @param {Object} params { formKey, periodStart?, periodEnd?, includeRejected? }
 * @returns {Promise<Object>} 见《契约》§2.9
 */
export function aggregateInspectionForm(params = {}) {
  return request({
    url: `${BASE}/aggregate`,
    method: 'get',
    params
  }).then(unwrap)
}

/* =====================================================================
 * 10. 流转痕迹
 * ===================================================================== */

/**
 * 流转痕迹。**data 是数组**（不是对象），这也是唯一一个返回值是数组的接口。
 * @param {string} formId
 * @param {Object} [options] { silent }
 * @returns {Promise<Array<Object>>} 每项 { action, actionName, roleKey, roleName, userName, time, remark }
 */
export function getInspectionFlowLog(formId, options = {}) {
  const id = formId === undefined || formId === null ? '' : String(formId).trim()
  if (!id) return Promise.reject(new Error('formId 不能为空'))
  return request({
    url: `${BASE}/flowLog/${encodeURIComponent(id)}`,
    method: 'get',
    silent: silentOf(options)
  }).then(res => {
    const data = unwrap(res)
    return Array.isArray(data) ? data : []
  })
}

/* =====================================================================
 * 11. 删除我的表单（单条 / 批量）
 * ===================================================================== */

/**
 * 删除检查表记录（单条传一个 id，批量传数组）。
 * @param {string|Array<string>} formIds 单条 id 或 id 数组
 * @param {Object} [options] { silent } —— 批量删除建议 silent:true，由页面统一提示一次
 * @returns {Promise<Object|null>} 后端 data（可能为 null）
 */
export function removeInspectionForm(formIds, options = {}) {
  const ids = (Array.isArray(formIds) ? formIds : [formIds])
    .map(id => (id === undefined || id === null ? '' : String(id).trim()))
    .filter(Boolean)

  // 空集合直接拒绝：发一个 /remove/ 的空路径请求，后端只会回 404，
  // 错误信息离病因太远（与 detail / flowLog 的入参校验同一处理方式）。
  if (!ids.length) return Promise.reject(new Error('formId 不能为空'))

  return request({
    url: `${BASE}/remove/${ids.map(encodeURIComponent).join(',')}`,
    method: 'delete',
    silent: silentOf(options)
  }).then(unwrap)
}

