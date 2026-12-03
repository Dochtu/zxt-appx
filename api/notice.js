import request from '@/utils/request'

/**
 * 获取推送消息历史列表
 * @param {Object} params - { pageNum, pageSize, beginTime, endTime }
 * @param {Object} options - { silent } silent=true 时不弹全局错误提示（用于角标轮询等后台刷新）
 * @returns {Promise}
 */
export function getNoticeList(params = {}, options = {}) {
  return request({
    url: '/issue/notifyLog',
    method: 'get',
    silent: options.silent === true,
    params: {
      pageNum: params.pageNum || 1,
      pageSize: params.pageSize || 10,
      ...(params.beginTime ? { beginTime: params.beginTime } : {}),
      ...(params.endTime ? { endTime: params.endTime } : {})
    }
  })
}

/**
 * 标记单条通知为已读（服务端）
 * @param {string} notifyId - 通知日志主键ID（对应后端 `@TableId("notify_id")`）
 * @param {Object} options - { silent } silent=true 时不弹全局错误提示（本调用为 fire-and-forget）
 * @returns {Promise<{ok: boolean, data: boolean}>}
 */
export function markNotifyRead(notifyId, options = {}) {
  return request({
    url: '/issue/editNotifyIsRead',
    method: 'put',
    silent: options.silent === true,
    acceptPrimitive: true,
    params: { notifyId }
  }).then(data => ({ ok: true, data }))
}

/**
 * 一键全部已读（服务端批量）。
 * ★ 后端接口尚未上线（见 deliverables/头像-通知消红点-个人资料-核查与后端清单-20261030.md 的 B3），
 *   调用方必须能接住 404/405/500 并回退到逐条已读；请求固定 silent，失败不打扰用户。
 * @param {Object} params 可带 beginTime/endTime 限定范围；不传表示全部
 * @returns {Promise<{updated: number}>}
 */
export function markAllNotifyRead(params = {}) {
  const body = {}
  if (params.beginTime) body.beginTime = params.beginTime
  if (params.endTime) body.endTime = params.endTime
  // 显式声明"全部"，避免后端把空参数理解为"无操作"
  body.all = true
  return request({
    url: '/issue/readAll',
    method: 'post',
    silent: true,
    data: body
  })
}

/**
 * 通知未读计数（服务端聚合）。
 * ★ 后端接口尚未上线（B4）。调用方需在失败时回退到逐页统计，见 utils/notice-stats.js。
 * @param {Object} params 可带 beginTime/endTime
 * @returns {Promise<{total: number, unread: number}>}
 */
export function getNoticeUnreadCount(params = {}) {
  const query = {}
  if (params.beginTime) query.beginTime = params.beginTime
  if (params.endTime) query.endTime = params.endTime
  return request({
    url: '/issue/notifyLog/unreadCount',
    method: 'get',
    silent: true,
    params: query
  })
}
