import { getSessionVersion } from '@/utils/auth'
/** 统一「任务统计（消息栏计数）」的数据来源与口径（单入口）。 */

import { getIssueStatistics, getMyTaskList } from '@/api/issue'
// ★ 只为拿「角色 key 归一化」这一个纯函数。依赖方向是单向的：
//   safety-role.js 不引用本文件，不会形成循环。
//   栏位可见性（谁能看到「待审核」）必须与角色体系同源，不能在这里另抄一份角色名。
import { normalizeRole } from '@/utils/safety-role'

/** 首页数据卡片 → 任务列表页 的跳转契约（pages/index.vue#applyPendingTarget 消费）。 */
export const WORK_TAB_TARGET_KEY = 'work_task_target'
export const WORK_PAGE_URL = '/pages/index'

/** 时间筛选透传的字段（与工作台 buildTimeFilterParams 输出保持一致） */
const TIME_FILTER_KEYS = ['startDate', 'endDate', 'beginTime', 'endTime']

/** 计数展示上限：超过这个数一律显示「99+」。 */
export const COUNT_DISPLAY_MAX = 99

/**
 * 计数 → 展示文本（首页状态栏与任务中心共用这一份规则）。
 *
 * 为什么要封顶：四个栏位等分屏宽（750rpx 下每栏约 165rpx），
 * 数字每多一位，药丸就宽 11rpx。4 位数时栏位已几乎贴边，
 * 而三位数以上的绝对值对「该不该现在处理」没有任何增量信息，
 * 所以统一按 99+ 收敛，既保住栏位宽度也保住可读性。
 *
 * @param {*} value 计数
 * @param {string} [fallback] 取不到数时的占位（默认空串，调用方自行决定显示什么）
 * @returns {string} '0'~'99' / '99+' / fallback
 */
export function formatCountText(value, fallback = '') {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return fallback
  return value > COUNT_DISPLAY_MAX ? `${COUNT_DISPLAY_MAX}+` : String(value)
}

function capitalize(value) {
  return value.charAt(0).toUpperCase() + value.slice(1)
}

function pickStatsSource(res) {
  // 兼容 RuoYi 常见三种包裹：{ data:{mine,...} } / { data:{ data:{...} } } / 裸对象
  const candidates = [
    res && res.data,
    res && res.data && res.data.data,
    res
  ]

  return candidates.find(item => (
    item &&
    (
      item.mine ||
      item.published ||
      item.responsible ||
      item['mine.total'] !== undefined ||
      item['published.total'] ||
      item['responsible.total']
    )
  )) || {}
}

function readStatValue(source, group, key) {
  const grouped = source[group]
  if (grouped && grouped[key] !== undefined && grouped[key] !== null) {
    return grouped[key]
  }

  const directKeys = [
    `${group}.${key}`,
    `${group}_${key}`,
    `${group}${capitalize(key)}`
  ]

  const matchedKey = directKeys.find(item => source[item] !== undefined && source[item] !== null)
  return matchedKey ? source[matchedKey] : null
}

function toStatNumber(value) {
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

/**
 * 读一个分项计数。
 * ★ 取不到时返回 null（不再兜 0）：分项缺失与「确实是 0」必须能分开，
 *   否则下面的 deriveCompleted 会把「已完成」反推成 total（见该函数注释）。
 */
function readCount(source, group, key) {
  return toStatNumber(readStatValue(source, group, key))
}

function readTotal(source, group) {
  return toStatNumber(readStatValue(source, group, 'total'))
}

/** 由 total 反推「已完成」：total − 该分组已知的其它状态之和。 */
function deriveCompleted(counts, total) {
  if (total === null) return null
  // ★ 任一分项未知就不能反推：未知被当成 0 时，completed = total − 0 = total，
  //   界面会显示「已完成 = 全部、未处理 0」，与列表里真实存在的未处理条目直接矛盾。
  if (Object.keys(counts).some(key => counts[key] === null || counts[key] === undefined)) return null
  const used = Object.keys(counts).reduce((sum, key) => sum + counts[key], 0)
  return Math.max(0, total - used)
}

/** 按优先级取第一个「有值」的已完成数；全部不可得时返回 null（未知，交给展示层显示 --）。 */
function pickCompleted({ authoritative, direct, derived }) {
  const candidates = [authoritative, direct, derived]
  for (const value of candidates) {
    const number = toStatNumber(value)
    if (number !== null) return number
  }
  return null
}

// ---- 「已完成」权威取数 ----
// 只取 total，不需要任何行数据 → pageSize=1 即可，单次代价极小。
const COMPLETED_LIST_PAGE_SIZE = 1

/** 从列表接口响应里读 total（RuoYi 常见包裹：顶层 total / data.total / data.count）。 */
function readListTotal(res) {
  const data = res && res.data
  const candidates = [
    res && res.total,
    data && data.total,
    data && data.count
  ]
  const matched = candidates.find(item => item !== undefined && item !== null && item !== '')
  return toStatNumber(matched)
}

/**
 * 「已完成」的权威条数：直接问**该栏列表自己的接口**要 total。
 * @param {Object} [params] 时间筛选（与统计请求完全同参 → 两处同一时间口径）
 * @returns {Promise<{mine:(number|null)}>}
 */
export async function getCompletedCounts(params = {}) {
  const query = {
    ...normalizeFilterParams(params),
    pageNum: 1,
    pageSize: COMPLETED_LIST_PAGE_SIZE
  }

  // 用 Promise.resolve().then(thunk) 包裹：即使 api 层缺失/同步抛错也只影响该项，
  // 绝不冒泡成一次未捕获拒绝。
  const mine = await Promise.resolve()
    .then(() => getMyTaskList('completed', { ...query }))
    .then(readListTotal)
    .catch(() => null)

  return { mine }
}

/**
 * 把权威「已完成」条数并入统计结果（用于统计接口失败但仍需给出已完成的场景）。
 */
function withCompleted(stats, completedCounts) {
  const source = completedCounts && typeof completedCounts === 'object' ? completedCounts : {}
  const mine = toStatNumber(source.mine)
  if (mine !== null && stats && stats.mine) stats.mine.completed = mine
  return stats
}

/** 空统计（单组 mine）。用于「确实没有数据」的确定结论，不代表取数失败。 */
export function createEmptyTaskStats() {
  return {
    mine: {
      unprocessed: 0,
      pending: 0,
      completed: 0,
      overdue: 0,
      total: 0
    }
  }
}

/**
 * 未知统计（取数失败）。
 * ★ 与 createEmptyTaskStats 的区别是**全部为 null**：页面据此显示 `--`。
 *   旧实现失败时回落到全 0，于是「接口挂了」在界面上表现为「今天没有待办」。
 */
export function createUnknownTaskStats() {
  return {
    mine: {
      unprocessed: null,
      pending: null,
      completed: null,
      overdue: null,
      total: null
    },
    failed: true
  }
}

/**
 * 从统计载荷里读出「mine」四个数（新契约优先，旧双分组仅作过渡兼容）。
 * @param {Object} source pickStatsSource 的结果
 * @returns {{unprocessed:number, pending:number, overdue:number, completedDirect:(number|null), total:(number|null)}}
 */
function readMineGroup(source) {
  const hasMine = Boolean(source && (source.mine || source['mine.total'] !== undefined))

  if (hasMine) {
    return {
      unprocessed: readCount(source, 'mine', 'unprocessed'),
      pending: readCount(source, 'mine', 'pending'),
      overdue: readCount(source, 'mine', 'overdue'),
      completedDirect: readStatValue(source, 'mine', 'completed'),
      total: readTotal(source, 'mine')
    }
  }

  const readOne = (group, key) => toStatNumber(readStatValue(source, group, key))
  const add = (a, b) => (a === null && b === null ? null : (a || 0) + (b || 0))

  return {
    unprocessed: add(readOne('published', 'unprocessed'), readOne('responsible', 'unfinished')),
    pending: add(readOne('published', 'pending'), readOne('responsible', 'pending')),
    overdue: add(readOne('published', 'overdue'), readOne('responsible', 'overdue')),
    completedDirect: add(readOne('published', 'completed'), readOne('responsible', 'completed')),
    total: null
  }
}

/**
 * 唯一的任务统计归一口径（首页栏位与任务中心状态子栏共用）。
 * @param {Object} res getIssueStatistics 的原始响应
 * @param {{mine?:number|null}} [completedCounts]
 * @returns {{mine:{unprocessed:number,pending:number,completed:number,overdue:number,total:number}}}
 */
export function normalizeTaskStats(res, completedCounts) {
  const source = pickStatsSource(res)
  const completedSource = completedCounts && typeof completedCounts === 'object' ? completedCounts : {}
  const group = readMineGroup(source)

  // 反推只用「非完成状态之和」，completed 不参与
  const counts = {
    unprocessed: group.unprocessed,
    pending: group.pending,
    overdue: group.overdue
  }

  return {
    mine: {
      ...counts,
      completed: pickCompleted({
        authoritative: completedSource.mine,
        direct: group.completedDirect,
        derived: deriveCompleted(counts, group.total)
      }),
      total: group.total
    }
  }
}

let currentFilter = {}

function normalizeFilterParams(params) {
  const source = params && typeof params === 'object' ? params : {}
  return TIME_FILTER_KEYS.reduce((result, key) => {
    const value = source[key]
    if (value !== undefined && value !== null && value !== '') {
      result[key] = value
    }
    return result
  }, {})
}

export function setTaskStatsFilter(params) {
  currentFilter = normalizeFilterParams(params)
  return { ...currentFilter }
}

export function getTaskStatsFilter() {
  return { ...currentFilter }
}

// ---- 筛选 UI 状态：由 currentFilter 现推，不另存一份----

/** 纯日期形状（YYYY-MM-DD，月/日允许 1~2 位）；日历范围由 normalizeDateOnly 负责校验 */
const DATE_ONLY_PATTERN = /^(\d{4})-(\d{1,2})-(\d{1,2})$/

function pad2(value) {
  return String(value).padStart(2, '0')
}

/**
 * 纯日期归一化。
 * @returns {string} 合法返回归一化后的 'YYYY-MM-DD'，否则返回 ''（绝不返回原始脏串）
 */
export function normalizeDateOnly(value) {
  const matched = String(value == null ? '' : value).trim().match(DATE_ONLY_PATTERN)
  if (!matched) return ''

  const year = Number(matched[1])
  const month = Number(matched[2])
  const day = Number(matched[3])

  // 日历范围校验：月 1~12；日 1~当月实际天数
  // （new Date(year, month, 0) 取"下月第 0 天"= 当月最后一天，天然正确处理闰年）
  if (month < 1 || month > 12) return ''
  const daysInMonth = new Date(year, month, 0).getDate()
  if (day < 1 || day > daysInMonth) return ''

  return `${year}-${pad2(month)}-${pad2(day)}`
}

/**
 * UI 输入 → 请求参数（时间筛选参数的**唯一**构造入口）。
 * @param {{startDate?:string, endDate?:string, isAllTime?:boolean}} ui 筛选 UI 的三元状态
 * @returns {Object} { startDate, endDate, beginTime, endTime } 或 {}
 */
export function buildTimeFilterParams({ startDate = '', endDate = '', isAllTime = true } = {}) {
  if (isAllTime) return {}

  const safeStart = normalizeDateOnly(startDate)
  const safeEnd = normalizeDateOnly(endDate)
  if (!safeStart || !safeEnd) return {}

  // 起止颠倒时自动纠正
  const orderedStart = safeStart <= safeEnd ? safeStart : safeEnd
  const orderedEnd = safeStart <= safeEnd ? safeEnd : safeStart
  return {
    startDate: orderedStart,
    endDate: orderedEnd,
    beginTime: `${orderedStart} 00:00:00`,
    endTime: `${orderedEnd} 23:59:59`
  }
}

/**
 * 从共享筛选反推筛选 UI 状态，供两处筛选 UI 回填。
 * @returns {{startDate:string, endDate:string, isAllTime:boolean}}
 */
export function getTaskFilterUIState() {
  const filter = getTaskStatsFilter()
  const startDate = filter.startDate || ''
  const endDate = filter.endDate || ''
  return {
    startDate,
    endDate,
    isAllTime: !startDate && !endDate
  }
}

function filterKeyOf(params) {
  return TIME_FILTER_KEYS.filter(key => params[key]).map(key => `${key}=${params[key]}`).join('&')
}

// 并发去重：同一筛选下同时发起的调用共享同一次请求（首页 mounted 与 onShow 会并发触发）。
// 不做长时间缓存：任务会因审核/整改随时变化，避免两处读到过期值（一致性优先于省一次请求）。
const inflight = new Map()

/**
 * 任务统计唯一入口。
 * @param {Object} [params] 时间筛选；不传 = 跟随共享筛选（首页用法），传 {} = 明确全量
 * @returns {Promise<Object>} normalizeTaskStats 的结果；请求失败返回全零（不抛出，页面无需兜底）
 */
export async function getTaskStats(params, overviewOnly = false) {
  const sessionVersion = getSessionVersion()
  const effectiveParams = normalizeFilterParams(params === undefined ? currentFilter : params)
  const key = sessionVersion + '|' + filterKeyOf(effectiveParams) + '|' + overviewOnly

  if (inflight.has(key)) return inflight.get(key)

  const promise = getIssueStatistics(effectiveParams).catch(error => {
    console.error('[task-stats] 统计请求失败', error)
    return null
  }).then(async res => {
    // 请求层拒绝旧会话后，不得把这次失败降级为新账号的补查请求。
    if (sessionVersion !== getSessionVersion()) return createUnknownTaskStats()
    const source = pickStatsSource(res)
    const aligned = source.countBasis === 'myList' &&
      ['unprocessed', 'pending', 'completed', 'overdue'].every(status => {
        const value = readCount(source, 'mine', status)
        return Number.isInteger(value) && value >= 0
      })
    const stats = res ? normalizeTaskStats(res) : createUnknownTaskStats()
    if (aligned) return { ...stats, listAligned: true }
    if (overviewOnly) {
      stats.mine.completed = null
      return stats
    }
    const completed = await getCompletedCounts(effectiveParams)
    if (sessionVersion !== getSessionVersion()) return createUnknownTaskStats()
    return withCompleted(stats, completed)
  })

  inflight.set(key, promise)
  promise.then(() => {
    if (inflight.get(key) === promise) inflight.delete(key)
  })
  return promise
}

/** 首页栏位定义表（数值键 ↔ 任务中心状态子栏 的映射）。 */
export const OVERVIEW_CARD_MAP = [
  {
    key: 'unprocessed',
    label: '未处理任务',
    // ★ 计数以本栏列表接口（/issue/my/list?type=unprocessed）的 total 为准，
    //   不读 statistics。
    countFrom: 'list',
    tab: 'task',
    status: 'unprocessed',
    icon: 'info-filled',
    iconColor: '#ee8d39',
    numClass: 'orange-num',
    iconClass: 'orange-icon'
  },
  {
    key: 'pending',
    label: '待审核任务',
    // ★ 旧后端未声明 countBasis=myList 时，/issue/statistics 的待审核数可能与
    //   /issue/my/list?type=pending 漂移（例如 A 审核后 B 的统计仍停留在 1），
    //   与未处理栏统一以本栏列表接口的 total 为准。
    countFrom: 'list',
    tab: 'task',
    status: 'pending',
    icon: 'compose',
    iconColor: '#3d7aec',
    numClass: 'blue-num',
    iconClass: 'blue-icon'
  },
  {
    key: 'completed',
    label: '已完成巡检',
    tab: 'task',
    status: 'completed',
    icon: 'checkbox-filled',
    iconColor: '#44c873',
    numClass: 'green-num',
    iconClass: 'green-icon'
  },
  {
    key: 'overdue',
    label: '超时未办',
    tab: 'task',
    status: 'overdue',
    icon: 'notification',
    iconColor: '#d93b33',
    numClass: 'red-num',
    iconClass: 'red-icon'
  }
]

/** 统计分组的唯一名字（单流后只有一组；键名收口在这里，页面不自己拼） */
export const TASK_STATS_GROUP = 'mine'

/**
 * 某栏「权威计数」的存储键，形如 `mine.unprocessed`。
 * @param {{key:string}} card OVERVIEW_CARD_MAP / buildOverviewCards 的项
 * @returns {string} 无 card 时返回空串
 */
export function countOverrideKeyOf(card) {
  if (!card || !card.key) return ''
  return `${TASK_STATS_GROUP}.${card.key}`
}

/**
 * 各身份在首页**不显示**的任务栏位。
 *
 * ★ 2026-11-17：移除了 `network_inspector: ['pending']`（原网核员、现网格员）。
 *   原因：`pending` 是「待**我审核**的任务」，网格员改版后要「每日按网格巡查」，
 *   也就是会自己发起现场安全检查任务 —— 任务交给负责人办完后由**发起人审核**闭环。
 *   继续隐藏这一栏，他名下待审核的任务就无处可进，卡片会卡在「待审核」永不闭环。
 *   旧口径成立的前提是"网核员只接收任务、从不审核"，该前提已随职责变更失效。
 *
 * 保留空对象而不是删掉整个映射：`getHiddenTaskTabKeys` 与首页消费方都按
 * 「恒返回数组」的契约调用，删掉会多出两处空值判断；将来再有身份需要隐藏时直接加键即可。
 */
export const TASK_TAB_HIDDEN_ROLE_MAP = {}

/**
 * 取某个身份下应当隐藏的首页栏位 key。
 * @param {string} accountRoleKey 当前身份（store.accountRoleKey）；''/未知 → 不隐藏任何栏
 * @returns {Array<string>} 栏位 key 数组；无隐藏项返回 []
 */
export function getHiddenTaskTabKeys(accountRoleKey) {
  const key = normalizeRole(accountRoleKey)
  const hidden = key ? TASK_TAB_HIDDEN_ROLE_MAP[key] : null
  return Array.isArray(hidden) ? hidden.slice() : []
}

/**
 * 由统计结果生成首页栏位数据（值取 `mine` 分组里同名键 → 与列表口径必然相等）。
 * @param {Object} stats getTaskStats / normalizeTaskStats 的结果
 * @param {{ hiddenKeys?: Array<string> }} [options]
 * @returns {Array} 栏位数组（含 status，供列表取数直接使用）
 */
export function buildOverviewCards(stats, options = {}) {
  // ★ 只认 mine 单组：形状不对就整体回落空统计，绝不"试着读 published"——
  //   那样会在后端已切换、前端没跟上时显示一半真一半 0 的数字。
  const source = stats && stats.mine ? stats : createEmptyTaskStats()
  const hiddenKeys = Array.isArray(options.hiddenKeys) ? options.hiddenKeys : []

  return OVERVIEW_CARD_MAP
    .filter(card => hiddenKeys.indexOf(card.key) === -1)
    .map(card => {
      const value = toStatNumber(source.mine[card.key])
      // ★ 保留 null（未知）：展示层（HomeDashboard#tabCountText / 任务中心 countText）
      //   会把它渲染成 `--`。兜成 0 会让「取数失败」看起来像「今天没有待办」。
      return {
        ...card,
        value
      }
    })
}

/** 任务中心一级栏的唯一值（原 published / record 已随单流改造删除） */
export const WORK_TASK_TAB = 'task'

/**
 * 跳转到任务中心对应状态栏：写入 work_task_target（pages/index onShow 消费）后 navigateTo。
 * @param {{tab?:string,status?:string}} target
 * @returns {{tab:string,status?:string}} 实际写入的定位
 */
export function openWorkTaskTab(target = {}) {
  let tab = target.tab || WORK_TASK_TAB
  if (tab !== WORK_TASK_TAB) {
    console.warn(`[task-stats] 旧一级栏「${tab}」已废弃，已归一到「${WORK_TASK_TAB}」`)
    tab = WORK_TASK_TAB
  }
  const status = target.status || ''
  const payload = status ? { tab, status } : { tab }

  uni.setStorageSync(WORK_TAB_TARGET_KEY, payload)
  uni.navigateTo({ url: WORK_PAGE_URL })

  return payload
}
