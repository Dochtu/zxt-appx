function decodeValue(value = '') {
  let current = String(value || '')

  for (let i = 0; i < 2; i += 1) {
    try {
      const decoded = decodeURIComponent(current)
      if (decoded === current) break
      current = decoded
    } catch (e) {
      break
    }
  }

  return current
}

function readDeptId(source = {}) {
  const keys = ['deptId', 'dept_id', 'departmentId', 'department_id']
  for (const key of keys) {
    if (source[key] !== undefined && source[key] !== null && source[key] !== '') {
      return source[key]
    }
  }

  const matchedKey = Object.keys(source).find(key => (
    ['deptid', 'dept_id', 'departmentid', 'department_id'].includes(String(key).toLowerCase())
  ))

  return matchedKey ? source[matchedKey] : ''
}

function readQrType(source = {}) {
  const value = source.type || source.qrType || source.codeType || source.bizType || ''
  return String(value).trim().toLowerCase()
}

function readGenericId(source = {}) {
  const keys = ['id', 'ID', 'Id']
  for (const key of keys) {
    if (source[key] !== undefined && source[key] !== null && source[key] !== '') {
      return source[key]
    }
  }
  return ''
}

function hasCheckpointId(source = {}) {
  const keys = ['checkpointId', 'checkpoint_id', 'pointId', 'checkPointId', 'checkpoint_id', 'scannedCheckpointId']
  return keys.some(key => source[key] !== undefined && source[key] !== null && source[key] !== '')
}

function readDeptIdFromText(text = '') {
  const decodedText = decodeValue(text)

  const paramMatched = decodedText.match(/(?:^|[?&#&,;，；\s])(?:deptId|dept_id|departmentId|department_id)\s*[=:：]\s*([^&#,;，；\s]+)/i)
  if (paramMatched) return decodeValue(paramMatched[1]).replace(/^['"]|['"]$/g, '')

  const jsonLikeMatched = decodedText.match(/["']?(?:deptId|dept_id|departmentId|department_id)["']?\s*[=:：]\s*["']?([^"',，；;}\]\s]+)/i)
  if (jsonLikeMatched) return decodeValue(jsonLikeMatched[1]).replace(/^['"]|['"]$/g, '')

  const pathMatched = decodedText.match(/\/scanDeptQr\/([^/?#&\s]+)/i)
  if (pathMatched) return decodeValue(pathMatched[1])

  return ''
}

function readGenericIdFromDeptQrText(text = '') {
  if (!isDeptQrText(text)) return ''

  const decodedText = decodeValue(text)
  const matched = decodedText.match(/(?:^|[?&#&,;，；\s])id\s*[=:：]\s*([^&#,;，；\s]+)/i)
  return matched ? decodeValue(matched[1]).replace(/^['"]|['"]$/g, '') : ''
}

function isDeptQrText(text = '') {
  const normalizedText = decodeValue(text).toLowerCase()
  return normalizedText.includes('scandeptqr') || normalizedText.includes('/system/dept/')
}

function parseJson(text = '') {
  try {
    return JSON.parse(text)
  } catch (e) {
    return null
  }
}

function findDeptQrInObject(source, depth = 0) {
  if (!source || depth > 4) return null

  if (typeof source === 'string') {
    if (isDeptQrText(source) || /dept_?id\s*[=:：]|department_?id\s*[=:：]/i.test(source)) {
      return parseScanDeptQrResult(source)
    }
    return null
  }

  if (Array.isArray(source)) {
    for (const item of source) {
      const result = findDeptQrInObject(item, depth + 1)
      if (result) return result
    }
    return null
  }

  if (typeof source !== 'object') return null

  const qrType = readQrType(source)
  const genericId = readGenericId(source)
  if (qrType === 'dept' && genericId) {
    return { deptId: String(genericId) }
  }
  if (qrType === 'point' || qrType === 'checkpoint') {
    return null
  }

  const directDeptId = readDeptId(source)
  if (directDeptId && !hasCheckpointId(source)) {
    return { deptId: String(directDeptId) }
  }

  for (const value of Object.values(source)) {
    const result = findDeptQrInObject(value, depth + 1)
    if (result) return result
  }

  return null
}

export function parseScanDeptQrResult(result = '') {
  const text = decodeValue(result).trim()
  if (!text) return null

  const jsonData = parseJson(text)
  if (jsonData && typeof jsonData === 'object') {
    const objectResult = findDeptQrInObject(jsonData)
    if (objectResult) return objectResult
  }

  try {
    const url = new URL(text, 'http://localhost')
    const urlText = `${url.pathname}${url.search}${url.hash}`
    const deptId = (
      url.searchParams.get('deptId') ||
      url.searchParams.get('dept_id') ||
      url.searchParams.get('departmentId') ||
      url.searchParams.get('department_id') ||
      (isDeptQrText(urlText) ? url.searchParams.get('id') : '') ||
      readDeptIdFromText(urlText)
    )
    if (deptId && isDeptQrText(urlText)) return { deptId: String(deptId) }
  } catch (e) {}

  if (isDeptQrText(text)) {
    const deptId = readDeptIdFromText(text) || readGenericIdFromDeptQrText(text)
    if (deptId) return { deptId: String(deptId) }
  }

  if (/dept_?id\s*[=:：]|department_?id\s*[=:：]/i.test(text) && !/checkpoint_?id\s*[=:：]|pointId\s*[=:：]/i.test(text)) {
    const deptId = readDeptIdFromText(text)
    if (deptId) return { deptId: String(deptId) }
  }

  return null
}

export function buildCollegeOverviewUrl(deptId) {
  return `/pages/college/index?deptId=${encodeURIComponent(deptId)}`
}

export function parseBareScanId(result = '') {
  const text = decodeValue(result).trim()
  return /^\d{6,}$/.test(text) ? text : ''
}
