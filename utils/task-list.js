/** 「任务列表」的唯一数据层：取数 + 归一化 + 分页判定 + 去重（单入口）。 */

import { getChargeList, getMyTaskList, getPublishedList } from '@/api/issue'
// 图片地址解析：全 App 唯一实现（列表 / 详情共用同一套规则，见 utils/image-url.js）
import { resolveImageUrls } from '@/utils/image-url'
// 隐患等级：后端可能只给码值（general / L …），统一转成汉字再渲染
import { hazardLevelDisplay } from '@/utils/safety-forms'
// ★ 只为复用「待办人 ID 字段名」这一份定义（utils/task-detail.js 是纯模块，无反向依赖）。
//   在这里另抄一份字段名，后端改字段时必然漏改一处 → 「去完成」静默消失或全都可点。
import { ASSIGNEE_ID_FIELDS, getTaskAssigneeIds } from '@/utils/task-detail'
import { formatAssigneeNames } from '@/utils/task-assignees'
import { isTaskRead } from '@/utils/task-read'

/** 列表分页大小（首页与任务中心共用；后端对 pageSize 有上限时以返回条数为准） */
export const PAGE_SIZE = 10

/** 排序：**服务端固定** `discover_time DESC`，客户端不再下发排序参数。 */
export const SERVER_SORTS_BY_DISCOVER_TIME_DESC = true

/** 服务端**不认**的时间参数。 */
const UNSUPPORTED_TIME_KEYS = ['startDate', 'endDate']

/** 「我的任务」状态子栏 —— 首页与任务中心**共用这一张表**。 */
export const TASK_STATUS_TABS = [
  { key: 'unprocessed', label: '待处理' },
  { key: 'pending', label: '待审核' },
  { key: 'completed', label: '已完成' },
  { key: 'overdue', label: '超时' }
]

export const TASK_STATUS_MAP = {
  '0': { key: 'unprocessed', text: '待处理' },
  '1': { key: 'pending', text: '待审核' },
  '2': { key: 'completed', text: '已完成' },
  '3': { key: 'overdue', text: '超时' }
}

/** 取数范围 */
export const TASK_RELATION = {
  /** 与我相关（我发起 ∪ 我处理）—— 「我的任务」用这个 */
  MINE: 'mine',
  /** 只看我发起的（台账 / 日检表 / 审核门禁探测） */
  CREATOR: 'creator',
  /** 只看我负责的（待填清单 / 整改记录） */
  ASSIGNEE: 'assignee'
}

/** 旧 scope 值 → 新 relation 值（迁移期兜底，见 resolveRelation 的告警） */
const LEGACY_SCOPE_ALIAS = {
  published: TASK_RELATION.CREATOR,
  record: TASK_RELATION.ASSIGNEE
}

/** 请求范围 → 列表接口。 */
const RELATION_FETCHERS = {
  [TASK_RELATION.MINE]: getMyTaskList,
  [TASK_RELATION.CREATOR]: getPublishedList,
  [TASK_RELATION.ASSIGNEE]: getChargeList
}

/** 归一 relation。 */
function resolveRelation(relation) {
  const value = String(relation == null ? '' : relation).trim()
  if (!value) return TASK_RELATION.MINE
  if (RELATION_FETCHERS[value]) return value

  const aliased = LEGACY_SCOPE_ALIAS[value]
  if (aliased) {
    console.warn(`[task-list] relation「${value}」是旧 scope 写法，已按「${aliased}」处理，请改用 TASK_RELATION`)
    return aliased
  }

  console.warn(`[task-list] 未知 relation「${value}」，已按「${TASK_RELATION.MINE}」处理`)
  return TASK_RELATION.MINE
}

function pad(value) {
  return String(value).padStart(2, '0')
}

function parseDate(value) {
  if (value instanceof Date) {
    return isNaN(value.getTime()) ? new Date() : value
  }
  if (!value) return new Date()

  const text = String(value)
  const matched = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/)
  if (matched) {
    const [, year, month, day, hour = '0', minute = '0', second = '0'] = matched
    return new Date(
      Number(year),
      Number(month) - 1,
      Number(day),
      Number(hour),
      Number(minute),
      Number(second)
    )
  }

  const date = new Date(text.replace(/-/g, '/'))
  return isNaN(date.getTime()) ? new Date() : date
}

function formatDate(date, separator = '-') {
  const currentDate = parseDate(date)
  return [
    currentDate.getFullYear(),
    pad(currentDate.getMonth() + 1),
    pad(currentDate.getDate())
  ].join(separator)
}

/** 统一时间展示格式 YYYY-MM-DD HH:mm:ss；空值 / 非法值返回 ''（不显示假时间） */
export function formatDateTime(value) {
  if (!value) return ''

  const date = parseDate(value)
  if (isNaN(date.getTime())) return ''

  return `${formatDate(date)} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

/** 取第一个「有值」的候选（'' / null / undefined 都算没值），全无则返回 '' */
export function pickValue(...values) {
  return values.find(value => value !== undefined && value !== null && value !== '') || ''
}

export function getDiscoverUserName(task = {}) {
  return pickValue(
    task.discoverUserName,
    task.discoverName,
    task.discoverUser,
    task.discoverByUserName,
    task.createUserName,
    task.creatorName,
    task.userName,
    task.nickName,
    '未知'
  )
}

/**
 * @param {Object} task 原始或已归一化的任务条目
 * @returns {'creator'|'assignee'|'both'|''}
 */
export function getMyRelation(task = {}) {
  const explicit = String(pickValue(task.myRelation, task.relation) || '').trim().toLowerCase()
  if (explicit === 'both' || explicit === 'creator' || explicit === 'assignee') return explicit

  const creatorId = String(pickValue(task.creatorUserId, task.discoverUserId, task.createUserId, task.publishUserId) || '').trim()
  const assigneeIds = getTaskAssigneeIds(task)
  if (!creatorId || assigneeIds.length !== 1) return ''

  // 只比自洽性：唯一待办人且等于发起人时才静态得出 both；多人共办交由带 currentUser 的判定函数处理。
  return creatorId === assigneeIds[0] ? 'both' : ''
}

/**
 * 列表条目提取（兼容 RuoYi 四种包裹）。
 * @returns {Array} 非数组一律返回 []，绝不返回 undefined
 */
export function extractList(res) {
  const data = res && res.data
  if (Array.isArray(data)) return data
  if (Array.isArray(res && res.rows)) return res.rows
  if (data && Array.isArray(data.rows)) return data.rows
  if (data && Array.isArray(data.list)) return data.list
  return []
}

/**
 * 从列表响应里读 total。
 * @returns {number|null}
 */
export function extractTotal(res) {
  const data = res && res.data
  const candidates = [
    res && res.total,
    data && data.total,
    data && data.count
  ]
  const matched = candidates.find(item => item !== undefined && item !== null && item !== '')
  if (matched === undefined) return null

  const number = Number(matched)
  return Number.isFinite(number) ? number : null
}

/**
 * 列表条目的稳定主键。用于追加去重与列表 :key。
 * @returns {string} 无主键返回 ''
 */
export function getTaskKey(task = {}) {
  return task.issueId || task.taskId || ''
}

function toImageArray(value) {
  if (Array.isArray(value)) return value.filter(Boolean)
  if (!value) return []

  const text = String(value).trim()
  if (!text) return []

  if (text.startsWith('[') && text.endsWith(']')) {
    return text
      .slice(1, -1)
      .split(',')
      .map(item => item.trim().replace(/^['"]|['"]$/g, ''))
      .filter(Boolean)
  }

  return text
    .split(',')
    .map(item => item.trim())
    .filter(Boolean)
}

/**
 * 图片地址解析统一走 utils/image-url（唯一实现）。
 *
 * ★ 旧实现是 `${baseUrl}/profile/${url 去掉前导斜杠}`：后端一旦返回本就带 `profile/` 的
 *   标准 RuoYi 地址（`/profile/upload/2026/11/02/a.jpg`，头像接口已实测为此形态），
 *   这里会拼成 `…/profile/profile/upload/…` → 404，表现就是「上传成功、列表里图片全裂」。
 */
function normalizeImages(task) {
  return resolveImageUrls(toImageArray(pickValue(task.imageUrls, task.images, task.image)))
}

/**
 * 「可选布尔」归一：`true/1/'1'/'true'` → true；`false/0/'0'/'false'` → false；
 * 其余（undefined / null / '' / 无法识别）→ **undefined**。
 *
 * ★ 必须区分「后端说 false」与「后端没说」：
 *   · 后端说 false ⇒ 按钮就该消失；
 *   · 后端没说（字段未上线）⇒ 前端要走旧的归属推断，不能当成 false 把入口砍掉。
 *   这是本项目铁律「未知 ≠ 否」在按钮判定上的应用。
 */
function toOptionalBool(value) {
  if (typeof value === 'boolean') return value
  if (value === 1 || value === '1' || String(value).toLowerCase() === 'true') return true
  if (value === 0 || value === '0' || String(value).toLowerCase() === 'false') return false
  return undefined
}

/**
 * 列表条目归一化（**唯一一份**，三个 relation 共用）。
 *
 * ★ 改造前有 published / record 两个版本，唯一实质差异是 `time` 的候选顺序
 *   （record 把 deadlineTime 排最前）。单流之后必须统一：同一条事件在首页与任务中心
 *   显示成两个时间，是用户最先发现、最难解释的那类缺陷。
 *   现在统一取「事件发生时间」：discoverTime → createTime → deadlineTime。
 *   截止时间仍然单独保留在 `deadline` / `deadlineTime` 字段里，超时展示照旧。
 *
 * @param {Object} task 原始条目
 * @param {number} index 在**整个列表**中的序号（追加分页时由调用方给出起始偏移）
 */
export function normalizeTask(task = {}, index = 0) {
  const issueStatus = task.issueStatus == null ? '' : String(task.issueStatus)
  const status = TASK_STATUS_MAP[issueStatus] || { key: 'unprocessed', text: task.statusText || '未知状态' }
  const images = normalizeImages(task)
  const buildingName = pickValue(task.bcName, task.bCName, task.buildingName)
  const checkpointName = pickValue(task.checkpointName, task.pointName)
  const discoverUserName = getDiscoverUserName(task)
  const assigneeUserIds = getTaskAssigneeIds(task)
  const formattedAssignees = formatAssigneeNames(task)

  return {
    ...task,
    no: index + 1,
    taskId: task.taskId || task.issueId,
    issueId: task.issueId || task.taskId,
    issueStatus,
    statusKey: status.key,
    // ★ 后端直出 statusText 时以它为准（业务侧可能改过措辞），否则用统一映射
    statusText: task.statusText || status.text,
    name: discoverUserName,
    role: '',
    discoverUserName,
    discoverUserAvatar: task.discoverUserAvatar || '',
    responsibleUserName: pickValue(formattedAssignees, task.responsibleUserName, task.chargePersonName),
    chargePersonName: pickValue(formattedAssignees, task.chargePersonName) || '',
    issueDesc: task.issueDesc || '',
    description: pickValue(task.description, task.issueDesc, task.issueTitle),
    content: pickValue(task.content, task.issueDesc, task.issueTitle),
    issueCategory: pickValue(task.issueCategoryDesc, task.issueCategory),
    // 以码值为准：字典文案改字序/改措辞时，列表等级列不会跟着漂
    levelText: hazardLevelDisplay(task.issueLevel, task.issueLevelDesc),
    bcName: buildingName,
    buildingName,
    checkpointName,
    pointName: pickValue(task.pointName, checkpointName),
    buildingCheckpointName: pickValue(task.buildingCheckpointName, [buildingName, checkpointName].filter(Boolean).join(' ')),
    images,
    image: images[0] || '',
    time: formatDateTime(pickValue(task.discoverTime, task.createTime, task.deadlineTime)),
    deadlineTime: task.deadlineTime || '',
    deadline: formatDateTime(task.deadlineTime),
    // 归属信息原样透出（页面逐行判定「去完成 / 去审核」要用）
    // ★ creatorUserId 的源列是 discover_user_id（后端实体 discoverUserId），见 getMyRelation 注释
    creatorUserId: pickValue(task.creatorUserId, task.discoverUserId, task.createUserId),
    assigneeUserId: assigneeUserIds[0] || pickValue(...ASSIGNEE_ID_FIELDS.map(field => task[field])),
    assigneeUserIds,
    myRelation: getMyRelation(task),
    // ★ 后端权威的动作标记（契约 §C7 / §B2）：有就透出，页面/判定函数优先读它
    canOperate: toOptionalBool(task.canOperate),
    canVerify: toOptionalBool(task.canVerify),
    isRead: isTaskRead(task)
  }
}

/**
 * 列表查询参数：时间筛选 + 分页，单一构造入口（禁止各页面自行拼参）。
 *
 * ★ 不含排序参数（服务端固定 `discover_time DESC`，见 SERVER_SORTS_BY_DISCOVER_TIME_DESC）。
 * ★ 剔除 `startDate` / `endDate`（服务端只认 `beginTime` / `endTime`）。
 */
export function buildListParams(params = {}, pageNum = 1, pageSize = PAGE_SIZE) {
  const cleaned = { ...params }
  UNSUPPORTED_TIME_KEYS.forEach(key => {
    delete cleaned[key]
  })

  return {
    ...cleaned,
    pageNum,
    pageSize
  }
}

/**
 * 按主键去重后追加。
 * 后端若分页重叠（或忽略 pageNum 反复返回同一页），这里会得到 0 条新增，
 * 配合 resolveHasMore 的终止条件既不会重复显示，也不会无限翻页。
 * @returns {{list:Array, added:number}}
 */
export function appendUniqueTasks(existing = [], incoming = []) {
  const seen = new Set(existing.map(getTaskKey).filter(Boolean))
  const added = incoming.filter(task => {
    const key = getTaskKey(task)
    if (!key) return true          // 无主键的条目无法去重，一律保留（不因缺 ID 丢数据）
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  return { list: existing.concat(added), added: added.length }
}

/**
 * 是否还有下一页的判定（纯函数，便于单测与两处共用）。
 *
 * 优先级（顺序很关键）：
 *   ① 加载更多却一条新数据都没拿到 ⇒ 停止（防后端忽略 pageNum / 分页重叠导致无限翻页）
 *   ② total 已知 ⇒ 以 total 为唯一依据。★ 不能让"本页未满即末页"优先于 total：
 *      后端对 pageSize 有上限（或用自己的默认条数）时，首屏返回条数会小于 PAGE_SIZE，
 *      旧的短页启发式会立刻把 hasMore 置 false → 从此不再发请求。
 *   ③ total 未知（降级）⇒ 只要本页还有数据就先认为还有，交由 ① 与空页自然收敛。
 *      宁可多一次请求，也不提前截断。
 *
 * @param {{ total:(number|null), loadedCount:number, addedCount:number, append:boolean }} args
 * @returns {boolean}
 */
export function resolveHasMore({ total, loadedCount, addedCount, append }) {
  if (append && addedCount === 0) return false
  if (total !== null && total !== undefined) return loadedCount < total
  return addedCount > 0
}

/**
 * 列表取数追踪开关。
 *
 * ★ 排查「同一接口在同一帧被请求多次」时打开：每个列表请求都会打一行带 source 的日志，
 *   能直接看出重复是「同一页面发了多次」还是「多个页面各发一次」。
 *   这类问题靠响应时间戳无法还原（响应可能分批到达），必须在**发起侧**打点。
 *   定位完成后置 false 即可静默，无需删除埋点。
 */
const TRACE_LIST_FETCH = true

/**
 * 拉取一页任务列表（取数 + 提取 + 归一化，单入口）。
 *
 * ★ 首页「我的任务」与任务中心**共用同一份实现**，所以两处的状态键、时间格式、
 *   图片 URL、字段兜底规则**必然一致**。
 *
 * ★ 不吞异常：接口失败直接抛出，由调用方决定降级表现。
 *
 * @param {Object}   args
 * @param {string}   [args.relation]  TASK_RELATION：'mine'（默认）/ 'creator' / 'assignee'
 * @param {string}   args.status      状态子栏键（unprocessed/pending/completed/overdue）
 * @param {Object}   [args.params]    时间筛选参数（startDate/endDate/beginTime/endTime）
 * @param {number}   [args.pageNum]   页码，从 1 开始
 * @param {number}   [args.pageSize]  每页条数
 * @param {number}   [args.startIndex] 本页第一条在**整个列表**里的序号（追加分页时传，
 *                                    用于归一化里的 no 字段；不传按 0 开始）
 * @param {string}   [args.source]    调用方标识（仅用于追踪日志，不参与任何取数逻辑）
 * @param {string}   [args.scope]     已废弃：旧值 published / record 会被映射并告警
 * @returns {Promise<{list:Array, total:(number|null)}>} total 为 null 表示后端未下发总数
 */
export async function fetchTaskPage({
  relation = TASK_RELATION.MINE,
  status = '',
  params = {},
  pageNum = 1,
  pageSize = PAGE_SIZE,
  startIndex = 0,
  source = '',
  scope = ''
} = {}) {
  // scope 只是旧调用方的传参名：给了就以它为准（会被 resolveRelation 映射 + 告警），
  // 没有才用 relation。这样迁移期不会因为某个页面漏改而静默换了取数口径。
  const effectiveRelation = resolveRelation(scope || relation)

  if (TRACE_LIST_FETCH) {
    console.log(
      '[task-list] fetch source=' + (source || 'unknown') +
      ' relation=' + effectiveRelation +
      ' status=' + (status || '-') +
      ' page=' + pageNum + '/' + pageSize +
      ' t=' + Date.now()
    )
  }

  const fetcher = RELATION_FETCHERS[effectiveRelation] || RELATION_FETCHERS[TASK_RELATION.MINE]

  const res = await fetcher(status, buildListParams(params, pageNum, pageSize))
  const sourceList = extractList(res)
  const list = sourceList.map((task, index) => normalizeTask(task, startIndex + index))

  return { list, total: extractTotal(res) }
}

// The deadline filter follows the campus calendar (UTC+8).
export function campusDay(now = Date.now()) {
  return new Date(now + 8 * 3600000).toISOString().slice(0, 10)
}

export function campusDeadline(value) {
  if (!value) return ''
  const raw = String(value).trim()
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(raw)) {
    return raw.replace('T', ' ').slice(0, 16)
  }
  const stamp = typeof value === 'number' ? value : Date.parse(raw)
  if (!Number.isFinite(stamp)) return ''
  return new Date(stamp + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ')
}
