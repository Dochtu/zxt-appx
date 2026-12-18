/**
 * 电话号码清洗与校验纯函数（零平台依赖，便于 Node VM 回归测试直接加载）。
 */

const MIN_DIAL_DIGITS = 5

/**
 * 从原始字段值提取全部可拨打号码（兼容手机号、区号-座机、带姓名或多号码混排文本）。
 * 含脱敏星号 '*' 的片段会被跳过。
 *
 * @param {any} raw
 * @returns {string[]} 清洗后的可拨打号码去重列表
 */
export function extractPhoneNumbers(raw) {
  if (raw === undefined || raw === null) return []
  const text = String(raw).trim()
  if (!text) return []

  // 统一全角连接符与空白
  const unified = text
    .replace(/[－—–]/g, '-')
    .replace(/[（]/g, '(')
    .replace(/[）]/g, ')')

  // 若整体就是脱敏号（如 138****1234）直接判定不可拨打
  if (/^\+?[\d\s\-()*]+$/.test(unified) && unified.indexOf('*') > -1) {
    return []
  }

  const out = []
  const seen = new Set()

  // 按常见分隔符切分多号码（如 "13800138000/13900139000"、"张三 13800138000、李四 13900139000"）
  const segments = unified.split(/[/／,，、;；\n\r]+/)
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i].trim()
    if (!seg || seg.indexOf('*') > -1) continue

    // 优先匹配连续电话串（允许 +、-、空格）
    const matches = seg.match(/\+?\d[\d\s-]{3,}\d/g)
    if (!matches || !matches.length) continue

    for (let j = 0; j < matches.length; j += 1) {
      const cleaned = matches[j].replace(/\s+/g, '').replace(/-+/g, '-').replace(/^-|-$/g, '')
      const digits = cleaned.replace(/\D/g, '')
      if (digits.length >= MIN_DIAL_DIGITS && !seen.has(cleaned)) {
        seen.add(cleaned)
        out.push(cleaned)
      }
    }
  }

  return out
}

/**
 * 从原始字段值提取首个可拨打号码（兼容手机号、区号-座机、带姓名混排文本）。
 * 含脱敏星号 '*' 的片段会被跳过。
 *
 * @param {any} raw
 * @returns {string} 清洗后的可拨打号码；不可拨打时返回 ''
 */
export function normalizePhoneNumber(raw) {
  const list = extractPhoneNumbers(raw)
  return list.length ? list[0] : ''
}

/**
 * 转换为系统拨号盘 / tel: URI 安全的纯拨号串（保留前导 + 与数字，去掉座机短横线等连接符，
 * 避免部分 Android 定制系统或 iOS URL(string:) 因连接符静默拒绝拉起拨号盘）。
 *
 * @param {any} rawPhone
 * @returns {string}
 */
export function toTelDialTarget(rawPhone) {
  const normalized = normalizePhoneNumber(rawPhone)
  if (!normalized) return ''
  const hasPlus = normalized.charAt(0) === '+'
  const digits = normalized.replace(/\D/g, '')
  if (!digits) return ''
  return hasPlus ? '+' + digits : digits
}

/**
 * 判断原始值是否包含可拨打的电话号码。
 *
 * @param {any} raw
 * @returns {boolean}
 */
export function isDialablePhone(raw) {
  return Boolean(normalizePhoneNumber(raw))
}

/**
 * 从多个候选字段中提取首个可拨打电话。
 *
 * @param {Object} source
 * @param {string[]} fields
 * @returns {string}
 */
export function pickPhoneField(source, fields = []) {
  if (!source || typeof source !== 'object') return ''
  for (let i = 0; i < fields.length; i += 1) {
    const phone = normalizePhoneNumber(source[fields[i]])
    if (phone) return phone
  }
  return ''
}
