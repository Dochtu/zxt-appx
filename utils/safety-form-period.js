
import { isSafetyFormBlank } from '@/utils/safety-forms'

/** 周期标记存储键前缀：带版本号，将来换存储结构可以直接换前缀，不必写迁移 */
export const PERIOD_MARKER_PREFIX = 'safety-form-period:v1:'

/** 表类型 → 周期粒度（没登记的表 = 不按周期刷新） */
export const PERIOD_KIND = {
  daily: 'day',
  weekly: 'week',
  monthly: 'month'
}

/** 该表是否按周期刷新 */
export function hasPeriod(formKey) {
  return !!PERIOD_KIND[String(formKey || '')]
}

const pad = value => String(value).padStart(2, '0')

/** 某时刻所属的自然日 YYYY-MM-DD（本地时区） */
export function dayKey(date = new Date()) {
  const current = date instanceof Date ? date : new Date(date)
  if (isNaN(current.getTime())) return dayKey(new Date())
  return `${current.getFullYear()}-${pad(current.getMonth() + 1)}-${pad(current.getDate())}`
}

/** 某时刻所属自然周的**周一**（YYYY-MM-DD）—— 周键用它，比 "2026-W42" 更可读、也不依赖 ISO 周编号 */
export function weekKey(date = new Date()) {
  const current = date instanceof Date ? date : new Date(date)
  const safe = isNaN(current.getTime()) ? new Date() : current
  // getDay(): 0=周日 … 6=周六；把周日折算成"上一周的周一"（即减 6 天）
  const offset = (safe.getDay() + 6) % 7
  const monday = new Date(safe.getFullYear(), safe.getMonth(), safe.getDate() - offset)
  return dayKey(monday)
}

/** 某时刻所属自然月 YYYY-MM */
export function monthKey(date = new Date()) {
  const current = date instanceof Date ? date : new Date(date)
  const safe = isNaN(current.getTime()) ? new Date() : current
  return `${safe.getFullYear()}-${pad(safe.getMonth() + 1)}`
}

/**
 * 当前周期键。未知表类型返回 ''（调用方据此跳过所有周期逻辑，而不是猜一个）。
 * @returns {string} daily → YYYY-MM-DD ｜ weekly → 周一 YYYY-MM-DD ｜ monthly → YYYY-MM
 */
export function periodKey(formKey, date = new Date()) {
  switch (PERIOD_KIND[String(formKey || '')]) {
    case 'day': return dayKey(date)
    case 'week': return weekKey(date)
    case 'month': return monthKey(date)
    default: return ''
  }
}

/** 周期给人看的名字（toast / 提示用），取不到给空串 */
export function periodLabel(formKey, date = new Date()) {
  const kind = PERIOD_KIND[String(formKey || '')]
  if (kind === 'day') return '今日'
  if (kind === 'week') return '本周'
  if (kind === 'month') return '本月'
  return ''
}

/**
 * 周期区间的一句话写法（页首概览卡用）。
 * <p>
 * 与 {@link periodRange} 同源，只做展示格式化，不另算窗口：
 * 日 → `今日 10 月 30 日`；周 → `本周 10.27 – 11.02`；月 → `本月 2026 年 10 月`。
 * ★ 未知表类型返回 ''（调用方据此不渲染这一行，而不是显示一个空壳）。
 * @param {string} formKey daily | weekly | monthly
 * @param {Date} [date]
 * @returns {string}
 */
export function periodRangeText(formKey, date = new Date()) {
  const range = periodRange(formKey, date)
  if (!range) return ''
  const kind = PERIOD_KIND[String(formKey || '')]
  const [sy, sm, sd] = range.startDate.split('-')
  const [, em, ed] = range.endDate.split('-')
  // 日：去掉前导零，读起来更像人话（10 月 07 日 → 10 月 7 日）
  if (kind === 'day') return `今日 ${Number(sm)} 月 ${Number(sd)} 日`
  // 周 / 月：保留前导零，`10.07 – 10.13` 比 `10.7 – 10.13` 对齐更好
  if (kind === 'week') return `本周 ${sm}.${sd} – ${em}.${ed}`
  if (kind === 'month') return `本月 ${sy} 年 ${Number(sm)} 月`
  return ''
}

/**
 * 某张表**当前周期**的时间窗（提交前查重、状态探针、hydrate 共用同一口径）。
 *
 * 为什么不能各自算：日检按天、周巡按周、月调度按月，三处若各写一份，
 * 「本周」在一处是周一到周日、在另一处是本日前后三天，查重就会时灵时不灵。
 *
 * @param {string} formKey daily | weekly | monthly
 * @param {Date} [date] 以哪一天为"当前"（便于单测）
 * @returns {{ startDate: string, endDate: string, beginTime: string, endTime: string }|null}
 *   未知表类型返回 null（调用方据此跳过期逻辑，而不是猜一个窗口）
 */
export function periodRange(formKey, date = new Date()) {
  const key = periodKey(formKey, date)
  if (!key) return null

  const kind = PERIOD_KIND[String(formKey || '')]

  if (kind === 'month') {
    const [year, month] = key.split('-')
    const startDate = `${key}-01`
    const last = new Date(Number(year), Number(month), 0)
    const endDate = isNaN(last.getTime()) ? startDate : dayKey(last)
    return { startDate, endDate, beginTime: `${startDate} 00:00:00`, endTime: `${endDate} 23:59:59` }
  }

  if (kind === 'week') {
    const startDate = key
    const base = new Date(`${startDate}T00:00:00`)
    const endDate = isNaN(base.getTime())
      ? startDate
      : dayKey(new Date(base.getFullYear(), base.getMonth(), base.getDate() + 6))
    return { startDate, endDate, beginTime: `${startDate} 00:00:00`, endTime: `${endDate} 23:59:59` }
  }

  return { startDate: key, endDate: key, beginTime: `${key} 00:00:00`, endTime: `${key} 23:59:59` }
}

function markerKey(formKey, roleKey) {
  const form = String(formKey || '').trim()
  const role = String(roleKey || '').trim()
  return form && role ? `${PERIOD_MARKER_PREFIX}${role}:${form}` : ''
}

/** 读「该角色这张表上一次属于哪个周期」（'' = 没记过） */
export function readPeriodMarker(formKey, roleKey) {
  const key = markerKey(formKey, roleKey)
  if (!key) return ''
  try {
    const value = uni.getStorageSync(key)
    return typeof value === 'string' ? value.trim() : ''
  } catch (error) {
    console.warn('[safety-form-period] 读取周期标记失败:', error)
    return ''
  }
}

/** 写周期标记（跨周期重建后调用；失败不阻断填写，只影响下次判断） */
export function writePeriodMarker(formKey, roleKey, period = periodKey(formKey)) {
  const key = markerKey(formKey, roleKey)
  if (!key) return false
  try {
    uni.setStorageSync(key, String(period || ''))
    return true
  } catch (error) {
    console.warn('[safety-form-period] 写入周期标记失败:', error)
    return false
  }
}

/** 「当天」的时间窗（供 GET /issue/published/list 的 beginTime / endTime）。 */
export function dayRange(day = dayKey()) {
  const target = String(day || dayKey())
  return { beginTime: `${target} 00:00:00`, endTime: `${target} 23:59:59` }
}

/** 这份模型是否"什么都没填"（跨周期时用它判断要不要提示"内容已清空"） */
export function isFormModelBlank(model) {
  if (!model) return true
  return isSafetyFormBlank(model)
}

/**
 * 新周期的**预填**（只填空白字段，绝不覆盖用户已填的内容）。
 * @param {string} formKey daily | weekly | monthly
 * @param {Object} model   就地修改
 * @param {Date}   [date]  以哪一天为"当前"（便于单测）
 * @returns {boolean} 是否发生了写入
 */
export function prefillPeriod(formKey, model, date = new Date()) {
  if (!model || typeof model !== 'object') return false
  const current = date instanceof Date ? date : new Date(date)
  const safe = isNaN(current.getTime()) ? new Date() : current
  let changed = false

  if (formKey === 'weekly') {
    // 起始日：用户填过就用用户的，没填用本周一
    const start = text(model.reportStart) || weekKey(safe)
    if (!text(model.reportStart)) {
      model.reportStart = start
      changed = true
    }
    // 结束日 = 起始日 + 6 天（**跟着起始日走**，不要硬塞本周日）：
    // 用户若已手改起始日为上周一，结束日却给本周日，周期就变成 13 天的怪窗口。
    if (!text(model.reportEnd)) {
      const base = new Date(`${start}T00:00:00`)
      const end = isNaN(base.getTime())
        ? null
        : new Date(base.getFullYear(), base.getMonth(), base.getDate() + 6)
      model.reportEnd = end ? dayKey(end) : dayKey(safe)
      changed = true
    }
    return changed
  }

  if (formKey === 'monthly') {
    if (!text(model.meetingName)) {
      // 与 schema 里该字段的 placeholder / exportBlank 保持同一句式
      model.meetingName = `${safe.getFullYear()} 年 ${safe.getMonth() + 1} 月学校安全专题调度会议`
      changed = true
    }
    return changed
  }

  return false
}

function text(value) {
  return value === undefined || value === null ? '' : String(value).trim()
}
