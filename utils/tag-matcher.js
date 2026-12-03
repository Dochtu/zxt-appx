/** 标签项工具：归一化 + 二级自动匹配 */

import { firstOf } from './checkpoint-normalizer'

/** 切分 keywords 为数组。 */
export function splitKeywords(value) {
  let list = []

  if (Array.isArray(value)) {
    list = value
  } else {
    const text = String(value === undefined || value === null ? '' : value)
    if (!text) return []
    list = text.split(/[,，、;；]/)
  }

  const cleaned = list
    .map(item => String(item === undefined || item === null ? '' : item).trim())
    .filter(Boolean)

  return Array.from(new Set(cleaned))
}

/** 转布尔标记。 */
export function toBooleanFlag(value) {
  if (value === true) return true
  if (value === false || value === undefined || value === null) return false
  const text = String(value).trim().toLowerCase()
  return text === '1' || text === 'true' || text === 'yes'
}

/**
 * 归一化单个标签项。
 * @param {object} raw 后端返回的标签项（驼峰或下划线）
 */
export function normalizeTagItem(raw = {}) {
  const source = (raw && typeof raw === 'object') ? raw : {}
  const sortNo = Number(firstOf(source, ['sortNo', 'sort_no'], 0))

  return {
    tagId: firstOf(source, ['tagId', 'tag_id', 'id']),
    tagName: firstOf(source, ['tagName', 'tag_name', 'name']),
    hazardCode: firstOf(source, ['hazardCode', 'hazard_code']),
    hazardName: firstOf(source, ['hazardName', 'hazard_name']),
    keywords: splitKeywords(source.keywords),
    required: toBooleanFlag(source.required),
    sortNo: Number.isFinite(sortNo) ? sortNo : 0
  }
}

/**
 * 归一化标签项列表，并按 sortNo 升序排列。
 */
export function normalizeTagItems(list) {
  const source = Array.isArray(list) ? list : []
  return source
    .map(item => normalizeTagItem(item))
    .filter(item => item.tagId || item.tagName)
    .sort((a, b) => a.sortNo - b.sortNo)
}

/**
 * 计算单个标签项与用户输入的匹配得分。
 * @returns {number} 0 表示不匹配
 */
export function scoreTagItem(input, tag) {
  const text = String(input === undefined || input === null ? '' : input).trim()
  if (!text || !tag) return 0

  const name = String(tag.tagName || '')
  let score = 0

  // 1) 标签名被完整输入 —— 最高优先级
  if (name && text.includes(name)) {
    score = 100 + name.length
  }

  // 2) 关键字命中
  const keywords = Array.isArray(tag.keywords) ? tag.keywords : []
  for (const keyword of keywords) {
    const kw = String(keyword || '')
    if (kw && text.includes(kw)) {
      score = Math.max(score, 50 + kw.length)
    }
  }

  // 3) 输入被标签名包含（用户只打了片段）
  if (!score && name && name.includes(text)) {
    score = 20 + text.length
  }

  return score
}

/**
 * 二级匹配：从标签项列表中挑出与输入最匹配的一项。
 * @param {string} input    用户输入的检查内容
 * @param {Array}  tagItems 已归一化的标签项列表
 * @returns {{tag: object, score: number}|null} 无匹配时返回 null
 */
export function matchTagItem(input, tagItems) {
  const text = String(input === undefined || input === null ? '' : input).trim()
  const list = Array.isArray(tagItems) ? tagItems : []
  if (!text || !list.length) return null

  let best = null
  let bestScore = 0

  for (const tag of list) {
    const score = scoreTagItem(text, tag)
    if (score > bestScore) {
      bestScore = score
      best = tag
    }
  }

  return best ? { tag: best, score: bestScore } : null
}
