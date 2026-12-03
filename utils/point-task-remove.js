/** 待巡检任务「删除」的契约与纯函数 */

import { CYCLE_LEVELS } from '@/utils/point-task-form'

/** 删除确认按钮与左滑按钮的警示色（与页面既有表单必填标记 #f04438 同源，避免两套红） */
export const POINT_TASK_REMOVE_DANGER_COLOR = '#f04438'

/** 删除成功提示 */
export const POINT_TASK_REMOVE_SUCCESS_HINT = '待巡任务已删除'

/** 左滑露出的操作按钮。 */
export const POINT_TASK_SWIPE_OPTIONS = [
  {
    text: '删除',
    style: {
      backgroundColor: POINT_TASK_REMOVE_DANGER_COLOR,
      color: '#ffffff',
      fontSize: '28rpx'
    }
  }
]

/** 滑动删除的可发现性提示。 */
export const POINT_TASK_REMOVE_HINT = '左滑任务卡片可删除，仅影响你本周期（日/周/月/季）的待巡列表'

/**
 * 取列表项对应的**检查点主键**。
 * @param {object} item 列表项
 * @returns {string} 检查点主键；取不到或为合成 id 时返回 ''
 */
export function itemKeyOf(item) {
  const data = item && typeof item === 'object' ? item : {}
  const rawCheckpoint = data.checkpointId
  const hasCheckpoint =
    rawCheckpoint !== undefined && rawCheckpoint !== null && String(rawCheckpoint).trim() !== ''
  const raw = hasCheckpoint ? rawCheckpoint : data.id
  const key = String(raw === undefined || raw === null ? '' : raw).trim()
  return /^[pd]_\d+$/.test(key) ? '' : key
}

/**
 * 该项当前是否允许删除。
 * @param {object} item 列表项
 * @param {string} activeStatus 当前二级标签（'pending' / 'done'）
 * @returns {boolean}
 */
export function canRemoveItem(item, activeStatus) {
  if (!itemKeyOf(item)) return false
  if (String(activeStatus || '') !== 'pending') return false
  const data = item && typeof item === 'object' ? item : {}
  if (data.status && String(data.status) !== 'pending') return false
  if (data.canRemove === false) return false
  return true
}

/**
 * 构造删除请求体。
 * @param {object} item  列表项
 * @param {number} level 当前标签对应的巡检等级（1日检 2周检 3月检 4季检）
 * @returns {{checkpointId: string, level: number}|null} 参数不合法返回 null
 */
export function buildRemovePayload(item, level) {
  const checkpointId = itemKeyOf(item)
  const target = Number(level)
  if (!checkpointId) return null
  if (!CYCLE_LEVELS.includes(target)) return null
  return { checkpointId, level: target }
}

/**
 * 从列表中摘除一项（纯函数，返回新数组，不修改入参）。
 * @param {Array} list  原始列表
 * @param {object} item 要摘除的项
 * @returns {Array} 新数组
 */
export function removeItemFromList(list, item) {
  const source = Array.isArray(list) ? list : []
  const key = itemKeyOf(item)
  if (!key) return source.slice()
  return source.filter(entry => itemKeyOf(entry) !== key)
}

/**
 * 删除前的二次确认文案。
 * @param {object} item 列表项
 * @returns {{title: string, content: string, confirmText: string, tone: string}}
 */
export function buildRemoveConfirm(item) {
  const data = item && typeof item === 'object' ? item : {}
  const name = String(data.name || data.pointName || '').trim()
  const target = name ? `「${name}」` : '这条待巡任务'
  return {
    title: '删除待巡任务',
    content: `确定删除${target}吗？删除只影响你本周期（日/周/月/季）的待巡列表，不会改变检查点台账与责任人。`,
    confirmText: '删除',
    tone: 'danger'
  }
}
