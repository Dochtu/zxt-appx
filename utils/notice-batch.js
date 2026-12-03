/**
 * 通知「一键全部已读」—— 服务端批量优先，前端逐条兜底。
 *
 * 两段式：
 *   ① 先试 `POST /issue/readAll`（silent，失败不打扰用户）；
 *   ② 接口不存在（404/405/500/网络异常）**或返回体无法判定改了几条** → 逐页拉全量、筛出未读、限并发逐条 PUT 已读。
 * 一旦 ① 不可用，本次进程内不再重试，避免每次点按钮都先吃一次 404。
 *
 * ★ 2026-10-31 补强（后端 readAll 已上线后暴露的问题）：
 *   - ① 返回 200 但没有 `updated` 时**不能当成功**：无法区分「改了 0 条」与「改了很多条没回报」，
 *     误判成功会清掉本地已读兜底，红点全回来（详见 tryServerBatch 注释）。
 *   - ① 成功后必须用列表口径复查首页未读：后端把 is_read 写反时接口也返回 200，
 *     只有红点会诚实告诉你没生效 → 有残留则自动逐条兜底，并把 mode 标成 'server+client'。
 */
import { getNoticeList, markAllNotifyRead, markNotifyRead } from '@/api/notice'
import { extractRows, extractTotal, getNoticeKey } from '@/utils/notice-payload'
import {
  isNoticeRead,
  markNoticeReadLocal,
  emitNoticeReadChanged,
  clearNoticeReadKeys
} from '@/utils/notice-read'
import { invalidateNoticeStats } from '@/utils/notice-stats'

const PAGE_SIZE = 100
const MAX_PAGES = 100     // 用户主动批量标记时，最多扫描 1 万条
const MAX_ITEMS = 200     // 单次一键已读的处理上限（按 4 并发约 10s），超出只处理最新的 N 条并如实回报
const CONCURRENCY = 4     // 单条已读接口的并发上限，避免把后端打满

/** 批量接口状态：不可用后进入冷却期，冷却结束自动再试一次（后端上线后无需等 App 冷启动）。 */
let batchApiAvailable = true
const RETRY_COOLDOWN = 60 * 1000
let batchRetryAt = 0

/**
 * 尝试服务端批量已读。
 * @returns {Promise<number|null>} 成功返回更新条数；接口不可用/无法判定返回 null；鉴权失效向上抛
 */
async function tryServerBatch(range) {
  if (!batchApiAvailable && Date.now() < batchRetryAt) return null
  try {
    const res = await markAllNotifyRead(range)
    const data = res && res.data
    let raw
    if (data && typeof data === 'object') raw = data.updated
    else if (data !== undefined && data !== null && data !== '') raw = data   // R<number>
    else raw = res && res.updated

    // ★ 缺 updated 一律判「无法判定」，不按 0 当成功。
    //   历史写法 `Number(raw)` 在 raw 缺失时得到 NaN，再被 `Number.isFinite` 兜成 0，
    //   于是「后端没返回更新条数」被当成「成功，0 条」→ 后续 clearNoticeReadKeys()
    //   把本地已读兜底也清了，用户看到的是「提示已全部已读，红点却全回来了」。
    if (raw === undefined || raw === null || raw === '') {
      batchApiAvailable = false
      batchRetryAt = Date.now() + RETRY_COOLDOWN
      console.warn('[notice-batch] readAll 未返回 updated，按不可判定处理 → 降级逐条已读')
      return null
    }
    const updated = Number(raw)
    if (!Number.isFinite(updated)) {
      batchApiAvailable = false
      batchRetryAt = Date.now() + RETRY_COOLDOWN
      console.warn('[notice-batch] readAll 的 updated 不是数字（' + raw + '）→ 降级逐条已读')
      return null
    }
    batchApiAvailable = true
    return updated
  } catch (error) {
    // 鉴权失效必须交给会话层处理（清态 + 跳登录），不能当成"接口不存在"静默吞掉
    if (error && (error.authFailReason || error.sessionChanged)) throw error
    batchApiAvailable = false
    batchRetryAt = Date.now() + RETRY_COOLDOWN
    return null
  }
}

/**
 * 拉列表首页并逐条判定未读 —— 与「列表红点」同一个判定函数（isNoticeRead）。
 * 用途：服务端批量接口声称成功之后，用它回答「红点到底灭了没有」。
 * 为什么不复用 collectUnread：那个会翻全量页（最多 1 万条），
 * 成交后校验只需要固定 1 次请求，未读按时间倒序必然落在首页。
 */
async function fetchFirstPageReadState(range = {}) {
  const params = { pageNum: 1, pageSize: PAGE_SIZE }
  if (range.beginTime) params.beginTime = range.beginTime
  if (range.endTime) params.endTime = range.endTime
  try {
    const res = await getNoticeList(params, { silent: true })
    const unread = []
    const readKeys = []
    extractRows(res).forEach(item => {
      if (!isNoticeRead(item)) {
        unread.push(item)
        return
      }
      const key = getNoticeKey(item)
      if (key) readKeys.push(key)
    })
    return { unread, readKeys }
  } catch (error) {
    if (error && (error.authFailReason || error.sessionChanged)) throw error
    // 校验请求本身失败时不推翻服务端结论（只是无法自证），交由下次冷启动纠正
    return { unread: [], readKeys: [] }
  }
}

/** 逐页扫出全部未读通知。 */
async function collectUnread(range = {}, onProgress) {
  const seen = new Set()
  const unread = []
  let page = 1
  let guard = 0
  let scanned = 0
  while (guard < MAX_PAGES && unread.length < MAX_ITEMS) {
    guard++
    const params = { pageNum: page, pageSize: PAGE_SIZE }
    if (range.beginTime) params.beginTime = range.beginTime
    if (range.endTime) params.endTime = range.endTime
    const res = await getNoticeList(params, { silent: true })
    const rows = extractRows(res)
    const total = extractTotal(res)
    let freshCount = 0
    rows.forEach((item) => {
      const key = getNoticeKey(item)
      if (key) {
        if (seen.has(key)) return
        seen.add(key)
      }
      freshCount++
      scanned++
      if (!isNoticeRead(item) && unread.length < MAX_ITEMS) unread.push(item)
    })
    if (typeof onProgress === 'function') onProgress({ page, scanned, unread: unread.length })
    if (rows.length < PAGE_SIZE) break          // 末页
    if (freshCount === 0) break                 // 后端忽略分页
    // 用「已扫描条数」而不是「去重 key 数」判断是否取完：无主键的记录不会进 seen，
    // 用它比较 total 会永远不满足、白跑满 MAX_PAGES
    if (total !== null && scanned >= total) break
    if (unread.length >= MAX_ITEMS) break
    page++
  }
  return unread
}

/** 限并发地把一组通知逐条标记已读。 */
async function markReadByList(list) {
  let done = 0
  let failed = 0
  let cursor = 0
  const readKeys = []

  const worker = async () => {
    while (cursor < list.length) {
      const item = list[cursor++]
      const notifyId = getNoticeKey(item)
      try {
        if (notifyId) {
          await markNotifyRead(notifyId, { silent: true })
          readKeys.push(notifyId)
        }
        markNoticeReadLocal(item)
        done++
      } catch (error) {
        if (error && (error.authFailReason || error.sessionChanged)) throw error
        failed++
      }
    }
  }

  const workers = []
  const size = Math.min(CONCURRENCY, Math.max(list.length, 1))
  for (let i = 0; i < size; i++) workers.push(worker())
  await Promise.all(workers)
  return { done, failed, readKeys }
}

/**
 * 一键全部已读。
 * @param {{beginTime?:string, endTime?:string}} range 限定范围；不传 = 全部
 * @param {{onProgress?: Function}} options 进度回调（仅前端逐条模式会触发）
 * @returns {Promise<{mode:'server'|'server+client'|'client', total:number, done:number, failed:number, capped:boolean, readKeys?:string[]}>}
 *          mode='server+client' 表示服务端批量接口返回成功但首页仍有未读（后端写反/未落库），
 *          已用逐条接口兜底；failed > 0 表示仍有未落库的条目（下次冷启动红点会回来），需要提示用户
 */
export async function markAllNoticesRead(range = {}, options = {}) {
  const updated = await tryServerBatch(range)
  if (updated !== null) {
    // ★ 服务端说成功不算数：必须用「与列表红点同口径」的判定复查一次首页。
    //   后端把 is_read 写反（例如写 1 而列表按 0=已读）或只改了别人的记录时，
    //   接口照样返回 200，用户看到的是「提示已全部已读，红点一条没灭」。
    const { unread: leftover, readKeys: serverReadKeys } = await fetchFirstPageReadState(range)
    if (!leftover.length) {
      // 复查通过才清本地已读缓存：清空是「服务端已可自证」之后才做的收尾
      clearNoticeReadKeys()
      invalidateNoticeStats()
      emitNoticeReadChanged()
      return { mode: 'server', total: updated, done: updated, failed: 0, capped: false }
    }
    // 服务端没真落库 / 写反 → 用逐条接口把这批救回来，别让红点留在界面上
    const { done, failed, readKeys } = await markReadByList(leftover)
    invalidateNoticeStats()
    emitNoticeReadChanged()
    console.warn(
      `[notice-batch] readAll 返回 updated=${updated}，但首页仍有 ${leftover.length} 条未读，` +
      '已逐条兜底（请后端核对 readAll 的 is_read 写入值是否与 editNotifyIsRead 一致）'
    )
    return {
      mode: 'server+client',
      total: leftover.length,
      done,
      failed,
      readKeys: serverReadKeys.concat(readKeys),
      capped: leftover.length >= PAGE_SIZE
    }
  }

  const unread = await collectUnread(range, options.onProgress)
  const capped = unread.length >= MAX_ITEMS
  if (!unread.length) {
    invalidateNoticeStats()
    emitNoticeReadChanged()
    return { mode: 'client', total: 0, done: 0, failed: 0, capped: false }
  }

  const { done, failed, readKeys } = await markReadByList(unread)
  // 一批只广播一次，避免角标被刷新 N 次
  invalidateNoticeStats()
  emitNoticeReadChanged()
  return { mode: 'client', total: unread.length, done, failed, capped, readKeys }
}
