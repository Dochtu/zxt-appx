/**
 * 「我的 → 常用设置」菜单构建与右侧状态摘要纯函数（方案 A）。
 *
 * 保持零运行时依赖（不引 uni / vue / store），便于多端复用与 VM 回归测试。
 */

/**
 * 去除版本号首尾空白与前缀 v/V，避免拼出 "vv2.0.6"。
 * @param {*} raw
 * @returns {string}
 */
export function normalizeDisplayVersion(raw) {
  if (raw === undefined || raw === null) return ''
  const cleaned = String(raw).trim().replace(/^[vV]\s*/, '').trim()
  return cleaned === '-' ? '' : cleaned
}

/**
 * 计算「检查更新」行右侧状态文案与视觉语义。
 *
 * tone 取值：
 * - 'muted'  常规浅灰文字（如 v2.0.6）
 * - 'accent' 品牌蓝强调文字（检查中 / 下载进度 / 待安装）
 * - 'badge'  品牌蓝浅底胶囊（发现新版本）
 *
 * @param {*} localVersion
 * @param {Object} [state]
 * @returns {{ text: string, tone: string }}
 */
export function resolveMineUpdateSummary(localVersion, state = {}) {
  const localVer = normalizeDisplayVersion(localVersion)
  const s = state && typeof state === 'object' ? state : {}

  if (s.checking === true) {
    return { text: '检查中...', tone: 'accent' }
  }

  if (s.status === 'downloading') {
    const num = Number(s.progress)
    const pct = Number.isFinite(num) ? Math.max(0, Math.min(100, Math.round(num))) : 0
    return { text: '下载中 ' + pct + '%', tone: 'accent' }
  }

  if (s.status === 'ready' || s.status === 'installing') {
    return {
      text: s.platform === 'ios' ? '更新中' : '待安装',
      tone: 'accent'
    }
  }

  const remoteVer = normalizeDisplayVersion(s.remoteVersionName)
  if (remoteVer && remoteVer !== localVer) {
    return { text: '新版本 v' + remoteVer, tone: 'badge' }
  }

  return {
    text: localVer ? ('v' + localVer) : '',
    tone: 'muted'
  }
}

/**
 * 构建「我的 → 常用设置」当前可见菜单列表。
 *
 * @param {Object} [ctx]
 * @param {boolean} [ctx.signedIn=false]
 * @param {number} [ctx.unitCount=0]
 * @param {boolean} [ctx.canSwitchUnit=false]
 * @param {boolean} [ctx.watermarkEnabled=true]
 * @param {boolean} [ctx.nfcEnabled=false]
 * @param {string} [ctx.localVersion='']
 * @param {Object} [ctx.updateState={}]
 * @returns {Array<{ key: string, title: string, icon: string, value: string, valueTone: string }>}
 */
export function buildMineMenuItems(ctx = {}) {
  const signedIn = !!ctx.signedIn
  const rawCount = Number(ctx.unitCount)
  const unitCount = Number.isFinite(rawCount) && rawCount > 0 ? Math.floor(rawCount) : 0
  const showIdentity = signedIn && (unitCount > 1 || !!ctx.canSwitchUnit)
  const watermarkOn = ctx.watermarkEnabled !== false
  const showNfc = signedIn && !!ctx.nfcEnabled
  const updateSummary = resolveMineUpdateSummary(ctx.localVersion, ctx.updateState)

  const items = []

  if (showIdentity) {
    items.push({
      key: 'identity',
      title: '身份切换',
      icon: 'people',
      value: unitCount > 1 ? ('可切换 (' + unitCount + ')') : '可切换',
      valueTone: 'badge'
    })
  }

  items.push({
    key: 'watermark',
    title: '水印设置',
    icon: 'edit',
    value: watermarkOn ? '已开启' : '已关闭',
    valueTone: watermarkOn ? 'accent' : 'muted'
  })

  if (showNfc) {
    items.push({
      key: 'nfc',
      title: 'NFC 标签录入',
      icon: 'nfc',
      value: '',
      valueTone: 'muted'
    })
  }

  if (signedIn) {
    items.push({
      key: 'pwd',
      title: '修改密码',
      icon: 'password',
      value: '',
      valueTone: 'muted'
    })
  }

  items.push({
    key: 'update',
    title: '检查更新',
    icon: 'refresh',
    value: updateSummary.text,
    valueTone: updateSummary.tone
  })

  items.push({
    key: 'about',
    title: '关于我们',
    icon: 'info',
    value: '协议与政策',
    valueTone: 'muted'
  })

  return items
}
