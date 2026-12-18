/**
 * 头像地址解析与本地化 —— 全 App 唯一实现。
 *
 * 为什么要收口：头像地址在不同接口里出现过三种形态，历史上 store 与头像页各写一份，
 * 结果「后端已保存、界面显示默认头像」：
 *   1. 后端直接返回字符串：`{ code:200, data:"/profile/avatar/2026/10/30/x.png" }`（R<String>）
 *   2. 返回对象：`{ code:200, data:{ imgUrl:"..." } }`
 *   3. RuoYi 原生：`{ code:200, imgUrl:"..." }`
 * 三种都必须能取到值；取不到才回落默认头像。
 */
import config from '@/config'
import { isHttp, isEmpty } from '@/utils/validate'
import { getCanvasRendering, exportCanvasDataUrl, dataUrlToFile } from '@/utils/canvas'

/**
 * 默认头像地址。
 *
 * 迁移改动：老工程写的是 `import defAva from '@/static/images/profile.jpg'`（打包器式资源导入），
 * uni-app x 里 static 下的文件不是可 import 的模块，改为运行时字符串路径。
 * 比较语义不变 —— DEFAULT_AVATAR 仍是同一个字符串常量，用于判断「是否回落了默认头像」。
 */
const defAva = '/static/images/profile.jpg'

/** 默认头像地址：外部分辨「解析到了真实地址」还是「回落了默认头像」时用。 */
export const DEFAULT_AVATAR = defAva

/** 旧版默认图片仅作缺省标记；展示时由 app-user-avatar 绘制姓名。 */
export function isDefaultAvatar(source) {
  const raw = pickAvatarRaw(source)
  return isEmpty(raw) || raw === defAva
}

/** 保留完整姓名；较长姓名分两行，字号随每行字数缩小。 */
export function getNameAvatarLayout(name) {
  const value = name == null ? '' : String(name).trim()
  const chars = Array.from(value || '用户')
  const columns = chars.length > 4 ? Math.ceil(chars.length / 2) : chars.length
  const text = chars.length > 4
    ? chars.slice(0, columns).join('') + '\n' + chars.slice(columns).join('')
    : chars.join('')
  return { text, fontScale: Math.min(0.36, 0.8 / columns) }
}

const HTTP_RE = /^https?:\/\//i
const PROTOCOL_RELATIVE_RE = /^\/\//
const LOCAL_SCHEME_RE = /^(data|blob|file|unifile|content|internal|wxfile|ph|assets-library):/i

/**
 * 判定是否为设备本地路径 / 内联资源 / 包内静态资源（不可拼接后端 baseUrl）。
 * 例如裁剪落盘的 `unifile://usr/avatar-*.png`、`/data/user/0/...`、`file://...`、`_doc/...`。
 */
function isLocalAvatarPath(url) {
  if (LOCAL_SCHEME_RE.test(url)) return true
  if (url.indexOf('/static/') === 0 || url.indexOf('static/') === 0) return true
  if (/^_(doc|www|downloads|uni)\//.test(url)) return true
  if (/^\/(storage|sdcard|mnt|data|system|private|var|tmp|Users|Applications|saved)\//.test(url)) return true
  if (/^[a-zA-Z]:[\\/]/.test(url)) return true
  return false
}

/** 从「字符串 / 接口响应体」中取出头像原始地址；取不到返回 ''。 */
function pickAvatarRaw(source) {
  if (isEmpty(source)) return ''
  if (typeof source === 'string') return String(source).trim()

  const data = source && source.data
  const candidates = [
    typeof data === 'string' ? data : '',      // R<String>
    data && typeof data === 'object' ? data.imgUrl : '',
    data && typeof data === 'object' ? data.url : '',
    data && typeof data === 'object' ? data.avatar : '',
    source.imgUrl,
    source.url,
    source.avatar,
    source.path
  ]
  const found = candidates.find(value => typeof value === 'string' && value.trim() !== '')
  return found ? found.trim() : ''
}

/**
 * 解析头像地址：空值回落默认头像，本地预览路径原样保留，相对路径补齐后端域名。
 * @param {string|object} source 头像字符串，或整个上传/查询响应体
 * @returns {string} 可直接用于 <image src> 的地址
 */
export function resolveAvatarUrl(source) {
  const raw = pickAvatarRaw(source)
  if (isEmpty(raw) || raw === defAva) return defAva
  if (isLocalAvatarPath(raw)) return raw
  if (HTTP_RE.test(raw) || isHttp(raw)) return raw
  if (PROTOCOL_RELATIVE_RE.test(raw)) return 'https:' + raw
  // 相对路径补齐域名；baseUrl 若已含 context-path 也在此一并带出（不要在别处再拼一次）
  const base = String(config.baseUrl || '').replace(/\/+$/, '')
  return base + (raw.charAt(0) === '/' ? raw : '/' + raw)
}

/**
 * 确保拿到「本地文件路径」。
 * App 端先将网络头像落到本地，再交给画布解码。
 * @param {string} src 网络或本地地址
 * @returns {Promise<string>} 本地临时文件路径
 */
export function ensureLocalImagePath(src) {
  return new Promise((resolve, reject) => {
    if (isEmpty(src)) {
      reject(new Error('缺少图片地址'))
      return
    }
    const normalized = String(src).trim()
    if (isLocalAvatarPath(normalized) || !HTTP_RE.test(normalized)) {
      resolve(normalized)
      return
    }
    uni.downloadFile({
      url: src,
      success: (res) => {
        if (res && res.statusCode === 200 && res.tempFilePath) {
          resolve(res.tempFilePath)
        } else {
          reject(new Error(`头像下载失败(${(res && res.statusCode) || '未知状态'})`))
        }
      },
      fail: () => reject(new Error('头像下载失败，请检查网络'))
    })
  })
}

function loadAvatarImage(canvasContext, src) {
  return new Promise((resolve, reject) => {
    const image = canvasContext.createImage()
    const timer = setTimeout(() => reject(new Error('图片解码超时，请重新选择')), 5000)
    image.onload = () => {
      clearTimeout(timer)
      resolve(image)
    }
    image.onerror = () => {
      clearTimeout(timer)
      reject(new Error('图片解码失败，请重新选择'))
    }
    try {
      image.src = src
    } catch (error) {
      clearTimeout(timer)
      reject(error)
    }
  })
}

/** 裁剪坐标与画布布局均使用预览区域的 CSS 像素。 */
export async function cropAvatarImage(canvasId, src, crop) {
  const { canvasContext, ctx, canvas } = await getCanvasRendering(canvasId)
  const image = await loadAvatarImage(canvasContext, src)

  // App 画布的实际像素数与预览的 CSS 尺寸不同（例如 273px 对应 956 个像素）。
  const width = Math.round(canvas.width)
  const height = Math.round(canvas.height)
  if (!(width > 0 && height > 0)) throw new Error('画布尺寸无效，请重试')
  const scaleX = width / crop.width
  const scaleY = height / crop.height
  ctx.clearRect(0, 0, width, height)
  ctx.drawImage(image, -crop.left * scaleX, -crop.top * scaleY,
    crop.imageWidth * scaleX, crop.imageHeight * scaleY)
  if (typeof ctx.draw === 'function') ctx.draw()

  const pixels = ctx.getImageData(0, 0, width, height).data
  // 检查透明度，保留真正的纯白图片。
  for (let alpha = 3; alpha < pixels.length; alpha += 4) {
    if (pixels[alpha] > 0) {
      return dataUrlToFile(exportCanvasDataUrl(canvasContext), 'avatar-' + Date.now() + '.png')
    }
  }
  throw new Error('裁剪结果为空，请重新选择图片或调整裁剪范围')
}
