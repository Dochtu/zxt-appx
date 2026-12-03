/**
 * 学院总览的数据归一化 —— 从 pages/college/index.vue 的脚本段整体搬过来。
 *
 * 为什么单独成文件：
 *   这一页 95% 的复杂度是「后端返回体的形状不固定」：同一个字段可能叫 point1 / level1Count /
 *   oneLevelCount / 一级，外层还可能裹一层 data / result / overview / dept。
 *   处理它的手段是**按候选键列表逐个试**，也就是动态键索引（`source[key]`）。
 *   uni-app x 的 .uvue 脚本是 UTS（类型化）的，动态键索引容易在编译期卡住；
 *   而这套逻辑本身是纯数据搬运、与平台无关，放进普通 .js 既零风险又便于单测。
 *   页面因此只剩渲染 + 三个聚合结果。
 *
 * 另一个副作用是好的：等级计数这类「数字键对象」（{1:0,2:0...}）也一并留在这里，
 * 页面侧只拿到长度固定为 4 的数组，不必用数字去索引对象。
 */

/** 等级下标 1..4 → 中文。用数组而不是对象，避免页面侧出现数字键索引 */
export const LEVEL_TEXT = ['', '一级', '二级', '三级', '四级']

/** 按候选键顺序取第一个非空值 */
export function firstValue(source = {}, keys = [], fallback = '') {
  for (const key of keys) {
    const value = source[key]
    if (value !== undefined && value !== null && value !== '') return value
  }
  return fallback
}

/**
 * 数字归一。
 * ★ 空串 / null / undefined 必须落到 fallback：Number('') === 0，
 *   于是「接口没下发这个字段」会被读成「这个学院有 0 个检查点」，
 *   连带让 hasLevelStats 的判断恒真、本地兜底永不生效。
 */
export function toNumber(value, fallback = 0) {
  if (value === '' || value === null || value === undefined) return fallback
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
}

/**
 * 从任意包装形态里挖出检查点数组。
 * BFS 而不是递归：后端出现过 { data: { dept: { checkpointList: [...] } } } 这种三层包装。
 */
export function normalizeList(data) {
  const listKeys = ['list', 'rows', 'records', 'checkpointList', 'checkpoints', 'pointList', 'points', 'data']
  const nestedKeys = ['data', 'result', 'overview', 'dept', 'deptInfo', 'department']
  const queue = [data]

  while (queue.length) {
    const source = queue.shift()
    if (Array.isArray(source)) return source
    if (!source || typeof source !== 'object') continue

    for (const key of listKeys) {
      if (Array.isArray(source[key])) return source[key]
    }

    nestedKeys.forEach(key => {
      if (source[key] && typeof source[key] === 'object') queue.push(source[key])
    })
  }

  return []
}

/** 学院信息（名称/简介/部门 id），同样接受多层包装 */
export function normalizeOverviewInfo(data = {}, fallback = {}) {
  const candidates = [
    data && data.dept,
    data && data.deptInfo,
    data && data.department,
    data && data.deptData,
    data && data.data && data.data.dept,
    data && data.data && data.data.deptInfo,
    data && data.data && data.data.department,
    data
  ]
  const source = candidates.find(item => item && typeof item === 'object' && !Array.isArray(item)) || {}

  return {
    ...fallback,
    ...source,
    deptId: firstValue(source, ['deptId', 'dept_id', 'departmentId', 'department_id', 'id'], fallback.deptId),
    deptName: firstValue(source, ['deptName', 'dept_name', 'collegeName', 'academyName', 'name'], fallback.deptName),
    deptDesc: firstValue(source, ['deptDesc', 'deptIntroduction', 'description', 'introduction', 'remark'], fallback.deptDesc)
  }
}

/** 在任意深度里找第一个"包含这些键之一"的对象 */
export function findFirstObject(data = {}, keys = []) {
  const queue = [data]
  while (queue.length) {
    const source = queue.shift()
    if (!source || typeof source !== 'object' || Array.isArray(source)) continue

    if (keys.some(key => source[key] !== undefined && source[key] !== null)) {
      return source
    }

    Object.values(source).forEach(value => {
      if (value && typeof value === 'object') queue.push(value)
    })
  }
  return {}
}

/**
 * 概览统计。
 * 返回的 levelCounts 是**长度 4 的数组**（下标 0..3 对应 1..4 级），
 * 元素为 number 或 null（null = 后端没给，界面要回落到本地统计）。
 */
export function normalizeOverviewStats(data = {}) {
  const source = findFirstObject(data, [
    'checkpointTotal',
    'checkpointCount',
    'pointTotal',
    'pointCount',
    'total',
    'point1',
    'point2',
    'point3',
    'point4',
    'buildingTotal',
    'buildingCount',
    'dangerTotal',
    'dangerCount',
    'level1Count',
    'oneLevelCount'
  ])

  const levelCounts = [
    toNumber(firstValue(source, ['point1', 'level1Count', 'oneLevelCount', 'firstLevelCount', 'pointLevel1Count', '一级']), null),
    toNumber(firstValue(source, ['point2', 'level2Count', 'twoLevelCount', 'secondLevelCount', 'pointLevel2Count', '二级']), null),
    toNumber(firstValue(source, ['point3', 'level3Count', 'threeLevelCount', 'thirdLevelCount', 'pointLevel3Count', '三级']), null),
    toNumber(firstValue(source, ['point4', 'level4Count', 'fourLevelCount', 'fourthLevelCount', 'pointLevel4Count', '四级']), null)
  ]

  let pointTotal = 0
  let hasLevelStats = false
  for (let i = 0; i < 4; i++) {
    if (levelCounts[i] !== null) {
      hasLevelStats = true
      pointTotal += levelCounts[i]
    }
  }

  const relatedBuilding = Array.isArray(data.relatedBuilding) ? data.relatedBuilding : []
  const relatedDangerSource = dedupeDangerList(
    Array.isArray(data.relatedDangerSource) ? data.relatedDangerSource : []
  )

  return {
    buildingTotal: toNumber(
      firstValue(source, ['buildingTotal', 'buildingCount', 'buildingNum', 'buildingsCount']),
      relatedBuilding.length || null
    ),
    checkpointTotal: toNumber(
      firstValue(source, ['checkpointTotal', 'checkpointCount', 'pointTotal', 'pointCount', 'checkPointCount', 'total']),
      hasLevelStats ? pointTotal : null
    ),
    dangerTotal: toNumber(
      firstValue(source, ['dangerTotal', 'dangerCount', 'dangerSourceTotal', 'dangerSourceCount']),
      relatedDangerSource.length || null
    ),
    levelCounts
  }
}

export function dedupeDangerList(list = []) {
  const seen = new Set()
  return list.filter(item => {
    const name = firstValue(item, ['dangerName', 'dangerSourceName', 'name', 'title'])
    const id = firstValue(item, ['dangerId', 'dangerSourceId', 'id'])
    const key = name ? `name:${name}` : `id:${id}`
    if (!key || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** 概览里的危险源列表（同样有外层包装） */
export function normalizeOverviewDangerList(data = {}) {
  const candidates = [
    data && data.dangerSources,
    data && data.dangerSourceList,
    data && data.dangerList,
    data && data.dangers,
    data && data.relatedDangerSource,
    data && data.data && data.data.dangerSources,
    data && data.data && data.data.dangerSourceList,
    data && data.data && data.data.dangerList,
    data && data.data && data.data.dangers,
    data && data.data && data.data.relatedDangerSource
  ]

  return dedupeDangerList(candidates.find(Array.isArray) || [])
}

/** 楼宇列表（概览里带的那个，可能为空 → 页面回落到按检查点聚合） */
export function normalizeOverviewBuildingList(data = {}) {
  const candidates = [
    data && data.relatedBuilding,
    data && data.buildingList,
    data && data.buildings,
    data && data.data && data.data.relatedBuilding,
    data && data.data && data.data.buildingList,
    data && data.data && data.data.buildings
  ]
  const list = candidates.find(Array.isArray) || []

  return list.map(item => ({
    name: firstValue(item, ['buildingName', 'bCName', 'bcName', 'name'], '未命名楼宇'),
    checkpointCount: toNumber(firstValue(item, ['checkpointCount', 'pointCount', 'checkPointCount']), 0),
    levels: [1, 2, 3, 4].map(level => ({
      label: LEVEL_TEXT[level],
      count: toNumber(
        firstValue(item, [`point${level}`, `level${level}Count`, `pointLevel${level}Count`]),
        0
      )
    }))
  }))
}

/** 等级文本 → 1..4；识别不出返回 0 */
export function normalizeLevel(value) {
  if (value === undefined || value === null || value === '') return 0
  const text = String(value)
  if (text.includes('一')) return 1
  if (text.includes('二')) return 2
  if (text.includes('三')) return 3
  if (text.includes('四')) return 4

  const matched = text.match(/[1-4]/)
  return matched ? Number(matched[0]) : 0
}

/** 单个检查点归一化 */
export function normalizeCheckpoint(item = {}, fallback = {}) {
  const checkpointId = firstValue(item, ['checkpointId', 'checkpoint_id', 'id', 'pointId', 'checkPointId'])
  const checkpointName = firstValue(item, ['checkpointName', 'pointName', 'point_name', 'name'], '未命名检查点')
  const buildingName = firstValue(item, ['buildingName', 'bCName', 'bcName', 'building', 'building_id'], '未标注楼宇')
  const deptId = firstValue(item, ['deptId', 'dept_id', 'departmentId', 'department_id'], fallback.deptId)
  const deptName = firstValue(item, ['deptName', 'dept_name', 'collegeName', 'academyName'], fallback.deptName)
  const location = firstValue(item, ['checkpointLocation', 'checkLocation', 'check_location', 'location', 'roomName'])
  const level = normalizeLevel(
    firstValue(item, [
      'pointLevelId',
      'pointLevel',
      'checkpointLevel',
      'checkpointLevelId',
      'level',
      'levelId',
      'levelName'
    ])
  )

  return {
    ...item,
    checkpointId,
    checkpointName,
    buildingName,
    deptId,
    deptName,
    location,
    level
  }
}

export function normalizeDangerList(data) {
  if (Array.isArray(data)) return data
  const list =
    (data && data.list) ||
    (data && data.rows) ||
    (data && data.records) ||
    (data && data.dangerList) ||
    (data && data.dangers) ||
    (data && data.dangerSources) ||
    (data && data.dangerSourceList)
  return Array.isArray(list) ? list : []
}

export function readInlineDangerList(checkpoint = {}) {
  return normalizeDangerList(
    checkpoint.dangerSources ||
      checkpoint.dangerSourceList ||
      checkpoint.dangerList ||
      checkpoint.dangers
  )
}

export function normalizeDanger(item = {}, checkpoint = {}) {
  const name = firstValue(item, ['dangerName', 'dangerSourceName', 'name', 'title'], '未命名危险源')
  const level = firstValue(item, ['dangerLevel', 'riskLevel', 'levelName', 'level', 'risk_level'])
  const buildingName = firstValue(item, ['buildingName', 'bCName', 'bcName'], checkpoint.buildingName)
  const checkpointName = firstValue(item, ['checkpointName', 'pointName'], checkpoint.checkpointName)
  const location = firstValue(item, ['location', 'dangerLocation', 'position'], checkpoint.location)

  return {
    name,
    level,
    checkpointName,
    location: [buildingName, checkpointName, location].filter(Boolean).join(' · ')
  }
}

/** 限流并发：检查点可能几十个，一次性全打会在弱网下互相拖死 */
export async function runWithLimit(items, limit, worker) {
  const results = []
  let index = 0

  async function next() {
    const currentIndex = index
    index += 1
    if (currentIndex >= items.length) return
    results[currentIndex] = await worker(items[currentIndex], currentIndex)
    await next()
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, next)
  await Promise.all(workers)
  return results
}

/* ============ 聚合：页面只调这三个，不自己玩数字键 ============ */

/** 汇总卡片数据。stats 里为 null 的项才回落到本地统计 */
export function calcSummary(overviewStats, checkpoints, dangerSources) {
  const buildings = new Set(checkpoints.map(item => item.buildingName).filter(Boolean))
  const buildingTotal = overviewStats.buildingTotal
  const checkpointTotal = overviewStats.checkpointTotal
  const dangerTotal = overviewStats.dangerTotal
  return {
    buildingTotal: buildingTotal === null || buildingTotal === undefined ? buildings.size : buildingTotal,
    checkpointTotal:
      checkpointTotal === null || checkpointTotal === undefined ? checkpoints.length : checkpointTotal,
    dangerTotal: dangerTotal === null || dangerTotal === undefined ? dangerSources.length : dangerTotal
  }
}

/** 四级检查点计数。返回长度 4 的数组，下标 0..3 对应 1..4 级 */
export function buildLevelCounts(checkpoints, statLevelCounts) {
  const local = [0, 0, 0, 0]
  checkpoints.forEach(item => {
    if (item.level >= 1 && item.level <= 4) local[item.level - 1] += 1
  })

  const stats = Array.isArray(statLevelCounts) ? statLevelCounts : []
  return [0, 1, 2, 3].map(i => {
    const fromServer = stats[i]
    return fromServer === null || fromServer === undefined ? local[i] : fromServer
  })
}

/**
 * 概览卡四项（等级 → 文案 / 数值 / 配色类名）。
 * gapClass 给前三个补右间距 —— ucss 不支持 gap，四等分靠 flex:1 + 子元素 margin，
 * 最后一格不能带右间距，否则整行会右偏。
 */
export function buildLevelCards(levelCounts) {
  return [1, 2, 3, 4].map(level => ({
    key: `level-${level}`,
    label: `${LEVEL_TEXT[level]}检查点`,
    value: levelCounts[level - 1],
    className: `level-${level}`,
    gapClass: level < 4 ? 'level-card--gap' : ''
  }))
}

/**
 * 楼宇列表。
 * 优先按检查点聚合；没有检查点但概览带了楼宇时，用概览的（单楼宇且无计数时补上总数）。
 */
export function buildBuildingList(checkpoints, overviewBuildings, summary, levelCounts) {
  const buildings = Array.isArray(overviewBuildings) ? overviewBuildings : []

  if (!checkpoints.length && buildings.length) {
    if (buildings.length === 1 && !buildings[0].checkpointCount) {
      return [
        {
          ...buildings[0],
          checkpointCount: summary.checkpointTotal,
          levels: [1, 2, 3, 4].map(level => ({
            label: LEVEL_TEXT[level],
            count: levelCounts[level - 1]
          }))
        }
      ]
    }
    return buildings
  }

  const map = new Map()
  checkpoints.forEach(item => {
    const name = item.buildingName || '未标注楼宇'
    if (!map.has(name)) {
      map.set(name, { name, checkpointCount: 0, levelCounts: [0, 0, 0, 0] })
    }
    const building = map.get(name)
    building.checkpointCount += 1
    if (item.level >= 1 && item.level <= 4) {
      building.levelCounts[item.level - 1] += 1
    }
  })

  return Array.from(map.values())
    .map(item => ({
      name: item.name,
      checkpointCount: item.checkpointCount,
      levels: [1, 2, 3, 4].map(level => ({
        label: LEVEL_TEXT[level],
        count: item.levelCounts[level - 1]
      }))
    }))
    .sort((a, b) => b.checkpointCount - a.checkpointCount)
}
