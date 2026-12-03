/** 「待巡检（周期巡检）」统计的统一数据层（单入口）。 */

import { getLedgerPointList } from '@/api/ledger'
import { CYCLE_OPTIONS } from '@/utils/point-task-form'

/** 周期巡检页路由（非 tabBar 页，故走 navigateTo；见 openCycleInspection） */
export const CYCLE_INSPECTION_URL = '/pages/cycleInspection/index'

/** 直达指定周期所用的 query 键，由 pages/cycleInspection/index.vue#onLoad 消费 */
export const CYCLE_QUERY_KEY = 'cycle'

/** 工作台「待巡检」口径说明文案（界面常驻小字）。 */
export const POINT_STATS_HINT = '统计各周期当前判定窗口内尚未巡检的检查点'

/** 数值归一：无法解释成有限数字时返回 null（= 取数失败），不静默折成 0 */
function toCount(value) {
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

/** 合法周期 key 清单（与 CYCLE_OPTIONS 同源） */
export const POINT_CYCLE_KEYS = CYCLE_OPTIONS.map(item => item.key)

/** 空统计（初始值 / 全部失败时的兜底）。 */
export function createEmptyPointStats() {
  const stats = { total: null, known: 0, failedKeys: [] }
  POINT_CYCLE_KEYS.forEach(key => {
    stats[key] = null
  })
  return stats
}

/**
 * 从 /ledger/pointList 响应里取出检查点数组。
 * @returns {Array} 非数组一律返回 []，绝不返回 undefined（调用方 .length 安全）
 */
export function normalizePointList(res) {
  const data = res && res.data
  if (Array.isArray(data)) return data
  if (Array.isArray(res && res.rows)) return res.rows
  if (data && Array.isArray(data.rows)) return data.rows
  if (data && Array.isArray(data.list)) return data.list
  return []
}

/**
 * 由「四个周期的条数」构造统计对象。
 * @param {Array<number|null>} counts 与 CYCLE_OPTIONS 同序；null = 该周期取数失败
 * @returns {{ total: (number|null), known: number, failedKeys: string[], daily, weekly, monthly, quarterly }}
 */
export function buildPointStats(counts) {
  const list = Array.isArray(counts) ? counts : []
  const stats = { total: null, known: 0, failedKeys: [] }
  let sum = 0
  let known = 0

  CYCLE_OPTIONS.forEach((option, index) => {
    const count = toCount(list[index])
    if (count === null) {
      stats[option.key] = null
      stats.failedKeys.push(option.key)
      return
    }
    stats[option.key] = count
    sum += count
    known += 1
  })

  stats.known = known
  // 一个都没取到 → 总数同样未知（null），而不是 0
  stats.total = known === 0 ? null : sum
  return stats
}

/**
 * 由统计对象生成「分周期展示项」（组件直接 v-for，不再自行推文案）。
 * @param {Object} stats getPointStats / buildPointStats 的结果
 * @returns {Array<{key,level,name,count,failed,active,badge}>}
 */
export function buildPointCycleItems(stats) {
  const source = stats && typeof stats === 'object' ? stats : {}
  return CYCLE_OPTIONS.map(option => {
    const count = toCount(source[option.key])
    const failed = count === null
    return {
      key: option.key,
      level: option.level,
      name: option.name,
      count,
      failed,
      active: !failed && count > 0,
      badge: failed ? '--' : String(count)
    }
  })
}

/**
 * 把统计对象归纳为「界面直接可用」的展示态。
 * @param {Object} stats
 * @returns {{ state, total, totalText, subtitle, hint, failedCount, isRetryable }}
 */
export function summarizePointStats(stats) {
  const source = stats && typeof stats === 'object' ? stats : createEmptyPointStats()
  const total = toCount(source.total)
  const known = Number(source.known) || 0
  const failedKeys = Array.isArray(source.failedKeys) ? source.failedKeys : []
  const failedCount = failedKeys.length
  const hint = POINT_STATS_HINT

  if (known === 0) {
    return {
      state: 'failedAll',
      total: null,
      totalText: '',
      subtitle: '数据获取失败，点击重试',
      hint,
      failedCount,
      isRetryable: true
    }
  }

  if (failedCount > 0) {
    return {
      state: 'partial',
      total,
      totalText: `${total} 项`,
      subtitle: `共 ${total} 项待巡检（${failedCount} 个周期未取到）`,
      hint,
      failedCount,
      isRetryable: true
    }
  }

  if (total === 0) {
    return {
      state: 'idle',
      total: 0,
      totalText: '',
      subtitle: '本周期巡检已全部完成',
      hint,
      failedCount: 0,
      isRetryable: false
    }
  }

  return {
    state: 'normal',
    total,
    totalText: `${total} 项`,
    subtitle: `共 ${total} 项待巡检，点击进入周期巡检`,
    hint,
    failedCount: 0,
    isRetryable: false
  }
}

// 并发去重：同时发起的调用共享同一轮请求。
// 典型场景是巡检概览页 onShow 与 mounted 都会触发一次取数（原先各发 4 个请求 = 8 个），
// 以及工作台 onShow 与首页同时刷新。不做长时间缓存。
let inflightPromise = null

/**
 * 待巡检统计的唯一入口：并发拉取四个周期的「待巡」条数。
 * @param {{ silent?: boolean }} [options] silent 默认 true：一次并发 4 个请求，
 * @returns {Promise<Object>} buildPointStats 的结果；永不抛出
 */
export async function getPointStats(options = {}) {
  const silent = options && options.silent === false ? false : true

  if (inflightPromise) return inflightPromise

  const promise = Promise.all(
    CYCLE_OPTIONS.map(option =>
      // 用 Promise.resolve().then(thunk) 包裹：即使 api 层缺失 / 同步抛错也只影响该项，
      // 绝不冒泡成一次未捕获拒绝（与 utils/task-stats.js#getCompletedCounts 同一处理）
      Promise.resolve()
        .then(() => getLedgerPointList(option.level, false, { silent }))
        .then(res => normalizePointList(res).length)
        .catch(error => {
          console.error('[point-stats] 待巡检取数失败 level=' + option.level + ':', error)
          return null
        })
    )
  ).then(buildPointStats)

  inflightPromise = promise
  promise.then(() => {
    if (inflightPromise === promise) inflightPromise = null
  })
  return promise
}

/**
 * 打开周期巡检页；带 cycle 时直达该周期标签。
 * @param {string} [cycleKey] CYCLE_OPTIONS 的 key（daily/weekly/monthly/quarterly）；
 * @returns {string} 实际用于跳转的 url（便于断言与排查）
 */
export function openCycleInspection(cycleKey) {
  const key = String(cycleKey === undefined || cycleKey === null ? '' : cycleKey)
  const valid = POINT_CYCLE_KEYS.includes(key)
  const url = valid ? `${CYCLE_INSPECTION_URL}?${CYCLE_QUERY_KEY}=${key}` : CYCLE_INSPECTION_URL
  uni.navigateTo({ url })
  return url
}
