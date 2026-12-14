/** 统一「通知未读数」数据来源与统计口径（单入口）。 */

import { getNoticeList, getNoticeUnreadCount } from '@/api/notice'
import { getUnreadNoticeCount, NOTICE_READ_STATUS_EVENT, NOTICE_DIRTY_EVENT } from '@/utils/notice-read'
import { extractRows, extractTotal, getNoticeKey } from '@/utils/notice-payload'
import { createSessionChangedError, getSessionVersion } from '@/utils/auth'
import { registerLoginStateCleanup } from '@/utils/session'

export const NOTICE_GLOBAL_STATS_EVENT = 'notice-global-stats-updated'

const PAGE_SIZE = 100
const LEGACY_MAX_PAGES = 2
const CACHE_TTL = 15 * 1000
const RETRY_COOLDOWN = 60 * 1000

let cacheVersion = 0
let backoff = null
const cache = new Map()
const inflight = new Map()

export function invalidateNoticeStats() {
  cacheVersion++
}

registerLoginStateCleanup(() => {
  invalidateNoticeStats()
  backoff = null
  cache.clear()
  inflight.clear()
})

if (typeof uni !== 'undefined' && uni.$on) {
  uni.$on(NOTICE_READ_STATUS_EVENT, invalidateNoticeStats)
  uni.$on(NOTICE_DIRTY_EVENT, invalidateNoticeStats)
}

function assertSession(sessionVersion) {
  if (sessionVersion !== getSessionVersion()) throw createSessionChangedError()
}

async function loadLegacyStats(range, sessionVersion) {
  const rows = new Map()
  let total = null
  for (let pageNum = 1; pageNum <= LEGACY_MAX_PAGES; pageNum++) {
    assertSession(sessionVersion)
    const result = await getNoticeList({ ...range, pageNum, pageSize: PAGE_SIZE }, { silent: true })
    assertSession(sessionVersion)
    const page = extractRows(result)
    if (total === null) total = extractTotal(result)
    let added = 0
    page.forEach((row, index) => {
      const key = getNoticeKey(row) || `page:${pageNum}:${index}`
      if (!rows.has(key)) {
        rows.set(key, row)
        added++
      }
    })
    if ((total !== null && rows.size >= total) || (total === null && page.length < PAGE_SIZE)) {
      return { total: total === null ? rows.size : total, unread: getUnreadNoticeCount([...rows.values()]) }
    }
    if (!added) break
  }
  throw new Error('旧版服务的通知列表较长，暂时无法获取完整未读数')
}

async function loadStats(range, sessionVersion) {
  const delayed = backoff && backoff.sessionVersion === sessionVersion && Date.now() < backoff.retryAt
  if (delayed) {
    if (backoff.legacy) return loadLegacyStats(range, sessionVersion)
    throw backoff.error
  }

  try {
    const response = await getNoticeUnreadCount(range)
    assertSession(sessionVersion)
    const data = response && (response.data || response)
    const rawUnread = data && (data.unread !== undefined ? data.unread : data.unreadCount)
    const unread = Number(rawUnread)
    if (rawUnread == null || !Number.isFinite(unread) || unread < 0) {
      throw new Error('通知未读数响应格式异常')
    }
    const total = Number(data.total)
    backoff = null
    return { total: data.total != null && Number.isFinite(total) ? total : unread, unread }
  } catch (error) {
    assertSession(sessionVersion)
    if (error && (error.authFailReason || error.sessionChanged)) throw error
    const legacy = [404, 405, 501].includes(Number(error && (error.statusCode || error.bizCode)))
    backoff = { sessionVersion, retryAt: Date.now() + RETRY_COOLDOWN, legacy, error }
    if (legacy) return loadLegacyStats(range, sessionVersion)
    throw error
  }
}

export async function getNoticeStats(range = {}, options = {}) {
  const sessionVersion = getSessionVersion()
  range = range || {}
  const version = cacheVersion
  const key = `${sessionVersion}#${range.beginTime || ''}|${range.endTime || ''}`
  const cached = cache.get(key)
  if (options.force !== true && cached && cached.version === version && Date.now() - cached.at <= CACHE_TTL) {
    return cached.value
  }

  const requestKey = `${version}#${key}`
  if (inflight.has(requestKey)) return inflight.get(requestKey)

  const promise = loadStats(range, sessionVersion).then(result => {
    assertSession(sessionVersion)
    if (version === cacheVersion) {
      cache.delete(key)
      cache.set(key, { value: result, version, at: Date.now() })
      if (cache.size > 32) cache.delete(cache.keys().next().value)
      if (!range.beginTime && !range.endTime && typeof uni !== 'undefined' && typeof uni.$emit === 'function') {
        try {
          uni.$emit(NOTICE_GLOBAL_STATS_EVENT, result)
        } catch (e) {
          // 广播失败不影响主调用方取数
        }
      }
    }
    return result
  }).catch(error => {
    assertSession(sessionVersion)
    if (error && (error.authFailReason || error.sessionChanged)) throw error
    const lastSuccess = cache.get(key)
    if (lastSuccess) return lastSuccess.value
    throw error
  }).finally(() => {
    inflight.delete(requestKey)
  })
  inflight.set(requestKey, promise)
  return promise
}
