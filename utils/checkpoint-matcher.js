/** 检查点匹配工具 */

import {
  normalizeCheckpoint,
  getAddressMatchParts,
  formatFloorText
} from './checkpoint-normalizer'

/**
 * 匹配层级（数字越大越优先）。
 *
 * 业务口径：模糊搜索先按「地址名」匹配，再按「房间名」匹配。
 * - 地址层：「单位 / 楼宇 / 楼层 / 房间号 / 检查点位置」——回答"这间房在哪"
 * - 房间层：「检查点名称」——回答"这间房叫什么"
 *
 * 该优先级是**层级**强约束：任何地址命中都排在房间名命中之前，
 * 即使房间名是完全匹配（搜「C204」命中房间名 C204）、地址只是包含匹配。
 */
export const MATCH_TIER = {
  ADDRESS: 2,
  ROOM: 1
}

/** 同一层内的命中强度：完全 > 前缀 > 包含 > 简写。 */
export const MATCH_GRADE = {
  EXACT: 4,
  PREFIX: 3,
  CONTAINS: 2,
  ABBREVIATION: 1
}

/** 命中方式 → 可读文案 */
const GRADE_LABEL = {
  [MATCH_GRADE.EXACT]: '完全匹配',
  [MATCH_GRADE.PREFIX]: '前缀匹配',
  [MATCH_GRADE.CONTAINS]: '包含',
  [MATCH_GRADE.ABBREVIATION]: '简写匹配'
}

/** 字段 → 可读文案（用于结果里的「为什么匹配上」提示） */
const FIELD_LABEL = {
  unitName: '单位名称（地址）',
  buildingName: '所属楼宇（地址）',
  buildingFloor: '楼层（地址）',
  roomNum: '房间号（地址）',
  checkpointLocation: '检查点位置（地址）',
  fullText: '完整名称（连写）',
  checkpointName: '检查点名称（房间）'
}

/**
 * 层级在得分中的权重步长。
 * 综合得分 = 层级 × 步长 + 命中方式等级，十进制位天然表达「层级优先 > 强度越级」：
 * 地址简写(21) 恒大于 房间名完全匹配(14)。
 */
const TIER_STRIDE = 10

/** 计算综合得分 */
export function composeMatchScore(tier, grade) {
  return tier * TIER_STRIDE + grade
}

/** 使「ｃ２０４」「Ｃ204」都能匹配 "C204"。 */
export function toHalfWidth(input) {
  return String(input == null ? '' : input)
    .replace(/[\uFF01-\uFF5E]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
    .replace(/\u3000/g, ' ')
}

/** 关键字归一化：全角转半角 → 去首尾空白 → 折叠内部连续空白 → 转小写。 */
export function normalizeKeyword(input) {
  return toHalfWidth(input).replace(/\s+/g, ' ').trim().toLowerCase()
}

/**
 * 需要忽略的分隔类字符：空白 + 常见标点。用于「宽松匹配」。
 *
 * 现场数据与用户输入的写法经常不一致：
 *   数据 `3-201` / 输入 `3201`、数据 `C 204` / 输入 `C204`、
 *   数据 `理科群1号楼（东）` / 输入 `理科群1号楼东`。
 * 严格包含判断对这些一律落空，而这恰恰是"搜不到"的主要成因。
 */
const LOOSE_STRIP_RE = /[\s·•\-_—－/\\,，、.。()（）\[\]【】:：;；'"“”‘’]/g

/** 宽松归一化：在关键字归一化之上再去掉分隔类字符 */
export function looseNormalize(input) {
  return normalizeKeyword(input).replace(LOOSE_STRIP_RE, '')
}

/** 匹配「崇9」「崇实9」等简写，中文片段后的第一组数字必须完整相同。 */
function createAbbreviationPattern(keyword) {
  const parts = /^([\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+)([0-9]+)$/.exec(keyword)
  return parts ? new RegExp(`${parts[1]}[^0-9]*${parts[2]}(?![0-9])`) : null
}

const checkpointBucketCache = new WeakMap()

function checkpointSignature(cp) {
  return [
    cp.checkpointName, cp.pointName, cp.point_name, cp.name,
    cp.unitName, cp.unit_name, cp.deptName, cp.dept_name,
    cp.buildingName, cp.building_name, cp.bcName, cp.bCName, cp.bCname, cp.bcname,
    cp.sourceBuildingName, cp.source_building_name, cp.sourceBuilding,
    cp.buildingFloor, cp.building_floor, cp.floor,
    cp.roomNum, cp.room_num,
    cp.checkpointLocation, cp.checkLocation, cp.check_location, cp.location, cp.address
  ].join('\u0001')
}

function canCacheCheckpoint(cp) {
  return (
    typeof cp.buildingName !== 'object' &&
    typeof cp.deptName !== 'object' &&
    typeof cp.dept !== 'object'
  )
}

function getPreparedBuckets(checkpoint) {
  const cacheable = canCacheCheckpoint(checkpoint)
  const sig = cacheable ? checkpointSignature(checkpoint) : ''
  if (cacheable) {
    const cached = checkpointBucketCache.get(checkpoint)
    if (cached && cached.sig === sig) return cached.buckets
  }

  // 归一化行自带 checkpointName；原始行（bcName / bCName / pointName）走兜底归一化
  const cp = checkpoint.checkpointName !== undefined ? checkpoint : normalizeCheckpoint(checkpoint)
  const addressParts = getAddressMatchParts(cp).map(part => {
    const text = normalizeKeyword(part.text)
    return {
      field: part.field,
      text,
      looseText: text.replace(LOOSE_STRIP_RE, '')
    }
  })
  const roomText = normalizeKeyword(String(cp.checkpointName == null ? '' : cp.checkpointName))
  const buckets = [
    { tier: MATCH_TIER.ADDRESS, parts: addressParts },
    {
      tier: MATCH_TIER.ROOM,
      parts: [{ field: 'checkpointName', text: roomText, looseText: roomText.replace(LOOSE_STRIP_RE, '') }]
    }
  ]

  if (cacheable) {
    checkpointBucketCache.set(checkpoint, { sig, buckets })
  }
  return buckets
}

function prepareQueryTokens(keyword) {
  return splitKeywords(keyword).map(token => ({
    token,
    looseToken: looseNormalize(token),
    abbreviation: createAbbreviationPattern(token)
  }))
}

/**
 * 给单段已归一化文本计算命中方式。
 *
 * 判定顺序：完全 → 前缀 → 包含 → **宽松包含**（去掉空白/标点后再比一次）。
 * 宽松命中一律计为「包含」，不参与完全/前缀层级 ——
 * 它只负责"写法不同也要能搜到"，不该顶掉真正精确的匹配。
 *
 * @returns {number} MATCH_GRADE 之一；未命中返回 0
 */
function gradeOfPreparedText(text, looseText, kw, looseKw) {
  if (!text) return 0
  if (text === kw) return MATCH_GRADE.EXACT
  if (text.startsWith(kw)) return MATCH_GRADE.PREFIX
  if (text.includes(kw)) return MATCH_GRADE.CONTAINS
  if (!looseText) return 0
  if (looseKw && looseText.includes(looseKw)) return MATCH_GRADE.CONTAINS
  return 0
}

/**
 * 一个层级内取「命中方式最高」的那一段。
 * 逐段评而不是先拼串再评：楼宇「理科群3号楼」对关键字「3号楼」是包含，
 * 若先拼成整串再评，前缀/完全的语义就被稀释了。
 * @returns {{ grade: number, field: string, text: string }}
 */
function bestPartInTier(parts, tokenEntry) {
  const { token: kw, looseToken: looseKw, abbreviation } = tokenEntry
  let best = { grade: 0, field: '', text: '' }
  for (const part of parts) {
    const text = part.text
    let grade = gradeOfPreparedText(text, part.looseText, kw, looseKw)
    if (abbreviation) {
      // 中文加数字的查询要求完整数字，连续写「理30」也不能命中「理3」。
      const numberMatches = abbreviation.test(text)
      if (!numberMatches && (!grade || !abbreviation.test(part.looseText))) continue
      // 跳字简写只在实际字段内匹配，避免把单位和房间号凑成结果。
      if (!grade && part.field !== 'fullText') grade = MATCH_GRADE.ABBREVIATION
    }
    // 等级更高者胜；等级相同时保留顺序更靠前的字段（单位 > 楼宇 > 楼层 > 房间号 > 位置）
    if (grade > best.grade) best = { grade, field: part.field, text }
  }
  return best
}

/**
 * 关键字切分：按空白（含全角空格，normalizeKeyword 已折叠为半角）拆成多个词，
 * 去空、去重后返回。供「组合检索」使用。
 *
 * 例：「计算机学院 C204」→ ['计算机学院', 'c204']
 * @returns {Array<string>} 已归一化（全角转半角 + 小写）的词列表
 */
export function splitKeywords(keyword) {
  const kw = normalizeKeyword(keyword)
  if (!kw) return []
  const parts = kw.split(' ')
  const seen = new Set()
  const out = []
  for (const part of parts) {
    if (!part) continue
    if (seen.has(part)) continue
    seen.add(part)
    out.push(part)
  }
  return out
}

const EMPTY_MATCH = { score: 0, tier: 0, field: '', grade: 0, gradeLabel: '', matchedText: '', tokenCount: 0 }

function scoreWithPreparedTokens(checkpoint, preparedTokens) {
  if (!checkpoint || typeof checkpoint !== 'object') return EMPTY_MATCH
  if (!preparedTokens.length) return EMPTY_MATCH

  const buckets = getPreparedBuckets(checkpoint)

  let totalScore = 0
  let bestToken = null
  let bestTokenScore = 0
  let matchedTextTotal = ''

  for (const tokenEntry of preparedTokens) {
    let tokenBest = null
    for (const bucket of buckets) {
      const best = bestPartInTier(bucket.parts, tokenEntry)
      if (!best.grade) continue
      // 层级优先：地址层命中即定案，不再看房间层
      tokenBest = { tier: bucket.tier, field: best.field, grade: best.grade, text: best.text }
      break
    }
    // AND 语义：任何一个词没命中，整条不匹配
    if (!tokenBest) return EMPTY_MATCH

    const tokenScore = composeMatchScore(tokenBest.tier, tokenBest.grade)
    totalScore += tokenScore
    // 展示用标签取「命中质量最高」的那个词（综合得分比较，避免层级与强度互相越级）
    if (!bestToken || tokenScore > bestTokenScore) {
      bestToken = tokenBest
      bestTokenScore = tokenScore
    }
    matchedTextTotal += tokenBest.text
  }

  return {
    score: totalScore,
    tier: bestToken.tier,
    field: bestToken.field,
    grade: bestToken.grade,
    gradeLabel: `${FIELD_LABEL[bestToken.field] || ''}${GRADE_LABEL[bestToken.grade] || ''}`,
    matchedText: matchedTextTotal,
    tokenCount: preparedTokens.length
  }
}

/**
 * 给单个检查点打分。
 *
 * 判定顺序严格按层级：先地址（单位/楼宇/楼层/房间号/位置），命中即返回；
 * 地址未命中才轮到房间名（检查点名称）。因此不会出现
 * 「房间名完全匹配压过地址前缀匹配」的越级排序。
 *
 * **组合检索**：关键字含空白时按词拆开，采用 AND 语义 —— 每个词都必须命中
 * （可命中的字段不限，单位/楼宇/房间号/名称任一处即可），任一未命中即整条淘汰。
 * 得分按词累加：同一查询下词数恒定，因此累加不会影响不同检查点之间的可比性。
 *
 * @param {object} checkpoint 已归一化的检查点（见 checkpoint-normalizer）；
 *                            也接受未归一化的原始行（内部会兜底归一化，兼容 bcName/bCName）
 * @param {string} keyword    原始关键字（可含空格，表示组合检索）
 * @returns {{ score: number, tier: number, field: string, grade: number, gradeLabel: string, matchedText: string, tokenCount: number }}
 */
export function scoreCheckpointMatch(checkpoint, keyword) {
  if (!checkpoint || typeof checkpoint !== 'object') return EMPTY_MATCH
  const preparedTokens = prepareQueryTokens(keyword)
  return scoreWithPreparedTokens(checkpoint, preparedTokens)
}

/** 排序用：命中片段文本；无命中时退回检查点名称（长度升序 = 越贴近关键字越靠前）。 */
function matchedText(result) {
  if (result.matchedText) return result.matchedText
  return normalizeKeyword(result.checkpoint && result.checkpoint.checkpointName)
}

/**
 * 在候选集中做模糊匹配并按「先地址、后房间名」的优先级排序。
 *
 * 关键字含空白时按 AND 组合检索（见 scoreCheckpointMatch）。
 * @param {Array}  list              检查点数组（归一化与否均可）
 * @param {string} keyword           关键字；为空时按原始顺序全量返回
 * @param {object} options
 * @param {number} options.limit 最多返回条数（0/未传 = 不限制）
 * @returns {Array} 形如 [{ checkpoint, score, tier, field, grade, gradeLabel, fieldLabel, matchedText, tokenCount }]
 */
export function matchCheckpoints(list, keyword, options = {}) {
  const source = Array.isArray(list) ? list : []
  const kw = normalizeKeyword(keyword)
  const limit = Number(options.limit) || 0

  if (!kw) {
    // 无关键字：按原顺序返回（未输入时展示候选用），同样受 limit 约束。
    // ★ 先截断再包装：候选池常达千条量级，为全池逐条生成一次性结果对象
    //   是打开弹窗「首次出列表」路径上的纯同步开销，而界面只展示前 30 条。
    const window = limit > 0 ? source.slice(0, limit) : source
    return window.map(checkpoint => ({
      checkpoint, score: 0, tier: 0, field: '', grade: 0, gradeLabel: '', fieldLabel: '', matchedText: '', tokenCount: 0
    }))
  }

  const preparedTokens = prepareQueryTokens(kw)
  if (!preparedTokens.length) return []

  const scored = []
  for (const checkpoint of source) {
    const result = scoreWithPreparedTokens(checkpoint, preparedTokens)
    if (result.score > 0) {
      scored.push({
        checkpoint,
        score: result.score,
        tier: result.tier,
        field: result.field,
        grade: result.grade,
        gradeLabel: result.gradeLabel,
        fieldLabel: FIELD_LABEL[result.field] || '',
        matchedText: result.matchedText,
        tokenCount: result.tokenCount
      })
    }
  }

  scored.sort((a, b) => {
    // ① 层级 + 命中强度（综合得分）：地址命中恒优先于房间名命中
    if (b.score !== a.score) return b.score - a.score
    // ② 同分时命中片段越短越贴近关键字（如搜「3号楼」时「3号楼」优先于「3号楼附楼」）
    const textA = matchedText(a)
    const textB = matchedText(b)
    if (textA.length !== textB.length) return textA.length - textB.length
    return textA.localeCompare(textB, 'zh-Hans-CN')
  })

  return limit > 0 ? scored.slice(0, limit) : scored
}

/** 供外部复用：楼层展示文本（避免各页面各拼一套「层」） */
export { formatFloorText }
