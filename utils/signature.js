/**
 * 手写签名 —— 把画布上的笔迹取成 PNG data URL
 *
 * 迁移说明（相对老工程 utils/signature.js）：
 *   老工程：plus.io.FileReader / 小程序 readFile 读临时文件 → 拼 base64
 *   新工程：uni-app x 的 canvasContext.toDataURL() 直接返回 data:image/png;base64，
 *          **整条「临时文件 + 读文件」链路都省掉了**（也就没有 plus.io 与 getFileSystemManager 依赖）。
 *
 * 调用约定（与老工程不同，调用方必须改）：
 *   canvasToPngDataUrl(canvasId, component)
 *   - canvasId 对应模板上的 `<canvas id="xxx">`（不再是 canvas-id 属性）
 *   - component 传 `getCurrentInstance().proxy`（组件内必须传，否则找不到画布）
 *
 * 对外导出的两个函数名与语义保持不变，便于调用点最小改动。
 */

import { getCanvasRendering, exportCanvasDataUrl, canvasCapability } from '@/utils/canvas'

/** 签名 data URL 的体积上限：超过说明画布尺寸失控，存草稿会把 storage 撑坏 */
const MAX_DATA_URL_LENGTH = 1024 * 1024

/** 判断一个值是不是图片 data URL */
export function isImageDataUrl(value) {
  return /^data:image\/[a-z0-9.+-]+;base64,/i.test(String(value === undefined || value === null ? '' : value).trim())
}

/**
 * 把画布导出成 PNG data URL。
 *
 * @param {string} canvasId 画布 id（`<canvas id="...">`）
 * @param {Object} [component] 组件实例；组件内必须传
 * @returns {Promise<string>} `data:image/png;base64,...`
 */
export function canvasToPngDataUrl(canvasId, component) {
  if (!canvasId) {
    return Promise.reject(new Error('签名画布未命名，无法导出'))
  }
  if (!canvasCapability().draw) {
    return Promise.reject(new Error('当前版本暂不支持导出签名图片'))
  }

  return getCanvasRendering(canvasId, component).then(rendering => {
    const dataUrl = exportCanvasDataUrl(rendering.canvasContext)
    return checkSize(dataUrl)
  })
}

/**
 * 用**已经取到的** CanvasContext 导出 PNG data URL。
 *
 * 与 canvasToPngDataUrl 的差别：不再重新 createCanvasContextAsync。
 * 签名组件在初始化画布时已经拿到了上下文，点「确认」时再取一次，
 * 等于多一条可能超时/失败的异步链路，没必要。
 *
 * @param {Object} canvasContext createCanvasContextAsync 拿到的 CanvasContext
 * @returns {Promise<string>} `data:image/png;base64,...`
 */
export function canvasContextToPngDataUrl(canvasContext) {
  if (!canvasContext) {
    return Promise.reject(new Error('签名画布未就绪，无法导出'))
  }
  try {
    return Promise.resolve(checkSize(exportCanvasDataUrl(canvasContext)))
  } catch (e) {
    return Promise.reject(e)
  }
}

/** 体积兜底：真出了超大图要让人看见原因，而不是塞进草稿里默默把 storage 撑爆 */
function checkSize(dataUrl) {
  if (dataUrl.length > MAX_DATA_URL_LENGTH) {
    throw new Error('签名图片过大，请减小签名区域后重试')
  }
  return dataUrl
}
