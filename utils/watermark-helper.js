import { getCanvasRendering, exportCanvasDataUrl, dataUrlToFile } from '@/utils/canvas'

/**
 * 水印实现版本标记（模块加载时打一次）。
 *
 * ★ 留着有用，别删：水印开关是**运行时读配置**，所以"关掉水印就正常"这个对照实验
 *   在旧包里同样成立 —— 光看开关行为无法判断手上是不是带修复的包。
 *   联调时在 logcat 里搜这一行，能立刻确认装的是哪一版：
 *     `[watermark] helper v3`
 *   没有这一行 = 还是旧包，先重装再谈别的。
 *
 *   v2 → v3 的差别：v2 还在本地 canvas 上画（带 createImage/4MP/空白判定三层防护），
 *   v3 起本地 canvas 整条链路停用，水印改由服务端在保存时合成，
 *   前端只负责用 buildWatermarkPayload() 产出四行文本随上传一起提交。
 *
 *   v3 → v3.1：接上后端响应里的 `watermarked` 布尔字段（body 同级兄弟字段），
 *   后端明确没叠水印时提示用户，并记录样本地址便于排查。契约见
 *   docs/后端水印叠加方案.md §2.5。
 */
const WATERMARK_HELPER_VERSION = 'v3.1 (水印服务端合成 + watermarked 标记三态)'
console.log('[watermark] helper ' + WATERMARK_HELPER_VERSION)

export const WATERMARK_STORAGE_KEY = 'watermark_settings'

export const DEFAULT_WATERMARK_FIELDS = [
  { key: 'teamName', label: '团队名称' },
  { key: 'userName', label: '用户名称' },
  { key: 'datetime', label: '时间' },
  { key: 'location', label: '位置' }
]

export const DEFAULT_WATERMARK_DATA = {
  teamName: '',
  userName: '',
  location: '',
  datetime: ''
}

export const DEFAULT_WATERMARK_STYLE = {
  fontSize: 20,
  textColor: '#ffffff',
  bgOpacity: 0,
  position: 'bottom-left'
}

/**
 * 生成当前时间字符串
 */
export function getNowDatetime() {
  const now = new Date()
  const p = n => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())} ${p(now.getHours())}:${p(now.getMinutes())}:${p(now.getSeconds())}`
}

export function cloneWatermarkDefaults() {
  return {
    watermarkEnabled: true,
    watermarkData: { ...DEFAULT_WATERMARK_DATA },
    watermarkStyle: { ...DEFAULT_WATERMARK_STYLE },
    watermarkFields: DEFAULT_WATERMARK_FIELDS.map(field => ({ ...field })),
    customFields: []
  }
}

export function normalizeWatermarkSettings(settings = {}) {
  const defaults = cloneWatermarkDefaults()
  return {
    watermarkEnabled: settings.watermarkEnabled ?? defaults.watermarkEnabled,
    watermarkData: {
      ...defaults.watermarkData,
      ...(settings.watermarkData || {})
    },
    watermarkStyle: {
      ...defaults.watermarkStyle,
      ...(settings.watermarkStyle || {})
    },
    watermarkFields: Array.isArray(settings.watermarkFields) && settings.watermarkFields.length
      ? settings.watermarkFields.map(field => ({ ...field }))
      : defaults.watermarkFields,
    customFields: Array.isArray(settings.customFields)
      ? settings.customFields.map(field => ({ ...field }))
      : []
  }
}

export function getStoredWatermarkSettings() {
  try {
    return normalizeWatermarkSettings(uni.getStorageSync(WATERMARK_STORAGE_KEY) || {})
  } catch (e) {
    return cloneWatermarkDefaults()
  }
}

export function saveWatermarkSettings(settings) {
  const normalized = normalizeWatermarkSettings(settings)
  uni.setStorageSync(WATERMARK_STORAGE_KEY, normalized)
  return normalized
}

/**
 * 生成水印文本行数组
 * @param {object}  watermarkData      - { teamName, userName, datetime, location }
 * @param {array}   customFields       - [{ value }]
 * @param {string}  checkpointLocation - 检查点位置（publishtask 传入）
 * @param {array}   fields             - [{ key, label }] 字段排序（watermark 页面传入）
 */
export function getWatermarkLines(watermarkData, customFields, checkpointLocation, fields) {
  const savedSettings = getStoredWatermarkSettings()
  const wData = {
    ...savedSettings.watermarkData,
    ...(watermarkData || {})
  }
  const wCustom = customFields || savedSettings.customFields || []
  // 检查点位置优先级最高（由扫码获取的场景位置）
  if (checkpointLocation) wData.location = checkpointLocation
  // datetime 优先用已有的（如 watermark 页面 timer 更新的），否则生成新的
  if (!wData.datetime) wData.datetime = getNowDatetime()

  const lines = []
  const wFields = fields || savedSettings.watermarkFields

  if (wFields && wFields.length) {
    // 按 watermarkFields 定义的顺序生成
    wFields.forEach(f => {
      const val = f.key === 'datetime' ? wData.datetime : (wData[f.key] || '')
      if (val) lines.push(val)
    })
  } else {
    // 默认固定顺序
    if (wData.teamName) lines.push(wData.teamName)
    if (wData.userName)  lines.push(wData.userName)
    lines.push(wData.datetime)
    if (wData.location)  lines.push(wData.location)
  }

  wCustom.forEach(f => { if (f.value && f.value.trim()) lines.push(f.value.trim()) })

  return lines
}

function getTextAlign(position) {
  return position && position.includes('right') ? 'right' : 'left'
}

function getMaxTextWidth(lines, fontSize) {
  const longestLength = Math.max(...lines.map(line => String(line).length), 1)
  return Math.min(900, Math.max(220, longestLength * fontSize + 40))
}

function getWatermarkOrigin(position, targetWidth, blockWidth, firstLineY, padding) {
  const isRight = position && position.includes('right')
  return {
    x: isRight ? targetWidth - padding : padding,
    y: firstLineY,
    rectX: isRight ? targetWidth - padding - blockWidth : padding - 10
  }
}

/**
 * 水印渲染的兜底超时。
 * canvas 的 draw / canvasToTempFilePath 回调在部分机型、以及页面切后台后会不再触发，
 * 外层 Promise 就永远悬着 —— 上传进度条一直转、按钮点不动，用户只会认为"图片传不上去"。
 * 超时后回落原图，保证这一步一定有结果。
 */
const WATERMARK_TIMEOUT = 8000

/**
 * 「画布上到底画没画上照片」的兜底阈值。
 *
 * ★ 现场证据（2026-11-02 真机）：上传成功的那个 `.jpg` 实际是 3780×5019 的**纯白 PNG**，
 *   只有左上角一行水印文字，照片本体一个像素都没有。原因是 `ctx.drawImage(路径字符串)`
 *   在 Android 基座上静默失败 —— 文字走 `fillText` 同步生效，图片要异步解码，
 *   解码失败时既不抛错也不回调，导出结果就是「白底 + 一行小字」。
 *   用户看到的现象是「上传成功但图片回显不了」，实质是「上传了一张白图」。
 *
 * ★ 为什么画布会变成 3780×5019：代码里 `maxEdge = 1920` 本应把长边压到 1920，
 *   但 `canvas.width` 赋值在这个基座上不生效，画布跟着原图尺寸走。
 *   19MP 的画布要 ~76MB 的 ARGB 位图，`drawImage` 申请不到就直接放弃，
 *   而文字是矢量绘制、不需要那块位图 —— 于是「字有、图没有」。
 *   这才是必须加像素上限的真正原因，不是阈值调参问题。
 *
 * 防护（任一不满足就退回原图，绝不上传白图）：
 *   1. 用 `canvas.createImage()` 显式加载，`onload` 之后才 `drawImage`；
 *   2. 画布真实尺寸超过像素上限 → 直接跳过水印（这条专治上面那个 19MP 现场）；
 *   3. 导出后按「像素数 vs PNG 字节数」复验：真实照片在 PNG 下不可能这么小；
 *   4. 连续失败熔断：本会话失败 2 次后不再尝试，避免每张图都空等 8 秒超时。
 */
const BLANK_GUARD_MIN_PIXELS = 500000
const BLANK_GUARD_MAX_BYTES = 150000

/** 单张水印画布的像素上限（约 4MP ≈ 1920×2080，足够 1080p 输出且有充足余量） */
const MAX_CANVAS_PIXELS = 4000000

/**
 * 导出前的等待窗口（毫秒）。
 *
 * 老工程靠 `ctx.draw(false, 回调)` + 额外 100ms 才导出，是「提交回调 + 延时」双重等待；
 * W3C 上下文没有提交动作，`toDataURL()` 是同步快照，只能靠延时补出这个窗口。
 * 配了 `createImage` 预加载（解码已在 onload 完成），这里等的主要是合成与刷新。
 */
const WATERMARK_EXPORT_DELAY = 200

/** 连续失败熔断：达到阈值后本会话不再尝试水印，直接原图 */
const MAX_CONSECUTIVE_FAILURES = 2
let consecutiveFailures = 0

/** 记一次失败（用于熔断） */
function markFailure() {
  consecutiveFailures++
}

/** 读画布真实尺寸（部分基座忽略 `canvas.width` 赋值，只认布局尺寸） */
function readCanvasSize(canvas, key, fallback) {
  try {
    const value = canvas ? canvas[key] : 0
    if (typeof value === 'number' && isFinite(value) && value > 0) return value
  } catch (e) {}
  return fallback
}

/** 延时，给原生侧合成/刷新留窗口 */
function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/**
 * 用 `canvas.createImage()` 预加载图片，`onload` 之后才允许绘制。
 * @returns {Promise<Object|null>} null = 当前基座不支持或加载失败，调用方必须退回原图
 */
function loadCanvasImage(canvas, src) {
  return new Promise(resolve => {
    let image = null
    try {
      if (canvas && typeof canvas.createImage === 'function') image = canvas.createImage()
    } catch (e) {
      image = null
    }
    if (!image) {
      resolve(null)
      return
    }

    let settled = false
    const done = value => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(value)
    }
    // 解码失败与 3 秒无响应都按「加载不到」处理 —— 宁可没有水印，也不能交出白图
    const timer = setTimeout(() => done(null), 3000)
    image.onload = () => done(image)
    image.onerror = () => done(null)
    try {
      image.src = src
    } catch (e) {
      done(null)
    }
  })
}

/** data URL 的近似字节数（base64 每 4 字符 ≈ 3 字节） */
function estimateDataUrlBytes(dataUrl) {
  const text = String(dataUrl || '')
  const comma = text.indexOf(',')
  if (comma < 0) return 0
  return Math.floor((text.length - comma - 1) * 3 / 4)
}

/**
 * 把水印文字画到画布上。
 * 几何与原实现一致，只把「目标尺寸」换成**画布真实尺寸** —— 否则画布实际比预期大时，
 * 水印会缩在角落（本次白图现场就是 3780×5019 的画布配 20px 的字，肉眼几乎看不见）。
 */
function drawWatermarkText(ctx, lines, box) {
  const width = box.width
  const height = box.height
  const fontSize = box.fontSize
  const lineHeight = fontSize + 10
  const padding = 30
  const blockWidth = getMaxTextWidth(lines, fontSize)
  const isTop = box.position && box.position.includes('top')
  const firstLineY = isTop ? padding + fontSize : height - padding - (lines.length - 1) * lineHeight
  const origin = getWatermarkOrigin(box.position, width, blockWidth, firstLineY, padding)

  ctx.font = fontSize + 'px sans-serif'
  ctx.textAlign = getTextAlign(box.position)

  let currentY = origin.y
  lines.forEach(line => {
    if (box.bgOpacity > 0) {
      ctx.fillStyle = `rgba(0,0,0,${box.bgOpacity})`
      ctx.fillRect(origin.rectX, currentY - fontSize, blockWidth, lineHeight)
    }
    ctx.fillStyle = box.textColor
    ctx.fillText(line, origin.x, currentY)
    currentY += lineHeight
  })
}

/**
 * 组装「后端叠水印」所需的载荷（2026-11-03 起水印改由服务端合成）。
 *
 * 后端契约（见 docs/后端水印叠加方案.md）：
 *   POST /issue/upload/image  multipart 附加字段 `watermark`，值为 JSON 字符串
 *   { teamName, userName, datetime, location } —— 四项全空视为不叠水印。
 *
 * ★ 为什么统一在这里拼：发布任务页与整改回复页都要传同一份字段，
 *   两处各写一遍必然漂移（一边补了 location、另一边忘了），
 *   而水印缺一行在成片上看不出来，只能靠事后追责时才发现。
 *
 * @param {Object} [options]
 * @param {Object} [options.data]        覆盖默认水印数据（页面上的实时编辑用）
 * @param {string} [options.location]    场景位置（检查点），优先级最高
 * @param {boolean} [options.enabled]    是否启用；不传则读设置里的开关
 * @param {string} [options.datetime]    显式指定时间（补录场景）；不传则取当前时间
 * @returns {string} 可直接放进 formData 的 JSON 字符串；'' = 本次不叠水印
 *
 * ★ `options.data.datetime` 会被忽略 —— 时间恒定取调用时刻（或 options.datetime），
 *   避免从本地存储继承到几天前的旧时间戳。详见函数内注释。
 */
export function buildWatermarkPayload(options = {}) {
  const settings = getStoredWatermarkSettings()
  const enabled = options.enabled === undefined ? settings.watermarkEnabled === true : options.enabled === true
  if (!enabled) return ''

  const data = { ...settings.watermarkData, ...(options.data || {}) }
  // 检查点位置优先级最高：它是扫码得到的"拍摄地点"，比设置里的常驻地址可信
  if (options.location) data.location = options.location

  // ★ datetime 必须用「此刻」，**不能**从存储里继承。
  //   设置页存下来的 datetime 是当初保存设置的时间，可能是几天前；
  //   taskReply 之前没传 data，就吃过这个亏 —— 成片上印着旧时间戳，
  //   看起来像伪造的巡检记录，比没有水印严重得多。
  //   同一次提交的多张照片共用一份载荷，所以这一批的时间是一致的。
  //   需要指定时间（补录）走 options.datetime 显式传入。
  data.datetime = options.datetime || getNowDatetime()

  const trim = value => String(value === undefined || value === null ? '' : value).trim()
  const payload = {
    teamName: trim(data.teamName),
    userName: trim(data.userName),
    datetime: trim(data.datetime),
    location: trim(data.location)
  }

  // 自定义字段后端暂未渲染（契约只定义了四行）。
  // 仍然带上，一是留痕便于以后后端支持，二是不会因为多一个未识别键报错。
  const customFields = options.customFields || settings.customFields || []
  const extra = customFields.map(field => trim(field && field.value)).filter(Boolean)
  if (extra.length) payload.extra = extra

  const hasAny = payload.teamName || payload.userName || payload.datetime || payload.location || extra.length
  return hasAny ? JSON.stringify(payload) : ''
}

/**
 * 一批照片传完后，提示其中有多少张**没叠上**水印。
 *
 * 依据：后端在响应体里回 `watermarked: true|false`（2026-11-03 定稿，见
 * docs/后端水印叠加方案.md §2.5）。前端 `api/issue.js#readWatermarkFlag` 读它。
 *
 * ★ 只在「确实传了 watermark，但后端返回 false」时调用。
 *   后端契约里 false 有四种成因：
 *     1) 本次没传 watermark              → 我们自己关的水印，不该提示
 *     2) 四字段全空 / JSON 解析失败       → 理论上前端已挡住（buildWatermarkPayload 空则返回 ''）
 *     3) 服务端开关 campus.watermark.enabled=false → 运维动作，提示了也没用
 *     4) 合成异常降级原图（字体缺失、解不了码） → **这条才是真问题**，也正是要提示的原因
 *   所以调用方必须带 `watermark !== ''` 前提，否则第 1 种会天天误报。
 *
 * ★ `null`（本端无信号）**不要**传进来 —— 那不是"没叠水印"，是"判不了"。
 *
 * @param {number} count     - 本批未叠水印的张数
 * @param {string} [sampleUrl] - 其中一张的地址；只进日志不进 toast，
 *                               用于排查「到底是合成异常还是格式不支持」
 */
export function notifyWatermarkMiss(count, sampleUrl) {
  if (!count || count <= 0) return
  console.warn(
    '[watermark] 本批有 ' + count + ' 张照片未叠加水印（后端 watermarked=false）' +
    (sampleUrl ? '；样本：' + sampleUrl : '')
  )
  uni.showToast({
    title: count === 1 ? '有 1 张照片未叠加水印' : '有 ' + count + ' 张照片未叠加水印',
    icon: 'none',
    duration: 2500
  })
}

/**
 * 根据图片路径生成带水印的图片
 *
 * @deprecated 2026-11-03 起**不再调用**：水印已迁到后端合成（见 docs/后端水印叠加方案.md）。
 *   保留原因：uni-app x 的 canvas 无法控制输出尺寸，这条路在真机上会产出白图
 *   （详见下方 BLANK_GUARD 注释），留作回滚参考，不要重新接回上传链路。
 *   新代码请用 buildWatermarkPayload() + 后端叠加。
 *
 * ★ 第二个参数**不是**组件实例，只是一个「画布尺寸 + 帧回调」的宿主对象。
 *   老实现是选项式，直接传 this；组合式没有 this，所以约定它至少有
 *   `uploadCanvasWidth` / `uploadCanvasHeight`（可写，用于驱动 <canvas> 的 :style）
 *   与 `$nextTick(cb)`。publishtask 传的是一个 reactive shim。
 *
 * ★ 画布实例**单独走 options.component**，且可以不给：
 *   publishtask 的 canvas 就在页面里，`uni.createCanvasContextAsync` 不传 component 即可
 *   （pages/mine/avatar 也是这么用的，真机已验证）。
 *   反过来把 shim 当 component 传下去是错的 —— 那是普通对象，不是组件实例。
 *
 * @param {string} imagePath - 原始图片路径
 * @param {object} ctxThis - 尺寸/帧回调宿主（见上，不是组件实例）
 * @param {object} options - 水印选项 { lines, style, enabled, onPageUnloaded, timeout, component }
 * @returns {Promise<string>} 带水印的图片路径（失败或超时返回原图路径）
 */
export function addWatermarkToPhoto(imagePath, ctxThis, options) {
  const { lines = [], style = {}, enabled = true, onPageUnloaded, timeout = WATERMARK_TIMEOUT, component = null } = options
  if (!enabled || !lines.length) return Promise.resolve(imagePath)
  // 熔断：本会话已经证明这条路在这台机器上不可用，就别再让每张图空等 8 秒超时、
  // 也别再赌一次白图 —— 直接原图，功能可降级，数据不能脏
  if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
    console.warn('[watermark] 本会话已连续失败 ' + consecutiveFailures + ' 次，跳过水印直接上传原图')
    return Promise.resolve(imagePath)
  }

  const mergedStyle = { ...DEFAULT_WATERMARK_STYLE, ...style }
  const fontSize = mergedStyle.fontSize
  const textColor = mergedStyle.textColor
  const bgOpacity = mergedStyle.bgOpacity
  const position = mergedStyle.position

  const rendered = new Promise((resolve) => {
    uni.getImageInfo({
      src: imagePath,
      success: (imageInfo) => {
        const maxEdge = 1920
        const longerEdge = Math.max(imageInfo.width, imageInfo.height)
        const scale = longerEdge > maxEdge ? maxEdge / longerEdge : 1
        const targetWidth = Math.max(1, Math.round(imageInfo.width * scale))
        const targetHeight = Math.max(1, Math.round(imageInfo.height * scale))

        // 动态设置 canvas 尺寸
        ctxThis.uploadCanvasWidth = targetWidth
        ctxThis.uploadCanvasHeight = targetHeight

        ctxThis.$nextTick(() => {
          setTimeout(() => {
            if (onPageUnloaded?.()) return resolve(imagePath)

            // uni-app x canvas 为 W3C 规范：无 createCanvasContext/canvasToTempFilePath，
            // 导出走 canvasContext.toDataURL()，再落盘成文件给上传使用
            getCanvasRendering('uploadWatermarkCanvas', component || undefined).then(rendering => {
              const ctx = rendering.ctx

              try {
                if (rendering.canvas) {
                  rendering.canvas.width = targetWidth
                  rendering.canvas.height = targetHeight
                }
              } catch (e) {}

              // 真实尺寸必须回读：赋值可能被基座忽略，按错的宽度算坐标会让水印缩成一粒
              const width = readCanvasSize(rendering.canvas, 'width', targetWidth)
              const height = readCanvasSize(rendering.canvas, 'height', targetHeight)

              // ★ 这是本次缺陷的靶心防护：画布尺寸压不下来时（实测出现过 3780×5019），
              //   drawImage 申请不到那块 ~76MB 的位图就直接放弃，而文字是矢量、照样画得上，
              //   导出的就是「白底 + 一行小字」。与其赌，不如直接跳过水印传原图。
              if (width * height > MAX_CANVAS_PIXELS) {
                markFailure()
                console.warn('[watermark] 画布尺寸 ' + width + '×' + height + ' 超出上限，跳过水印直接用原图')
                return imagePath
              }

              return loadCanvasImage(rendering.canvas, imagePath).then(image => {
                // 优先用显式加载的图片对象（onload 之后才画，最可靠）。
                // 拿不到时退回字符串路径绘制（老实现）—— 这条路失败是**静默**的，
                // 由下面的导出字节数判定兜住，绝不让白图流出去。
                if (!image) {
                  console.warn('[watermark] createImage 不可用，退回路径绘制（由导出结果兜底）：' + imagePath)
                }

                try {
                  ctx.drawImage(image || imagePath, 0, 0, width, height)
                } catch (e) {
                  markFailure()
                  console.warn('[watermark] drawImage 失败，放弃水印直接用原图：' + ((e && e.message) || '未知原因'))
                  return imagePath
                }

                drawWatermarkText(ctx, lines, { width, height, fontSize, textColor, bgOpacity, position })

                // ★ 导出前必须等一次：老工程那套 canvas 有 `ctx.draw(false, 回调)`，
                //   框架在回调触发时已经解码完图片并合成好画布，之后还多等 100ms 才
                //   canvasToTempFilePath —— 是「双重等待」才导出。W3C 上下文没有提交回调，
                //   toDataURL 是**同步快照**，给不出等待窗口，所以这里用一次短延时补偿。
                return delay(WATERMARK_EXPORT_DELAY).then(() => {
                  const dataUrl = exportCanvasDataUrl(rendering.canvasContext)

                  // 导出成功但小得不像照片 → 判为空白，退回原图
                  const bytes = estimateDataUrlBytes(dataUrl)
                  if (width * height > BLANK_GUARD_MIN_PIXELS && bytes < BLANK_GUARD_MAX_BYTES) {
                    markFailure()
                    console.warn('[watermark] 导出结果疑似空白（' + width + '×' + height + '，仅 ' + bytes + ' 字节），改用原图')
                    return imagePath
                  }

                  // 扩展名必须是 .png：toDataURL 产出的就是 PNG，存成 .jpg 会让静态服务
                  // 按 image/jpeg 返回 PNG 字节（MinIO 按对象名推断 Content-Type），徒增解码风险
                  return dataUrlToFile(dataUrl, 'wm-' + Date.now() + '.png').then(file => {
                    consecutiveFailures = 0
                    return file
                  })
                })
              })
            }).then(filePath => {
              resolve(filePath || imagePath)
            }).catch(error => {
              // 水印失败不能阻断上传主流程：返回原图，与老实现失败时的降级一致
              markFailure()
              console.warn('[watermark] 水印流程失败，改用原图：' + ((error && error.message) || '未知原因'))
              resolve(imagePath)
            })
          }, 120)
        })
      },
      fail: () => resolve(imagePath)
    })
  })

  return Promise.race([
    rendered,
    new Promise(resolve => setTimeout(() => resolve(imagePath), timeout))
  ])
}
