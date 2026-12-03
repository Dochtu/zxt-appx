/**
 * 图片地址解析 —— 全 App 唯一实现（列表 / 详情 / 回复三处回显共用）。
 *
 * ★ 为什么要收口：改造前存在**两套互相矛盾**的拼接逻辑，同一张照片在列表能看、进详情就裂，
 *   或者反过来：
 *     · utils/task-list.js#buildImageUrl  → `${baseUrl}/profile/${cleanUrl}`
 *     · utils/task-detail.js#normalizeImages → 原样返回，一毫米都不拼
 *   而真实服务端返回的是**完整绝对地址**（2026-11-03 后端评审实测：
 *   `safety_issue_image` 31 条记录全为 `http(s)://…`，相对路径 0 条；
 *   `ResourcesConfig.addResourceHandlers()` 为空实现，`/profile/**` 根本不存在）。
 *   于是老列表逻辑对绝对地址原样放行（无害），老详情逻辑漏了补域名（有相对路径就裂），
 *   两套规则迟早会在某个分支上打架 —— 收口成一个实现是为了让"以后不会再分裂"。
 *
 * ★ 本模块的职责边界：
 *   - 只做「地址 → 可直接放进 <image src> 的字符串」这一件事，不判空业务语义、不落库；
 *   - 幂等：已经是 http(s) 的地址原样返回，所以对缓存里已解析过的数据再跑一遍不会出错
 *     （utils/task-detail.js 的缓存里存的就是归一化结果）。
 *   - 不动本地/内联地址：`data:image/png;base64,…`（手写签名）、`file://` / `content://` /
 *     `blob:`（拍照临时文件）、`/static/…`（包内资源）都必须原样返回，拼上域名反而全裂。
 *   - 不臆测路径前缀：相对路径只补域名，不再强加 `/profile/`（那个前缀在本系统不存在，
 *     拼出来必然是 404）。
 */

import config from '@/config'

/** 已是可直接访问的绝对地址 */
const HTTP_RE = /^https?:\/\//i
/** 协议相对地址：//host/path（后端走 CDN 时可能出现） */
const PROTOCOL_RELATIVE_RE = /^\/\//
/** 内联数据与设备本地文件：这些拼域名就废了 */
const INLINE_RE = /^(data|blob|file|content):/i

/**
 * 判定是否为「不该拼域名的本地地址」：
 *   - 包内静态资源 `/static/xxx.png`
 *   - uni-app x 运行目录 `_doc/` `_www/` `_downloads/` `_uni/`
 *   - 设备/系统绝对路径 `/storage/…` `/sdcard/…` `/data/…`、Windows 盘符 `D:\…`
 */
function isLocalPath(url) {
  if (INLINE_RE.test(url)) return true
  if (url.indexOf('/static/') === 0 || url.indexOf('static/') === 0) return true
  if (/^_(doc|www|downloads|uni)\//.test(url)) return true
  if (/^\/(storage|sdcard|mnt|data|system|private|var|tmp)\//.test(url)) return true
  if (/^[a-zA-Z]:[\\/]/.test(url)) return true
  return false
}

/** 统一成可比对的字符串：去首尾空白、反斜杠转正斜杠 */
function normalize(source) {
  if (source === undefined || source === null) return ''
  const text = String(source).trim()
  if (!text) return ''
  return text.replace(/\\/g, '/')
}

/** 需要转义的字符：空白、非 ASCII（中文文件名）、以及 URL 里非法的几个 */
const NEEDS_ENCODE_RE = /[\s"<>^`{|}]|[^\x20-\x7E]/

/**
 * 路径转义：中文文件名（如「现场照片.jpg」）与含空格的文件名必须编码，
 * 否则 Android 侧发出去的请求行不是合法 URI，表现为图片一直转圈/裂图。
 * 已含 `%XX` 的地址视为后端已编码，直接放行，避免二次编码（`%` → `%25`）。
 */
function encodePath(url) {
  if (/%[0-9A-Fa-f]{2}/.test(url)) return url
  if (!NEEDS_ENCODE_RE.test(url)) return url
  return encodeURI(url)
}

/**
 * 绝对地址的转义：**只编码路径部分，query 原样保留**。
 *
 * ★ 这一条是「浏览器能打开、App 打不开」最经典的成因：
 *   浏览器拿到含中文/空格的 URL 会自己转义（`现场照片.jpg` → `%E7%8E%B0…`），
 *   而 `<image>` 的 src 是原样交给原生网络栈的，非法字符会让请求直接失败、无任何提示。
 *   所以「浏览器直开 200」**不能**证明该地址能被 App 加载。
 *   query 不参与转义：MinIO/S3 预签名地址的 `X-Amz-Signature` 一旦被改动就 403。
 */
function encodeAbsoluteUrl(url) {
  if (/%[0-9A-Fa-f]{2}/.test(url)) return url
  if (!NEEDS_ENCODE_RE.test(url)) return url
  const cut = url.search(/[?#]/)
  const head = cut === -1 ? url : url.slice(0, cut)
  const tail = cut === -1 ? '' : url.slice(cut)
  return encodeURI(head) + tail
}

/**
 * 解析图片地址：绝对地址原样返回，相对路径补后端域名。
 *
 * ★ 2026-11-03 修正：原先会给相对路径强加 `/profile/` 前缀（按 RuoYi 默认静态映射猜的），
 *   但后端评审给出了实测结论 —— `ResourcesConfig.addResourceHandlers()` 是空实现，
 *   `/profile/**` 在本系统里**根本不存在**，且 `safety_issue_image` 表 31 条记录
 *   **全部是完整 http(s) 地址、相对路径 0 条**。
 *   也就是说那段前缀逻辑既无用、又会在真有相对路径时拼出一个 404 地址。
 *   现在改为「原样补域名」，不再臆测路径前缀。
 *
 * @param {string} source 后端返回的图片地址、data URL、或本地临时路径
 * @returns {string} 可直接用于 `<image src>` 的地址；空值返回 ''
 */
export function resolveImageUrl(source) {
  const url = normalize(source)
  if (!url) return ''

  // 1) 绝对地址 / 协议相对 —— 地址本身不动，只补路径转义
  if (HTTP_RE.test(url)) return logImageUrl(source, encodeAbsoluteUrl(url))
  if (PROTOCOL_RELATIVE_RE.test(url)) return logImageUrl(source, 'https:' + url)
  // 2) 内联数据 / 本地文件 —— 原样，拼域名或转义都会坏
  if (isLocalPath(url)) return logImageUrl(source, url)

  const base = String(config.baseUrl || '').trim().replace(/\/+$/, '')
  // baseUrl 未配置时不要把相对路径硬拼成半截地址，原样交出去，问题暴露在配置而不是显示
  if (!base) return logImageUrl(source, url)

  // 3) 相对路径只补域名，保留原路径结构（后端当前不返回相对路径，这里是防御性分支）
  const clean = url.replace(/^\/+/, '')
  return logImageUrl(source, encodePath(base + '/' + clean))
}

/**
 * 批量解析（保持顺序、剔除空值）。列表/详情里 `images` 数组统一走这里。
 * @param {Array<string>} list
 * @returns {Array<string>}
 */
export function resolveImageUrls(list) {
  if (!Array.isArray(list)) return []
  const resolved = []
  for (let i = 0; i < list.length; i++) {
    const url = resolveImageUrl(list[i])
    if (url) resolved.push(url)
  }
  return resolved
}

/**
 * 判断地址是否「已经在服务器上」—— 用于上传前跳过重复上传。
 *
 * ★ 与 resolveImageUrl 的区别：这里问的是「还需不需要传」，不是「能不能显示」。
 *   相对路径（如 `/profile/upload/…`）也算已在服务器上；拍照得到的
 *   `_doc/…`、`file://`、`content://` 才算待上传。
 *
 * @param {string} source
 * @returns {boolean}
 */
export function isRemoteImageUrl(source) {
  const url = normalize(source)
  if (!url) return false
  if (isLocalPath(url)) return false
  return true
}

/* ================================================================== *
 * 图片加载诊断（联调期开关：config.debugMedia）
 * ================================================================== *
 *
 * 用法：把 config.js 的 debugMedia 置为 true，跑一次有图页面，
 * 控制台 / logcat 里会得到三类行：
 *     [img] raw=… -> resolved=…      解析前后对照（证明是"地址不对"还是"地址对但加载失败"）
 *     [img] fail url=… err=…          <image> 触发 error（证明地址对、但网络/服务端拒绝）
 * 定位完把开关改回 false —— 这几行每个页面都会打，留着只会淹没真正的日志。
 */

/** 单次运行最多打印的解析条数，避免列表滚动时刷屏 */
const RESOLVE_LOG_LIMIT = 60
let resolveLogged = 0
/** 失败日志按 URL 去重，同一张图反复重试只报一次 */
const failedUrls = []

function logImageUrl(raw, resolved) {
  if (config.debugMedia === true && resolveLogged < RESOLVE_LOG_LIMIT) {
    resolveLogged++
    console.log('[img] raw=' + String(raw) + ' -> resolved=' + resolved)
  }
  return resolved
}

/**
 * 失败地址的真实 HTTP 状态探针。
 *
 * ★ 为什么需要：`<image>` 的 error 事件只给一句 errMsg（"fail" / "load fail"），
 *   **不给状态码**，于是「403 桶策略」「404 键名」「TLS 失败」「超时」在日志里长得一模一样，
 *   只能靠猜。这里用 uni.request 把同一地址再取一次，拿到 statusCode 就能直接定性。
 *
 * 只在 debugMedia=true 时执行，且全生命周一最多 5 次，避免拖慢页面。
 * 注意：uni.request 返回的是 RequestTask 不是 Promise（见 scripts/lint-appx.py E18），
 * 所以这里用回调而不是 .then。
 */
const PROBE_LIMIT = 5
let probedCount = 0

function probeImageUrl(url) {
  if (probedCount >= PROBE_LIMIT) return
  probedCount++
  uni.request({
    url,
    method: 'GET',
    timeout: 15000,
    success: (res) => {
      const header = (res && res.header) || {}
      const type = header['Content-Type'] || header['content-type'] || '?'
      console.warn('[img] probe status=' + res.statusCode + ' type=' + type + ' url=' + url)
    },
    fail: (err) => {
      const message = (err && (err.errMsg || err.message)) || ''
      console.warn('[img] probe fail err=' + message + ' url=' + url)
    }
  })
}

/**
 * 图片加载失败回调 —— 绑到 `<image @error>`，把「哪个地址、什么原因」落到日志里。
 *
 * ★ 这是区分四类故障的唯一手段：
 *   · 日志里根本没有这一行（只有 resolve 行）→ 地址非法/为空，图元没发请求（看尺寸/数据层）；
 *   · 有 fail 行 + probe status=403 → MinIO 桶策略/签名，服务端问题；
 *   · 有 fail 行 + probe status=404 → 键名不对（上传成功但地址不是最终地址）；
 *   · probe fail（无状态码）→ TLS/超时/DNS，网络层问题。
 *
 * @param {string} url 实际渲染用的地址
 * @param {any} event `<image>` 的 error 事件对象（App 端一般带 detail.errMsg）
 */
export function reportImageError(url, event) {
  if (config.debugMedia !== true) return
  const text = String(url || '')
  if (failedUrls.indexOf(text) > -1) return
  failedUrls.push(text)

  let reason = ''
  if (event && event.detail && event.detail.errMsg) reason = event.detail.errMsg
  else if (event && event.errMsg) reason = event.errMsg
  else reason = JSON.stringify(event)
  console.warn('[img] fail url=' + text + ' err=' + reason)

  probeImageUrl(text)
}
