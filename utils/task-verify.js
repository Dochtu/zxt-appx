/** 审核（审核通过 / 审核未通过）语义的唯一定义处。 */

import { verifyIssue } from '@/api/issue'

/** verifyResult 码值（与后端 /issue/verify 契约一致） */
export const VERIFY_PASS = '1'
export const VERIFY_REJECT = '0'

/** 「待审核」的 issueStatus 码值（见 pages/index.vue TASK_STATUS_MAP） */
export const REVIEW_STATUS = '1'

/** 两个操作的展示文案：列表内联按钮与详情页按钮共用 */
export const VERIFY_LABEL = {
  [VERIFY_PASS]: '审核通过',
  [VERIFY_REJECT]: '审核未通过'
}

/** 用户未填写审核意见时的兜底文案 */
export const DEFAULT_VERIFY_REMARK = {
  [VERIFY_PASS]: '整改符合要求，已通过',
  [VERIFY_REJECT]: '整改未通过，请重新整改'
}

/** 审核后的本地状态迁移。 */
export const VERIFY_STATUS_MAP = {
  [VERIFY_PASS]: {
    issueStatus: '2',
    statusText: '已完成',
    statusKey: 'finished',
    statusClass: 'finished'
  },
  [VERIFY_REJECT]: {
    issueStatus: '0',
    statusText: '未处理',
    statusKey: 'unprocessed',
    statusClass: 'pending'
  }
}

/**
 * 审核意见归一：空/空白输入回填该操作的默认文案。
 * @param {string} verifyResult VERIFY_PASS | VERIFY_REJECT
 * @param {string} [input] 用户输入
 * @returns {string}
 */
export function getVerifyRemark(verifyResult, input = '') {
  const text = typeof input === 'string' ? input.trim() : ''
  return text || DEFAULT_VERIFY_REMARK[verifyResult] || ''
}

/** 该任务当前是否处于「待审核」。 */
export function isReviewTask(task) {
  if (!task) return false
  return String(task.issueStatus) === REVIEW_STATUS || task.statusText === '待审核'
}

/**
 * 唯一的审核请求出口。
 * @param {{issueId:string, verifyResult:string, remark?:string}} payload
 */
export function submitVerify({ issueId, verifyResult, remark }) {
  return verifyIssue({
    issueId,
    verifyResult,
    remark: getVerifyRemark(verifyResult, remark)
  })
}

/**
 * 把审核结果合并进任务对象（用于写回详情缓存 / 更新本地列表项）。
 * @param {Object} task 原始任务对象
 * @param {string} verifyResult VERIFY_PASS | VERIFY_REJECT
 * @param {string} [remark] 用户填写的审核意见
 * @returns {Object} 新对象，不修改入参
 */
export function applyVerifyResult(task, verifyResult, remark) {
  return {
    ...(task || {}),
    ...(VERIFY_STATUS_MAP[verifyResult] || {}),
    verifyResult,
    verifyRemark: getVerifyRemark(verifyResult, remark)
  }
}
