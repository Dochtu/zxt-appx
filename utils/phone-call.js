/**
 * 电话号码清洗、校验与跳转系统拨号盘工具。
 *
 * 约定：
 * - Android / iOS 均通过 uni.makePhoneCall({ phoneNumber }) 拉起系统拨号界面并自动填入号码
 *   （Android 底层走 ACTION_DIAL，仅填入号码由用户确认呼出，无需 CALL_PHONE 敏感权限）。
 * - 若号码为空或已脱敏（包含 '*'），不发起拨号，避免把星号填入拨号盘。
 * - 若当前运行环境不支持拨号（如部分平板或桌面浏览器），自动降级复制号码到剪贴板。
 */

const MIN_DIAL_DIGITS = 5

/**
 * 从原始字段值提取首个可拨打号码（兼容手机号、区号-座机、带姓名混排文本）。
 * 含脱敏星号 '*' 的片段会被跳过。
 *
 * @param {any} raw
 * @returns {string} 清洗后的可拨打号码；不可拨打时返回 ''
 */
export function normalizePhoneNumber(raw) {
  if (raw === undefined || raw === null) return ''
  const text = String(raw).trim()
  if (!text) return ''

  // 统一全角连接符与空白
  const unified = text
    .replace(/[－—–]/g, '-')
    .replace(/[（]/g, '(')
    .replace(/[）]/g, ')')

  // 若整体就是脱敏号（如 138****1234）直接判定不可拨打
  if (/^\+?[\d\s\-()*]+$/.test(unified) && unified.indexOf('*') > -1) {
    return ''
  }

  // 按常见分隔符切分多号码（如 "13800138000/13900139000"、"张三 13800138000"）
  const segments = unified.split(/[/／,，;；\n\r]+/)
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i].trim()
    if (!seg || seg.indexOf('*') > -1) continue

    // 优先匹配连续电话串（允许 +、-、空格）
    const matches = seg.match(/\+?\d[\d\s-]{3,}\d/g)
    if (!matches || !matches.length) continue

    for (let j = 0; j < matches.length; j += 1) {
      const cleaned = matches[j].replace(/\s+/g, '').replace(/-+/g, '-').replace(/^-|-$/g, '')
      const digits = cleaned.replace(/\D/g, '')
      if (digits.length >= MIN_DIAL_DIGITS) {
        return cleaned
      }
    }
  }

  return ''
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

/**
 * 跳转系统拨号盘并自动填入手机号。
 *
 * @param {any} rawPhone
 * @param {{ label?: string }} [options]
 * @returns {Promise<{ ok: boolean, phoneNumber: string, fallback?: string, reason?: string }>}
 */
export function dialPhoneNumber(rawPhone, options = {}) {
  const phoneNumber = normalizePhoneNumber(rawPhone)
  if (!phoneNumber) {
    const rawText = rawPhone === undefined || rawPhone === null ? '' : String(rawPhone).trim()
    const tip = rawText.indexOf('*') > -1
      ? '该号码已脱敏，无法直接拨打'
      : '暂无可拨打的联系电话'
    if (typeof uni !== 'undefined' && typeof uni.showToast === 'function') {
      uni.showToast({ title: tip, icon: 'none' })
    }
    return Promise.resolve({ ok: false, phoneNumber: '', reason: tip })
  }

  if (typeof uni === 'undefined' || typeof uni.makePhoneCall !== 'function') {
    return Promise.resolve({ ok: false, phoneNumber, reason: 'dialer_unavailable' })
  }

  return new Promise((resolve) => {
    try {
      uni.makePhoneCall({
        phoneNumber,
        success: () => {
          resolve({ ok: true, phoneNumber })
        },
        fail: (err) => {
          const errMsg = String((err && (err.errMsg || err.message)) || '')
          // 用户主动取消拨号弹窗不视为错误，也不弹出失败提示
          if (/cancel/i.test(errMsg)) {
            resolve({ ok: false, phoneNumber, reason: 'cancelled' })
            return
          }
          // 降级复制号码到剪贴板，方便在无拨号能力的设备上手动拨打
          if (typeof uni.setClipboardData === 'function') {
            uni.setClipboardData({
              data: phoneNumber,
              success: () => {
                if (typeof uni.showToast === 'function') {
                  uni.showToast({ title: '已复制号码：' + phoneNumber, icon: 'none' })
                }
                resolve({ ok: false, phoneNumber, fallback: 'clipboard', reason: errMsg || 'makePhoneCall_failed' })
              },
              fail: () => {
                if (typeof uni.showToast === 'function') {
                  uni.showToast({ title: '无法拉起拨号，请手动拨打 ' + phoneNumber, icon: 'none' })
                }
                resolve({ ok: false, phoneNumber, reason: errMsg || 'makePhoneCall_failed' })
              }
            })
            return
          }
          resolve({ ok: false, phoneNumber, reason: errMsg || 'makePhoneCall_failed' })
        }
      })
    } catch (e) {
      resolve({ ok: false, phoneNumber, reason: (e && e.message) || 'makePhoneCall_exception' })
    }
  })
}
