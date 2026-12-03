/** 通知列表响应体通用解析。 */

/** 取第一个「有效」值（非 undefined / null / 空串）。 */
function pickValue(...values) {
  const found = values.find(value => value !== undefined && value !== null && value !== '')
  return found === undefined ? '' : found
}

/** 提取通知列表数组。 */
function extractRows(res) {
  const data = res && res.data
  if (Array.isArray(data)) return data
  if (Array.isArray(res && res.rows)) return res.rows
  if (data && Array.isArray(data.rows)) return data.rows
  if (data && Array.isArray(data.list)) return data.list
  return []
}

/**
 * 提取分页总数。
 * @returns {number|null} 取不到总数时返回 null，交由调用方按「末页是否满页」兜底。
 */
function extractTotal(res) {
  const data = res && res.data
  const raw = [
    res && res.total,
    data && data.total,
    data && data.count
  ].find(value => value !== undefined && value !== null && value !== '')
  if (raw === undefined) return null
  const number = Number(raw)
  return Number.isFinite(number) ? number : null
}

/** 去重用的稳定主键：优先后端日志主键 notifyId（@TableId("notify_id")）。 */
function getNoticeKey(item = {}) {
  return String(pickValue(item.notifyId, item.noticeId, item.notifyLogId, item.logId, item.id) || '')
}

export { extractRows, extractTotal, getNoticeKey }
