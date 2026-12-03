/** 检查点分页、会话内最近记录，以及仅供旧服务使用的候选池缓存。 */
import { getSelectableCheckpointPool, getSelectableCheckpointPage, searchCheckpointByKeywordWithStatus } from '@/api/checkpoint'
import { getDicts } from '@/api/system/dict/data'
import { normalizeCheckpointList } from '@/utils/checkpoint-normalizer'
import { getToken, getSessionVersion, createSessionChangedError } from '@/utils/auth'
import { matchCheckpoints } from '@/utils/checkpoint-matcher'

/** 房间用途字典类型（与后台「检查点管理 → 房间用途」同源） */
const ROOM_USAGE_DICT_TYPE = 'campus_safety_room_usage'

/** 缓存有效期（毫秒）。过期后由宿主预取或弹窗加载自动重拉 */
const CACHE_TTL = 5 * 60 * 1000

/** 已就绪的完整结果：{ key, options, total, rawCount, at } */
let ready = null
/** 在途请求：{ key, promise }，保证预取与弹窗打开不会各发一次全量请求 */
let inflight = null
/** 失效代数：invalidate 后旧请求不得再写回缓存 */
let generation = 0

/** 房间用途字典（模块级：弹窗 v-if 销毁不会丢） */
let dictVersion = -1
let dictRows = []
/** 字典在途请求 */
let dictInflight = null

function hasValue(value) {
  return value !== '' && value !== undefined && value !== null
}

/** 缓存隔离键：账号 + 扫码点 ID */
function cacheKey(scannedId) {
  return (getToken() || '') + '|' + scannedId
}

/** 只暴露必要字段，避免调用方拿到缓存对象本身后误改 */
function snapshot(entry) {
  return { options: entry.options, total: entry.total, rawCount: entry.rawCount }
}

/**
 * 取房间用途字典（模块级缓存 + 在途复用）。
 * 失败返回空数组且不落缓存，下次仍会重试；绝不把异常抛给候选池主流程。
 */
function ensureRoomUsageDict() {
  const version = getSessionVersion()
  if (dictVersion !== version) {
    dictVersion = version
    dictRows = []
    dictInflight = null
  }
  if (dictRows.length) return Promise.resolve(dictRows)
  if (dictInflight) return dictInflight

  const task = getDicts(ROOM_USAGE_DICT_TYPE)
    .then(res => {
      const rows = res && Array.isArray(res.data) ? res.data : []
      const next = []
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i]
        if (row && hasValue(row.dictValue)) {
          next.push({ value: String(row.dictValue), label: row.dictLabel || '' })
        }
      }
      if (version !== getSessionVersion()) return []
      if (next.length) dictRows = next
      return dictRows
    })
    .catch(() => [])

  dictInflight = task
  const clear = () => {
    if (dictInflight === task) dictInflight = null
  }
  task.then(clear, clear)
  return task
}

/**
 * 补齐「房间用途」名称。
 * 候选池行只有 pointPurposeId 没有 pointPurpose 时才需要字典；其余情况原样返回。
 * 与组件里旧实现行为一致（字典不可用不阻断选择），区别是字典缓存在模块级且可并行预取。
 *
 * @param {Array} list 已归一化的检查点数组
 * @returns {Promise<Array>}
 */
export async function enrichPointPurpose(list) {
  const source = Array.isArray(list) ? list : []
  let needFill = false
  for (let i = 0; i < source.length; i++) {
    const item = source[i]
    if (!item.pointPurpose && hasValue(item.pointPurposeId)) {
      needFill = true
      break
    }
  }
  if (!needFill) return source

  const rows = await ensureRoomUsageDict()
  if (!rows.length) return source

  const out = []
  for (let i = 0; i < source.length; i++) {
    const item = source[i]
    if (item.pointPurpose) {
      out.push(item)
      continue
    }
    let label = ''
    const key = String(item.pointPurposeId)
    for (let j = 0; j < rows.length; j++) {
      if (rows[j].value === key) {
        label = rows[j].label
        break
      }
    }
    if (label) {
      // 不改动缓存里的行对象：补用途只写副本（与旧实现的 shallowCopy 同义）
      const copy = {}
      Object.keys(item).forEach(k => {
        copy[k] = item[k]
      })
      copy.pointPurpose = label
      copy.pointPurposeDisplay = label
      out.push(copy)
    } else {
      out.push(item)
    }
  }
  return out
}

/** 真正拉一次：字典与主池并行 → 归一化 → 补用途 */
async function fetchOptions(scannedId) {
  // 只负责「把请求发出去」：耗时与主池重叠，结果由 enrichPointPurpose 内部的
  // ensureRoomUsageDict 命中同一个在途 Promise。失败已被吞掉，不会造成未处理拒绝。
  ensureRoomUsageDict()

  const pool = await getSelectableCheckpointPool(scannedId, '')
  const list = Array.isArray(pool.list) ? pool.list : []
  const options = await enrichPointPurpose(
    normalizeCheckpointList(list, { selectableOnly: true })
  )
  return {
    options: options,
    total: pool.total > 0 ? pool.total : 0,
    rawCount: list.length
  }
}

/**
 * 取候选池完整结果（命中缓存时立即返回）。
 *
 * @param {string|number} scannedCheckpointId 扫码点 ID；手动选择传空
 * @param {boolean} force 强制重拉（用于「点击重试」）
 * @returns {Promise<{ options: Array, total: number, rawCount: number }>}
 */
export function getCheckpointOptions(scannedCheckpointId, force = false) {
  const scannedId = String(
    scannedCheckpointId === undefined || scannedCheckpointId === null ? '' : scannedCheckpointId
  ).trim()
  const key = cacheKey(scannedId)

  if (force) invalidateCheckpointOptions()

  if (!force && ready && ready.key === key && Date.now() - ready.at < CACHE_TTL) {
    return Promise.resolve(snapshot(ready))
  }
  if (inflight && inflight.key === key) return inflight.promise

  const gen = generation
  const promise = fetchOptions(scannedId).then(result => {
    // 只有未失效的这一代才允许写缓存
    if (gen === generation) {
      ready = {
        key: key,
        options: result.options,
        total: result.total,
        rawCount: result.rawCount,
        at: Date.now()
      }
    }
    return snapshot(result)
  })

  inflight = { key: key, promise: promise }
  const clear = () => {
    if (inflight && inflight.key === key && inflight.promise === promise) inflight = null
  }
  promise.then(clear, clear)
  return promise
}

/** 作废缓存（数据变更 / 用户点击重试）。旧在途请求仍会返回，但不再写回缓存。 */
export function invalidateCheckpointOptions() {
  generation = generation + 1
  ready = null
  inflight = null
}

const PICKER_PAGE_SIZE = 30
let recentVersion = -1
let recentPoints = []
let legacyPageVersion = -1

export function recentCheckpoints() {
  return recentVersion === getSessionVersion() ? recentPoints.slice() : []
}

export function rememberCheckpoint(point) {
  if (!point || !point.checkpointId || !getToken()) return
  const previous = recentCheckpoints().filter(item => String(item.checkpointId) !== String(point.checkpointId))
  // 最近项只保留列表展示字段。每次点选仍向服务端请求权限范围内的最新详情。
  const { checkpointId, checkpointName, buildingName, roomNum, unitName, pointPurpose } = point
  recentPoints = [{ checkpointId, checkpointName, buildingName, roomNum, unitName, pointPurpose }].concat(previous).slice(0, 5)
  recentVersion = getSessionVersion()
}

export function forgetCheckpoint(id) {
  recentPoints = recentCheckpoints().filter(item => String(item.checkpointId) !== String(id))
}

export async function loadPickerPage(keyword, pageNum, legacyMatches = null) {
  const version = getSessionVersion()
  const checkSession = () => {
    if (version !== getSessionVersion()) throw createSessionChangedError()
  }
  if (legacyPageVersion !== version) {
    try {
      const page = await getSelectableCheckpointPage(keyword, pageNum, PICKER_PAGE_SIZE)
      checkSession()
      const options = await enrichPointPurpose(normalizeCheckpointList(page.list, { selectableOnly: true }))
      checkSession()
      return { options, hasMore: page.hasMore, legacyMatches: null }
    } catch (error) {
      checkSession()
      const code = Number(error && (error.bizCode || error.statusCode))
      if (code !== 404 && code !== 405) throw error
      legacyPageVersion = version
    }
  }

  // 旧服务只在用户真正搜索或浏览时取池，保留原有楼宇简称匹配与远端连写补全。
  let matches = legacyMatches
  if (!matches) {
    const pool = await getCheckpointOptions('')
    checkSession()
    matches = matchCheckpoints(pool.options, keyword.replace(/·/g, ' ')).map(item => item.checkpoint)
    const incomplete = pool.total ? pool.rawCount < pool.total : pool.rawCount >= 1000
    if (keyword && (!matches.length || incomplete)) {
      const remote = await searchCheckpointByKeywordWithStatus(keyword, '')
      checkSession()
      if (remote.failed && !matches.length) throw new Error('检查点检索失败，请重试')
      let extra = normalizeCheckpointList(remote.list, { selectableOnly: true })
      if (extra.length && extra.length === pool.options.length &&
          extra.every((item, index) => String(item.checkpointId) === String(pool.options[index].checkpointId))) {
        extra = matchCheckpoints(extra, keyword).map(item => item.checkpoint)
      }
      const enriched = await enrichPointPurpose(extra)
      checkSession()
      const ids = new Set(enriched.map(item => String(item.checkpointId)))
      matches = enriched.concat(matches.filter(item => !ids.has(String(item.checkpointId))))
    }
  }
  const start = (pageNum - 1) * PICKER_PAGE_SIZE
  const end = start + PICKER_PAGE_SIZE
  return { options: matches.slice(start, end), hasMore: end < matches.length, legacyMatches: matches }
}
