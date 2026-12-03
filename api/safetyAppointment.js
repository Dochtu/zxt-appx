import request from '@/utils/request'

/** 人员检索（发起检查 · 人员信息手动填写） */

const PERSON_PAGE_SIZE = 20

/**
 * 从各种分页响应形态中取出数组。
 * @param {*} payload
 * @returns {Array}
 */
function pickRows(payload) {
  if (!payload) return []
  if (Array.isArray(payload)) return payload
  const data = payload.data && typeof payload.data === 'object' ? payload.data : payload
  const rows = data.rows || data.records || data.list || data.items
  return Array.isArray(rows) ? rows : []
}

/**
 * 检索安全岗位任职人员（全校范围）
 * @param {string} keyword 姓名 / 手机号 / 登录名（后端 LIKE 匹配）
 * @returns {Promise<Array>} 原始任职行；失败时抛出，由调用方兜底
 */
export function searchSafetyAppointments(keyword) {
  const text = String(keyword === undefined || keyword === null ? '' : keyword).trim()
  if (!text) return Promise.resolve([])
  return request({
    url: '/system/safety-appointment/page',
    method: 'get',
    params: {
      keyword: text,
      pageNum: 1,
      pageSize: PERSON_PAGE_SIZE
    },
    silent: true
  }).then(pickRows)
}

/**
 * 按昵称检索本部门用户（兜底通道）
 * @param {string} keyword 姓名（nickName）
 * @returns {Promise<Array>}
 */
export function searchDeptUsers(keyword) {
  const text = String(keyword === undefined || keyword === null ? '' : keyword).trim()
  if (!text) return Promise.resolve([])
  return request({
    url: '/system/user/list',
    method: 'get',
    params: {
      nickName: text,
      pageNum: 1,
      pageSize: PERSON_PAGE_SIZE
    },
    silent: true
  }).then(pickRows)
}
