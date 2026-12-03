/**
 * canvas 能力兼容层（uni-app x 版）
 *
 * 实测结论（基座页真机探测 + 官方文档核对）：
 *   - `uni` 上含 canvas 的键**只有** `createCanvasContextAsync`
 *   - `createCanvasContext` / `canvasToTempFilePath` / `canvasGetImageData` 均不存在
 *   - 导出不再走「临时文件 + readFile」，而是上下文上的 `toDataURL()` 直接给 base64
 *
 * 正确用法（官方文档）：
 *   uni.createCanvasContextAsync({
 *     id: 'canvasId',                        // 注意是 <canvas id="...">，不是 canvas-id
 *     component: getCurrentInstance().proxy, // 组件内必须传
 *     success: (canvasContext) => {
 *       const ctx = canvasContext.getContext('2d')  // W3C 2D 上下文
 *       const canvas = ctx.canvas
 *       // 高清屏：canvas.width = css宽 * dpr; ctx.scale(dpr, dpr)
 *     }
 *   })
 *
 * 与老 uni-app 的差异（调用方必须知道）：
 *   1. 参数是 options 对象，不是 (canvasId, instance) 位置参数
 *   2. 没有 `ctx.draw(reserve, callback)` 的提交动作，W3C 上下文绘制即生效
 *   3. 没有 `ctx.setFillStyle/setFontSize`，改为属性赋值：ctx.fillStyle / ctx.font
 *   4. 没有 `canvasToTempFilePath`，导出用 `canvasContext.toDataURL()`
 */

function hasApi(name) {
  try {
    return typeof uni !== 'undefined' && typeof uni[name] === 'function'
  } catch (e) {
    return false
  }
}

/**
 * 当前环境的画布能力。
 * @returns {{draw: boolean, exportViaDataUrl: boolean}}
 */
export function canvasCapability() {
  return {
    draw: hasApi('createCanvasContextAsync'),
    exportViaDataUrl: true // toDataURL 在上下文对象上，拿到上下文才能判断，这里给乐观值
  }
}

/**
 * 取画布上下文（W3C 2D）。
 *
 * @param {string} canvasId 模板上 `<canvas id="...">` 的值
 * @param {Object} [component] 组件实例；组件内必须传（uvue: getCurrentInstance().proxy）
 * @returns {Promise<{canvasContext: Object, ctx: Object, canvas: Object}>}
 */
export function getCanvasRendering(canvasId, component, timeoutMs) {
  return new Promise((resolve, reject) => {
    if (!canvasId) {
      reject(new Error('画布未命名'))
      return
    }
    if (!hasApi('createCanvasContextAsync')) {
      reject(new Error('当前版本不支持 canvas（uni.createCanvasContextAsync 不存在）'))
      return
    }

    // 超时兜底：实测存在「success/fail 都不回调」的情况（例如画布被放在离屏位置、
    // 或页面尚未完成布局）。没有这道兜底，调用方的 loading 遮罩会永久转圈。
    const limit = typeof timeoutMs === 'number' && timeoutMs > 0 ? timeoutMs : 8000
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      reject(new Error('画布初始化超时（' + limit + 'ms 无响应），请重试'))
    }, limit)

    const done = (fn, payload) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      fn(payload)
    }

    try {
      const options = {
        id: canvasId,
        success: (canvasContext) => {
          try {
            const ctx = canvasContext.getContext('2d')
            if (!ctx) {
              done(reject, new Error('画布 2D 上下文初始化失败'))
              return
            }
            done(resolve, {
              canvasContext,
              ctx,
              canvas: ctx.canvas
            })
          } catch (e) {
            done(reject, new Error('画布上下文读取失败：' + ((e && e.message) || '未知原因')))
          }
        },
        fail: (error) => {
          done(reject, new Error('画布初始化失败：' + ((error && error.errMsg) || '未知原因')))
        }
      }
      if (component) options.component = component
      uni.createCanvasContextAsync(options)
    } catch (e) {
      done(reject, new Error('画布初始化异常：' + ((e && e.message) || '未知原因')))
    }
  })
}

/**
 * 导出画布为 PNG data URL。
 * @param {Object} canvasContext getCanvasRendering 返回的 canvasContext
 * @returns {string} data:image/png;base64,...
 */
export function exportCanvasDataUrl(canvasContext) {
  if (!canvasContext || typeof canvasContext.toDataURL !== 'function') {
    throw new Error('当前版本不支持画布导出（canvasContext.toDataURL 不存在）')
  }
  const url = canvasContext.toDataURL()
  if (!url || typeof url !== 'string' || url.indexOf('data:image') !== 0) {
    throw new Error('画布导出结果为空')
  }
  return url
}

/**
 * 按设备像素比初始化画布尺寸（避免导出图片模糊）。
 *
 * 官方说明：新版规范需自行处理 dpr；scale 只需调用一次，reset 之后需要重新 scale。
 *
 * @param {Object} rendering getCanvasRendering 的返回值
 * @param {number} cssWidth 设计宽（px）
 * @param {number} cssHeight 设计高（px）
 */
export function setupHiDpi(rendering, cssWidth, cssHeight) {
  const { ctx, canvas } = rendering
  let dpr = 1
  try {
    const info = uni.getDeviceInfo()
    dpr = (info && info.devicePixelRatio) || uni.getWindowInfo().pixelRatio || 1
  } catch (e) {
    dpr = 1
  }
  try {
    if (canvas) {
      canvas.width = Math.max(1, Math.round(cssWidth * dpr))
      canvas.height = Math.max(1, Math.round(cssHeight * dpr))
    }
    if (ctx && typeof ctx.scale === 'function') {
      ctx.scale(dpr, dpr)
    }
  } catch (e) {
    // 尺寸设置失败不影响后续绘制，只是清晰度下降
  }
  return dpr
}

/**
 * 把 data URL 写成沙盒里的临时文件，返回文件路径。
 *
 * 为什么需要：canvas 导出拿到的是 base64，但上传接口（uni.uploadFile）要的是**文件路径**。
 * 老工程靠 canvasToTempFilePath 直接给路径，新规范没有这个 API，必须自己落盘一次。
 *
 * @param {string} dataUrl `data:image/png;base64,...`
 * @param {string} [fileName] 文件名（含扩展名）
 * @returns {Promise<string>} 文件绝对路径
 */
export function dataUrlToFile(dataUrl, fileName) {
  return new Promise((resolve, reject) => {
    if (!dataUrl || typeof dataUrl !== 'string') {
      reject(new Error('图片数据为空'))
      return
    }
    const comma = dataUrl.indexOf(',')
    if (comma < 0) {
      reject(new Error('图片数据格式不正确'))
      return
    }
    const base64 = dataUrl.substring(comma + 1)

    let dir = ''
    try {
      dir = uni.env && uni.env.USER_DATA_PATH ? uni.env.USER_DATA_PATH : ''
    } catch (e) {
      dir = ''
    }
    if (!dir) {
      reject(new Error('当前环境没有可写目录'))
      return
    }

    const name = fileName || ('img-' + Date.now() + '.png')
    const filePath = dir + '/' + name

    try {
      uni.getFileSystemManager().writeFile({
        filePath,
        data: base64,
        encoding: 'base64',
        success: () => resolve(filePath),
        fail: (error) => reject(new Error('图片落盘失败：' + ((error && error.errMsg) || '未知原因')))
      })
    } catch (e) {
      reject(new Error('图片落盘异常：' + ((e && e.message) || '未知原因')))
    }
  })
}
