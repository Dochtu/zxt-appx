import request from '@/utils/request'
import upload from '@/utils/upload'
import { getSessionVersion, createSessionChangedError } from '@/utils/auth'
import {
  canCompressImage,
  isImageCompressed,
  compressImageForUpload,
  FIELD_PHOTO_COMPRESS_OPTIONS,
  removeTempImage
} from '@/utils/image-compress'

/** 图片上传超时：手机照片压缩后 1–3MB，弱网下也需要十几秒，10 秒的旧默认值不足 */
const IMAGE_UPLOAD_TIMEOUT = 60000

/**
 * 获取隐患类型（字典）
 */
export function getHazardCategories() {
  return request({
    url: '/system/dict/data/type/campus_safety_hazard_category',
    method: 'get'
  })
}

/**
 * 获取问题等级（字典）
 */
export function getIssueLevels() {
  return request({
    url: '/system/dict/data/type/campus_safety_issue_level',
    method: 'get'
  })
}

export function getUnfinishedSpecialChecks() {
  return request({
    url: '/special_check/unfinished',
    method: 'get'
  })
}

/**
 * 提交问题报告
 * @param {Object} data - 问题报告数据
 */
export function reportIssue(data) {
  return request({
    url: '/issue/report',
    method: 'post',
    data
  })
}

/**
 * 查询问题详情
 * @param {string} issueId - 问题 ID
 * @param {Object} options - { silent } silent=true 时不弹全局错误提示（用于详情预加载等非关键请求）
 */
export function getIssueDetail(issueId, options = {}) {
  return request({
    url: `/issue/detail/${encodeURIComponent(issueId)}`,
    method: 'get',
    silent: options.silent === true
  })
}

/**
 * 审核问题
 * @param {Object} data - { issueId, verifyResult, remark }
 */
export function verifyIssue(data) {
  return request({
    url: '/issue/verify',
    method: 'post',
    data
  })
}

/**
 * 处理/整改问题
 * @param {Object} data - 整改数据
 */
export function handleIssue(data) {
  return request({
    url: '/issue/handle',
    method: 'post',
    data
  })
}

/**
 * 上传问题/整改图片
 *
 * ★ 2026-11-03 起水印改由**后端合成**：前端不再用 canvas 重绘（uni-app x 的 canvas
 *   控制不了输出尺寸，真机会产出白图，详见 docs/后端水印叠加方案.md），
 *   改为把水印文本作为 multipart 字段 `watermark` 一起提交，由服务端叠加。
 *
 * @param {string} filePath - 本地图片路径（原图，未加水印）
 * @param {Object} [options]
 * @param {string} [options.watermark] - 水印载荷 JSON（utils/watermark-helper.js#buildWatermarkPayload 产出）；
 *                                       不传或空串 = 本次不叠水印
 * @param {Object} [options] - 其余选项透传给 utils/upload（timeout 等）
 * @returns {Promise<{url: string, watermarked: boolean|null}>}
 *   url         上传后的图片绝对地址；解析不到时抛错（不再回落 /common/upload）
 *   watermarked 后端是否真的把水印叠上去了，三态：
 *                 true  = 一定带水印
 *                 false = 存的是原图（没传 watermark / 四字段全空 / 后端开关关 / 合成异常降级）
 *                 null  = 无信号，判不了（App 端 uni.uploadFile 拿不到响应头，详见 readWatermarkFlag）
 */
export function uploadIssueImage(filePath, options = {}) {
  const { watermark = '', skipCompress = false, ...rest } = options
  const sendFile = targetPath => {
    const send = url => upload({
      url,
      filePath: targetPath,
      // utils/upload 默认只有 10 秒，弱网下传 5MB 照片必然超时，
      // 用户看到的是「系统接口请求超时」，只会以为功能坏了
      timeout: IMAGE_UPLOAD_TIMEOUT,
      // 失败提示交给调用方：上传链路可能带重试，内部先弹一次会让重试时的提示自相矛盾
      silentFail: true,
      // multipart 附加字段：后端按此叠加水印（不传即原图入库）
      formData: watermark ? { watermark } : undefined,
      ...rest,
      // 放在 rest 之后：这个开关是本函数的前提，不允许被调用方覆盖掉
      withMeta: true
    })

    // ★ 已移除 `/common/upload` 回落（2026-11-03 后端评审结论）。
    //   回落是早期"不知道 /issue/upload/image 返回什么结构"时的兜底，副作用有两个：
    //     1) 一张图传两遍，弱网下耗时翻倍；
    //     2) 后端改造后只有 /issue/upload/image 会叠水印，回落那次存的是**无水印原图** ——
    //        同一业务出现"这次有水印、下次没有"，比直接报错更难查。
    //   契约已明确（R.ok(msg, data)，地址在 data，msg 固定"操作成功"），回落失去存在意义：
    //   解析不到地址就该响亮地失败，而不是悄悄换一个不加水印的接口。
    return send('/issue/upload/image').then(meta => {
      // withMeta=true 后回包是 { body, header, statusCode }；
      // 兜一层 body 缺失的情况，免得以后谁把 withMeta 去掉就整个崩掉
      const body = meta && meta.body !== undefined ? meta.body : meta
      const header = meta ? meta.header : undefined

      const url = extractUploadUrl(body)
      if (url) {
        return {
          url,
          watermarked: readWatermarkFlag(header, body)
        }
      }

      // 传上去了但取不到地址：把原始响应打给开发者，再明确报错
      console.warn('[uploadIssueImage] /issue/upload/image 未返回可解析的图片地址，原始响应：', body)
      const error = new Error('上传接口返回异常（未找到图片地址）')
      // 解析问题重试也没用，别白传两遍
      error.noRetry = true
      throw error
    })
  }

  if (skipCompress === true || !filePath || !canCompressImage() || isImageCompressed(filePath)) {
    return sendFile(filePath)
  }

  const sessionVersion = getSessionVersion()
  return compressImageForUpload(filePath, FIELD_PHOTO_COMPRESS_OPTIONS).then(prepared => {
    const targetPath = (prepared && prepared.path) || filePath
    let cleaned = false
    const cleanup = () => {
      if (cleaned) return
      cleaned = true
      if (prepared && prepared.cleanup && targetPath !== filePath) removeTempImage(targetPath)
    }
    if (sessionVersion !== getSessionVersion()) {
      cleanup()
      throw createSessionChangedError()
    }
    return sendFile(targetPath).finally(cleanup)
  })
}

/** 「拿不到响应头」只提示一次，避免每张图刷一行日志 */
let watermarkFlagUnavailableLogged = false

/**
 * 判定「后端这次到底叠没叠水印」。
 *
 * 契约（2026-11-03 后端最终确认）：
 *   · `data` 仍是字符串地址，**不加对象包装**（避免打挂所有已解析路径）；
 *   · `watermarked` 是**与 data 同级的兄弟字段**，不在 data 里，布尔值；
 *   · 上传接口**一定给**，要么 true 要么 false，不会缺；
 *   · 响应头 `X-Watermarked` 保留，但只是给 web 端与 curl 排查用，App 可忽略，两种方式不冲突。
 *
 *   { "code":200, "msg":"操作成功", "data":"https://…/xxx.jpg", "watermarked":true }
 *
 * 于是判定只剩三态：
 *   true  → 图上一定有水印
 *   false → 存的是原图（没传 watermark / 四字段全空 / 开关关 / 合成异常降级）
 *   null  → **正常情况不会出现**。只有后端还是老版本（尚无此字段）时才会：
 *           App 端 `uni.uploadFile` 的返回类型 `UploadFileSuccess` 只有 data 与 statusCode，
 *           没有 header（官方文档 api/upload-file.html），此时无处可读，只能记未知。
 *           → 记未知而不是 false，否则老后端期间每张都判"未加水印"，满屏误报。
 *
 * @param {Object|undefined} header - uni.uploadFile 的 res.header（App 端通常 undefined）
 * @param {Object} body - 已解析的响应体（utils/upload.js 里做过 JSON.parse）
 * @returns {boolean|null}
 */
function readWatermarkFlag(header, body) {
  const fromBody = readFlagField(body, ['watermarked', 'waterMarked'])
  if (fromBody !== undefined) return fromBody

  // 走这里说明 body 里没有这个字段 = 后端版本还没带上（契约定稿后不该发生）。
  // 响应头留作最后一道：H5 / 小程序能读到，App 读不到。
  const hasHeaderContainer =
    header != null && typeof header === 'object' && Object.keys(header).length > 0
  if (hasHeaderContainer) {
    // 各平台对头名大小写处理不一致（H5 常见全小写），统一按小写比对
    const raw = pickHeaderIgnoreCase(header, 'x-watermarked')
    if (raw !== undefined) return String(raw).toLowerCase() === 'true'
  }

  // 无信号。不返回 false：那是"后端明确说没叠"，与"本端看不到"是两件事
  if (!watermarkFlagUnavailableLogged) {
    watermarkFlagUnavailableLogged = true
    console.warn(
      '[uploadIssueImage] 响应里既没有 body.watermarked，也拿不到响应头 —— ' +
      '按契约上传接口一定会给标记，出现这条说明后端是旧版本（或网关改写了响应体）'
    )
  }
  return null
}

/** 读 body 里的布尔字段；字段不存在返回 undefined（不是 false） */
function readFlagField(body, keys) {
  if (!body || typeof body !== 'object') return undefined
  for (const key of keys) {
    const value = body[key]
    if (value === undefined || value === null) continue
    if (typeof value === 'boolean') return value
    return String(value).toLowerCase() === 'true'
  }
  return undefined
}

/** 忽略大小写取 header 字段（H5 会把头名转小写，App/小程序不一定） */
function pickHeaderIgnoreCase(header, lowerName) {
  const direct = header[lowerName]
  if (direct !== undefined && direct !== null) return direct
  const keys = Object.keys(header)
  for (const key of keys) {
    if (key.toLowerCase() === lowerName) {
      const value = header[key]
      if (value !== undefined && value !== null) return value
    }
  }
  return undefined
}

/**
 * 从上传回包里取图片地址。
 *
 * ★ 后端的真实返回（已核对 SafetyIssueController）：
 *     `R<String> ... return R.ok(imageUrl);`
 *   R 同时有 `ok(T data)` 与 `ok(String msg)` 两个重载，在 `R<String>` 下
 *   `ok(String msg)` 更具体会被选中 —— 于是响应是
 *     `{ code: 200, msg: "https://…/xxx.jpg", data: null }`
 *   地址落在 **msg**，data 是 null。不要"顺手清理"这段 msg 分支，否则必然
 *   报「未找到图片地址」。与此同时也必须给 msg 做 URL 校验：`R.ok()` 无参时
 *   msg 是「操作成功」，直接当地址存进 imageUrls 会让图片全裂。
 *
 * 兼容其余写法（后端若修好重载、或换成标准上传接口）：
 * - `{ code, data: { url, fileName } }` / `{ code, fileName, url }`
 * - `data` 直接是字符串
 *
 * 顺序：data 字符串/对象字段 → 顶层字段 → msg（过 URL 校验）→ 深度搜索兜底。
 */
function extractUploadUrl(res) {
  if (!res) return ''
  if (typeof res === 'string') return isUsableUrl(res) ? res.trim() : ''

  const keys = ['url', 'fileUrl', 'fileName', 'filePath', 'path', 'src', 'link', 'name']
  const pickFrom = obj => {
    if (!obj || typeof obj !== 'object') return ''
    for (const key of keys) {
      const value = obj[key]
      if (isUsableUrl(value)) return value.trim()
    }
    return ''
  }

  if (isUsableUrl(res.data)) return res.data.trim()
  const fromData = pickFrom(res.data)
  if (fromData) return fromData
  const fromRoot = pickFrom(res)
  if (fromRoot) return fromRoot
  if (isUsableUrl(res.msg)) return res.msg.trim()

  return findUrlInResponse(res.data) || findUrlInResponse(res)
}

/** 深度优先找第一个像文件地址的字符串（后端把地址埋进多层对象时的兜底） */
function findUrlInResponse(node, depth = 0) {
  if (node == null || depth > 4) return ''
  if (typeof node === 'string') return isUsableUrl(node) ? node.trim() : ''
  if (typeof node !== 'object') return ''
  const children = Array.isArray(node) ? node : Object.keys(node).map(key => node[key])
  for (const child of children) {
    const hit = findUrlInResponse(child, depth + 1)
    if (hit) return hit
  }
  return ''
}

/**
 * 判定字符串能否用作图片地址。
 *
 * 认可的三种：绝对 http(s)、以 / 开头的站内路径、带目录的相对路径
 * （如 `profile/upload/2026/10/27/现场照片.jpg`）。
 * 裸文件名不认 —— 没有目录拼不出可访问地址，宁可报错也不往 imageUrls 里存脏数据。
 */
function isUsableUrl(value) {
  if (typeof value !== 'string') return false
  const url = value.trim()
  if (!url || /\s/.test(url)) return false
  if (/^https?:\/\//i.test(url)) return true
  if (/^\/[^/]/.test(url)) return true
  return /^[^/]+\/.*\.(jpe?g|png|webp|gif|bmp|heic)$/i.test(url)
}

export const MY_TASK_LIST_URL = '/issue/my/list'

/**
 * 获取「我的任务」列表（与我相关的事件，单流）。
 * @param {string} type - 状态筛选（'' / 不传 = 全部；否则 unprocessed, pending, completed, overdue）
 * @param {Object} params - 分页/排序/时间筛选参数
 * @param {Object} [options] - { silent } silent=true 时不弹全局错误提示（角标后台取数用）
 * @returns {Promise} RuoYi 标准响应（rows + total）
 */
export function getMyTaskList(type, params = {}, options = {}) {
  const config = {
    url: MY_TASK_LIST_URL,
    method: 'get',
    silent: options.silent === true
  }
  config.params = {
    ...params
  }
  if (type) {
    config.params.type = type
  }
  if (!Object.keys(config.params).length) {
    delete config.params
  }
  return request(config)
}

/**
 * 获取我发布的任务列表
 * @param {string} type - 筛选类型（'' / 不传 = 全部；否则 unprocessed, pending, completed, overdue）
 * @param {Object} params - 分页/排序/筛选参数
 */
export function getPublishedList(type, params = {}) {
  const config = {
    url: '/issue/published/list',
    method: 'get'
  }
  config.params = {
    ...params
  }
  if (type) {
    config.params.type = type
  }
  if (!Object.keys(config.params).length) {
    delete config.params
  }
  return request(config)
}

/**
 * 获取整改记录列表（我负责的）
 * @param {string} type - 筛选类型（'' / 不传 = 全部；否则 unprocessed, pending, completed）
 * @param {Object} params - 分页/排序/筛选参数
 */
export function getChargeList(type, params = {}) {
  const config = {
    url: '/issue/charge/list',
    method: 'get'
  }
  config.params = {
    ...params
  }
  if (type) {
    config.params.type = type
  }
  if (!Object.keys(config.params).length) {
    delete config.params
  }
  return request(config)
}

/**
 * 获取首页任务统计
 * @param {Object} params - 筛选参数
 */
export function getIssueStatistics(params = {}) {
  const config = {
    url: '/issue/statistics',
    method: 'get'
  }
  if (Object.keys(params).length) {
    config.params = params
  }
  return request(config)
}

/**
 * 获取维保人列表（消防设施隐患时调用）
 */
export function getRepairmenList() {
  return request({
    url: '/issue/repairmen/list',
    method: 'get'
  })
}
