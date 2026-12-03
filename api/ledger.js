import request from '@/utils/request'
import config from '@/config'

/**
 * 获取周期巡检检查点列表
 * @param {number} level - 巡检等级 1日检 2周检 3月检 4季检
 * @param {boolean} t - 是否已完成 true已完成 false待巡
 * @param {{ silent?: boolean }} [options]
 */
export function getLedgerPointList(level, t, options = {}) {
  return request({
    url: '/ledger/pointList',
    method: 'get',
    params: { level, t },
    silent: options && options.silent === true,
    header: {
      clientid: config.clientId
    }
  })
}

/**
 * 新增待巡检任务（APP 端手工创建）
 * @param {Object} data - 提交体，仅含后端无法自行推导的字段：
 */
export function addPointTask(data) {
  return request({
    url: '/ledger/pointTask/add',
    method: 'post',
    data,
    header: {
      clientid: config.clientId
    }
  })
}

/**
 * 删除待巡检任务
 * @param {Object} data - 删除请求体，仅含定位一条待巡任务所需的最小字段：
 */
export function removePointTask(data) {
  return request({
    url: '/ledger/pointTask/remove',
    method: 'post',
    data,
    header: {
      clientid: config.clientId
    }
  })
}
