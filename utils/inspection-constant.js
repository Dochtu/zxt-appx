/** 安全检查全流程 —— 码值字典与展示助手（唯一来源） */

import { getSafetyForm } from '@/utils/safety-forms'

/** 取数失败 / 状态未知的展示占位。★ 不要用 0 代替它 */
export const UNAVAILABLE = '--'

/* =====================================================================
 * 表类型 formKey
 * ===================================================================== */

export const FORM_KEY = {
  DAILY: 'daily',
  WEEKLY: 'weekly',
  MONTHLY: 'monthly'
}

/** 界面上的表类型筛选项（顺序即展示顺序） */
export const FORM_KEY_TABS = [
  { key: FORM_KEY.DAILY, label: '日检表' },
  { key: FORM_KEY.WEEKLY, label: '周巡表' },
  { key: FORM_KEY.MONTHLY, label: '月调度表' }
]

/**
 * 提交即生效的表类型 —— 提交成功那一刻状态就是「已确认」，不经上级签字。
 * <p>
 * · 日检表（2026-10-26 业务决定）：安全员交表是"当天查了什么、处置到哪一步"的如实记录，
 *   安全总监的签字确认只增加了等待，没有增加信息 —— 故去掉这一环。
 * · 周巡表（2026-10-28 业务决定）：与日检表取同一口径。周巡表的内容来源是**已被逐份确认过的
 *   日检表**（一键填充只消费 formStatus=2/4），再由安全总监核对后提交；第一责任人的二次签字
 *   不增加新信息，只增加一周的等待 —— 故一并去掉。
 * ★ 至此三张表都不再进入上级确认环节；`needsUpperConfirm` 仍保留判定结构，
 *   将来若恢复某张表的确认链，只需把它从本表移出。
 */
export const SUBMIT_CONFIRMED_FORM_KEYS = [FORM_KEY.DAILY, FORM_KEY.WEEKLY]

/**
 * 不进入「待上级确认」环节的表类型。
 * <p>
 * · 日检表 / 周巡表：提交即生效（见 {@link SUBMIT_CONFIRMED_FORM_KEYS}）；
 * · 月调度表：提交即终态，链顶无上级。
 */
export const NO_CONFIRM_FORM_KEYS = [FORM_KEY.MONTHLY].concat(SUBMIT_CONFIRMED_FORM_KEYS)

/**
 * 该表「提交即已确认」（无需任何人再签字）。
 * @param {string} formKey daily | weekly | monthly
 * @returns {boolean}
 */
export function submitsAsConfirmed(formKey) {
  const key = formKey === undefined || formKey === null ? '' : String(formKey).trim()
  if (!key) return false
  return SUBMIT_CONFIRMED_FORM_KEYS.indexOf(key) !== -1
}

/**
 * 该表是否进入「待上级确认」环节。
 * @param {string} formKey daily | weekly | monthly
 * @returns {boolean} true = 提交后需要上级签字确认
 *   ★ 2026-10-28 起三张表都是「提交即确认」，本函数对合法表类型恒为 false。
 *     页面/门禁里十余处仍以它为唯一判据，保留结构而不是删掉 —— 删掉会让
 *     "将来若恢复确认链"重新散落成多份硬编码。
 */
export function needsUpperConfirm(formKey) {
  const key = formKey === undefined || formKey === null ? '' : String(formKey).trim()
  if (!key) return false
  // 认不出的 formKey → false。★ 与文档声明一致：不因为在表外就默认"有环节"——
  //   那会把后端将来新增/拼错的表类型也当成有待确认，用户点进去只剩困惑。
  if (!isValidFormKey(key)) return false
  return NO_CONFIRM_FORM_KEYS.indexOf(key) === -1
}

/** 表类型 → 表名。 */
export function getFormKeyLabel(formKey) {
  const form = getSafetyForm(formKey)
  if (form) return form.name
  return formKey === undefined || formKey === null ? '' : String(formKey)
}

/** 表类型是否合法。后端只认这三个值，传错会被 500 顶回来，前端应提前拦 */
export function isValidFormKey(formKey) {
  const value = formKey === undefined || formKey === null ? '' : String(formKey).trim()
  return value === FORM_KEY.DAILY || value === FORM_KEY.WEEKLY || value === FORM_KEY.MONTHLY
}

/* =====================================================================
 * 表单状态 formStatus
 * ===================================================================== */

export const FORM_STATUS = {
  DRAFT: '0',
  SUBMITTED: '1',
  CONFIRMED: '2',
  REJECTED: '3',
  ARCHIVED: '4'
}

/** 状态元信息。 */
const FORM_STATUS_META = {
  [FORM_STATUS.DRAFT]: { name: '草稿', editable: true, pending: false, todo: false, tone: 'muted' },
  [FORM_STATUS.SUBMITTED]: { name: '未确认', editable: false, pending: true, todo: true, tone: 'info' },
  [FORM_STATUS.CONFIRMED]: { name: '已确认', editable: false, pending: false, todo: false, tone: 'success' },
  [FORM_STATUS.REJECTED]: { name: '已驳回', editable: true, pending: false, todo: false, tone: 'danger' },
  [FORM_STATUS.ARCHIVED]: { name: '已归档', editable: false, pending: false, todo: false, tone: 'muted' }
}

/**
 * 归一状态码。
 * @returns {string} 归一后的码值；空值返回 ''；**认不出的值原样返回**（约束 2）
 */
export function normalizeFormStatus(value) {
  if (value === undefined || value === null) return ''
  return String(value).trim()
}

/** 保证界面永远能说出"这是什么"，而不是空白或错认。 */
export function getFormStatusMeta(value) {
  const status = normalizeFormStatus(value)
  const meta = FORM_STATUS_META[status]
  if (meta) return { status, ...meta }
  return {
    status,
    name: status || '未知状态',
    editable: false,
    pending: false,
    todo: false,
    tone: 'muted'
  }
}

/** 状态展示名。 */
export function getFormStatusName(value, serverName) {
  const name = serverName === undefined || serverName === null ? '' : String(serverName).trim()
  if (name) return name
  return getFormStatusMeta(value).name
}

/**
 * 按**表类型**取状态元信息 —— 唯一入口，页面不要自己写 if (formKey === 'daily')。
 * <p>
 * ★ 2026-10-30 起三张表**都没有「提交后上级签字」这一步**：
 *   提交那一刻就是最终态。所以 '1'（后端旧的「未确认」）和 '2'（旧确认链留下的「已确认」）
 *   在界面上一律叫 **「已提交」**。
 *   为什么不再叫「已确认」：这个词会让用户以为有个人签过字、在等谁审核，
 *   而流程上根本不存在这个人（见《三类表提交逻辑分析报告》§十·P0-1）。
 *   pending=false / todo=false 同理 —— 不能让它出现在任何"待办/等待"的口径里。
 * @param {string} formKey daily | weekly | monthly
 * @param {string} value formStatus
 * @returns {Object} 与 {@link getFormStatusMeta} 同构
 */
export function getFormStatusMetaOf(formKey, value) {
  const meta = getFormStatusMeta(value)
  const key = formKey === undefined || formKey === null ? '' : String(formKey).trim()
  // 认不出的表类型不猜，原样返回（约定：未知值必须透出，不能静默折叠）
  if (!isValidFormKey(key)) return meta
  if (meta.status === FORM_STATUS.SUBMITTED || meta.status === FORM_STATUS.CONFIRMED) {
    return { ...meta, name: '已提交', tone: 'success', pending: false, todo: false }
  }
  return meta
}

/** 是否只读（布尔取反，供页面直接绑 readonly） */
export function isFormReadonly(value) {
  return !getFormStatusMeta(value).editable
}

// 隐患处置状态 issueStatus

export {
  ISSUE_STATUS,
  ISSUE_STATUS_OPTIONS,
  ISSUE_STATUS_ALIAS,
  normalizeIssueStatus,
  isIssueClosed,
  getIssueStatusLabel
} from '@/utils/safety-forms'

/* =====================================================================
 * 流转动作（对应 safety_inspection_flow.action）
 * ===================================================================== */

export const FLOW_ACTION = {
  SUBMIT: 'submit',
  CONFIRM: 'confirm',
  REJECT: 'reject',
  ARCHIVE: 'archive'
}

const FLOW_ACTION_META = {
  [FLOW_ACTION.SUBMIT]: { name: '提交', tone: 'info' },
  [FLOW_ACTION.CONFIRM]: { name: '签字确认', tone: 'success' },
  [FLOW_ACTION.REJECT]: { name: '驳回', tone: 'danger' },
  [FLOW_ACTION.ARCHIVE]: { name: '归档', tone: 'muted' }
}

/** 取流转动作元信息；未知动作 name 回退为原值 */
export function getFlowActionMeta(value) {
  const action = value === undefined || value === null ? '' : String(value).trim()
  const meta = FLOW_ACTION_META[action]
  if (meta) return { action, ...meta }
  return { action, name: action || '未知动作', tone: 'muted' }
}

/** 流转动作展示名。同样优先用后端 actionName */
export function getFlowActionName(value, serverName) {
  const action = value === undefined || value === null ? '' : String(value).trim()
  // ★ confirm 固定用本地名：这是「签字确认」，不是「审核」/「已读」。
  //   后端历史数据里的 actionName 可能是「确认」「审核通过」，一律统一到产品口径，
  //   否则同一份流转痕迹里会同时出现两种叫法。
  if (action === FLOW_ACTION.CONFIRM) return FLOW_ACTION_META[action].name
  const name = serverName === undefined || serverName === null ? '' : String(serverName).trim()
  if (name) return name
  return getFlowActionMeta(value).name
}

/* =====================================================================
 * 展示助手（纯格式化，无请求、无状态）
 * ===================================================================== */

/** 等待时长 → 可读文案。 */
export function formatPendingHours(hours) {
  const value = Number(hours)
  if (!Number.isFinite(value) || value < 0) return UNAVAILABLE
  if (value < 1) return '刚刚提交'
  if (value < 24) return `已等待 ${Math.floor(value)} 小时`
  return `已等待 ${Math.floor(value / 24)} 天`
}

/** 时间戳 → 'YYYY-MM-DD HH:mm'。 */
export function formatDateTime(value) {
  if (value === undefined || value === null || String(value).trim() === '') return ''
  const text = String(value).trim().replace('T', ' ')
  if (text.length <= 16) return text
  return text.slice(0, 16)
}

/** 周期区间 → 'YYYY-MM-DD ~ YYYY-MM-DD'；任一端缺失返回 UNAVAILABLE */
export function formatPeriod(start, end) {
  const begin = start === undefined || start === null ? '' : String(start).trim()
  const finish = end === undefined || end === null ? '' : String(end).trim()
  if (!begin && !finish) return UNAVAILABLE
  if (begin && finish) {
    return begin === finish ? begin : `${begin} ~ ${finish}`
  }
  return begin || finish
}
