/**
 * 账号自有单位身份领域工具（登录选单位 & APP 内单位身份切换）。
 *
 * 保持纯函数，不依赖 store / request，避免循环依赖。
 */

function normalizeTextList(list) {
  if (!Array.isArray(list)) return []
  const seen = {}
  const out = []
  list.forEach((item) => {
    if (item === undefined || item === null) return
    const text = String(item).trim()
    if (!text || seen[text]) return
    seen[text] = true
    out.push(text)
  })
  return out
}

/**
 * 归一化后端返回的 unitIdentities（保留字符串型 deptId 防止 64 位长整型精度丢失）。
 * @param {*} list
 * @returns {Array<{ deptId: string, deptName: string, positions: string[], roleNames: string[] }>}
 */
export function normalizeUnitIdentities(list) {
  if (!Array.isArray(list)) return []
  const seen = {}
  const out = []
  list.forEach((item) => {
    if (!item || typeof item !== 'object') return
    const rawId = item.deptId
    if (rawId === undefined || rawId === null) return
    const deptId = String(rawId).trim()
    if (!deptId || seen[deptId]) return
    seen[deptId] = true
    const deptName = item.deptName === undefined || item.deptName === null
      ? ''
      : String(item.deptName).trim()
    out.push({
      deptId,
      deptName: deptName || `单位(${deptId})`,
      positions: normalizeTextList(item.positions),
      roleNames: normalizeTextList(item.roleNames)
    })
  })
  return out
}

/**
 * 按 deptId 查找账号下的对应单位身份对象。
 * @param {*} unitIdentities
 * @param {*} deptId
 * @returns {{ deptId: string, deptName: string, positions: string[], roleNames: string[] }|null}
 */
export function findUnitIdentity(unitIdentities, deptId) {
  const target = deptId === undefined || deptId === null ? '' : String(deptId).trim()
  if (!target) return null
  const list = normalizeUnitIdentities(unitIdentities)
  return list.find(item => item.deptId === target) || null
}

/**
 * 构建 APP 内切换身份弹窗的选项列表。
 * 若服务端暂未返回 unitIdentities，则用当前 deptId / deptName 兜底构造单条展示项。
 * @param {*} unitIdentities
 * @param {*} currentDeptId
 * @param {string} [fallbackDeptName]
 * @returns {Array<{ deptId: string, deptName: string, positions: string[], roleNames: string[], isCurrent: boolean }>}
 */
export function buildUnitSwitchOptions(unitIdentities, currentDeptId, fallbackDeptName = '') {
  const currentId = currentDeptId === undefined || currentDeptId === null ? '' : String(currentDeptId).trim()
  const list = normalizeUnitIdentities(unitIdentities)
  if (list.length) {
    return list.map(item => ({
      ...item,
      isCurrent: !!currentId && item.deptId === currentId
    }))
  }
  if (!currentId) return []
  const name = fallbackDeptName === undefined || fallbackDeptName === null ? '' : String(fallbackDeptName).trim()
  return [
    {
      deptId: currentId,
      deptName: name || `单位(${currentId})`,
      positions: [],
      roleNames: [],
      isCurrent: true
    }
  ]
}

/**
 * 格式化单位身份中的职位列表文案。
 * @param {*} unit
 * @returns {string}
 */
export function formatUnitPositions(unit) {
  if (!unit || !Array.isArray(unit.positions) || !unit.positions.length) return ''
  return normalizeTextList(unit.positions).join('、')
}
