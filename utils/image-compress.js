/**
 * 图片上传前压缩工具（uni-app x 跨端）。
 *
 * 设计目标：
 *   1. 手机直出照片通常 3~8MB（4000x3000+），在弱网下极易超时或耗时过长；
 *      统一压到长边 <= 1600px、体积目标 <= 1MB（约 150~600KB），保留足够清晰度供后端叠水印与 AI 隐患识别。
 *   2. App 端（Android / iOS / HarmonyOS）优先走 uni.compressImage；
 *      只传单边尺寸（compressedWidth 或 compressedHeight 其一），不传 undefined 字段，避免变形或原生参数解析异常。
 *   3. Web 端 uni.compressImage 不可用，条件编译提供 canvas 重绘导出 JPEG 的兜底实现。
 *   4. 压缩全程 best-effort：任意步骤失败或超时都静默回退原图路径，绝不阻断正常上传。
 */

export const FIELD_PHOTO_COMPRESS_OPTIONS = {
  maxEdge: 1600,
  quality: 75,
  skipBelowBytes: 400 * 1024,
  maxBytesAfterFirstPass: 1024 * 1024,
  secondPassMaxEdge: 1280,
  secondPassQuality: 60
}

export const AVATAR_COMPRESS_OPTIONS = {
  maxEdge: 800,
  quality: 80,
  skipBelowBytes: 150 * 1024,
  maxBytesAfterFirstPass: 400 * 1024,
  secondPassMaxEdge: 512,
  secondPassQuality: 65
}

const MAX_COMPRESSED_CACHE = 200
const METADATA_TIMEOUT_MS = 5000
const COMPRESS_TIMEOUT_MS = 15000

/** 记录已完成压缩或确认无需再压缩的文件路径，避免上传链路与 AI 识别重复压缩同一文件 */
const compressedPaths = new Set()

function trimCompressedCache() {
  while (compressedPaths.size >= MAX_COMPRESSED_CACHE) {
    const oldest = compressedPaths.values().next().value
    if (oldest === undefined) break
    compressedPaths.delete(oldest)
  }
}

export function isImageCompressed(filePath) {
  return typeof filePath === 'string' && filePath.length > 0 && compressedPaths.has(filePath)
}

export function markImageCompressed(filePath) {
  if (typeof filePath !== 'string' || !filePath) return
  if (compressedPaths.has(filePath)) return
  trimCompressedCache()
  compressedPaths.add(filePath)
}

export function unmarkImageCompressed(filePath) {
  if (typeof filePath !== 'string' || !filePath) return
  compressedPaths.delete(filePath)
}

function hasNativeCompressImage() {
  try {
    return typeof uni !== 'undefined' && typeof uni.compressImage === 'function'
  } catch (e) {
    return false
  }
}

function hasWebCanvasCompress() {
  // #ifdef WEB
  try {
    return (
      typeof document !== 'undefined' &&
      typeof Image !== 'undefined' &&
      typeof URL !== 'undefined' &&
      typeof URL.createObjectURL === 'function'
    )
  } catch (e) {
    return false
  }
  // #endif
  return false
}

export function canCompressImage() {
  return hasNativeCompressImage() || hasWebCanvasCompress()
}

export function removeTempImage(filePath) {
  if (typeof filePath !== 'string' || !filePath) return
  unmarkImageCompressed(filePath)
  try {
    // #ifdef WEB
    if (filePath.startsWith('blob:') && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(filePath)
      return
    }
    // #endif
    if (typeof uni !== 'undefined' && typeof uni.getFileSystemManager === 'function') {
      const fsm = uni.getFileSystemManager()
      if (fsm && typeof fsm.unlink === 'function') {
        fsm.unlink({ filePath, fail: () => {} })
      }
    }
  } catch (e) {
    // 临时文件清理失败不阻断主流程
  }
}

function isRemoteUrl(filePath) {
  return /^https?:\/\//i.test(filePath)
}

function readFileSize(filePath) {
  // #ifdef WEB
  if (
    typeof filePath === 'string' &&
    filePath.startsWith('blob:') &&
    typeof fetch === 'function'
  ) {
    return new Promise((resolve) => {
      let settled = false
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        resolve(0)
      }, METADATA_TIMEOUT_MS)
      const done = (size) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(typeof size === 'number' && size > 0 ? size : 0)
      }
      try {
        fetch(filePath)
          .then((res) => (res && typeof res.blob === 'function' ? res.blob() : null))
          .then((blob) => done(blob && blob.size ? blob.size : 0))
          .catch(() => done(0))
      } catch (e) {
        done(0)
      }
    })
  }
  // #endif

  return new Promise((resolve) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      resolve(0)
    }, METADATA_TIMEOUT_MS)
    const done = (size) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(typeof size === 'number' && size > 0 ? size : 0)
    }

    try {
      if (typeof uni === 'undefined' || typeof uni.getFileSystemManager !== 'function') {
        done(0)
        return
      }
      const fsm = uni.getFileSystemManager()
      if (!fsm || typeof fsm.getFileInfo !== 'function') {
        done(0)
        return
      }
      fsm.getFileInfo({
        filePath,
        success: (res) => done(res && res.size ? res.size : 0),
        fail: () => done(0)
      })
    } catch (e) {
      done(0)
    }
  })
}

function readImageInfo(filePath) {
  return new Promise((resolve) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      resolve(null)
    }, METADATA_TIMEOUT_MS)
    const done = (info) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(info || null)
    }

    try {
      if (typeof uni === 'undefined' || typeof uni.getImageInfo !== 'function') {
        done(null)
        return
      }
      uni.getImageInfo({
        src: filePath,
        success: (res) => done(res || null),
        fail: () => done(null)
      })
    } catch (e) {
      done(null)
    }
  })
}

function runNativeCompressPass(srcPath, refWidth, refHeight, maxEdge, quality) {
  return new Promise((resolve, reject) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      reject(new Error('图片压缩超时'))
    }, COMPRESS_TIMEOUT_MS)

    const finish = (fn, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      fn(value)
    }

    const clampedQuality = Math.max(1, Math.min(100, Math.round(quality)))
    const options = {
      src: srcPath,
      quality: clampedQuality,
      success: (res) => {
        const tempFilePath = res && res.tempFilePath ? String(res.tempFilePath) : ''
        finish(resolve, { path: tempFilePath, size: 0 })
      },
      fail: (err) => {
        const msg = (err && (err.errMsg || err.message)) || '压缩失败'
        finish(reject, new Error(msg))
      }
    }

    if (refWidth > 0 && refHeight > 0 && maxEdge > 0 && Math.max(refWidth, refHeight) > maxEdge) {
      if (refWidth >= refHeight) {
        options.compressedWidth = Math.round(maxEdge)
      } else {
        options.compressedHeight = Math.round(maxEdge)
      }
    }

    try {
      uni.compressImage(options)
    } catch (e) {
      finish(reject, e)
    }
  })
}

function runWebCompressPass(srcPath, maxEdge, quality) {
  // #ifdef WEB
  return new Promise((resolve, reject) => {
    if (!hasWebCanvasCompress()) {
      reject(new Error('当前 Web 环境不支持图片压缩'))
      return
    }
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      reject(new Error('图片压缩超时'))
    }, COMPRESS_TIMEOUT_MS)

    const finish = (fn, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      fn(value)
    }

    const img = new Image()
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width || 0
        const h = img.naturalHeight || img.height || 0
        if (!(w > 0 && h > 0)) {
          finish(reject, new Error('图片尺寸无效'))
          return
        }
        const longEdge = Math.max(w, h)
        const scale = maxEdge > 0 && longEdge > maxEdge ? maxEdge / longEdge : 1
        const targetW = Math.max(1, Math.round(w * scale))
        const targetH = Math.max(1, Math.round(h * scale))

        const canvas = document.createElement('canvas')
        canvas.width = targetW
        canvas.height = targetH
        const ctx = canvas.getContext('2d')
        if (!ctx) {
          finish(reject, new Error('画布上下文不可用'))
          return
        }
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, targetW, targetH)
        ctx.drawImage(img, 0, 0, targetW, targetH)

        const q = Math.max(0.01, Math.min(1, quality / 100))
        if (typeof canvas.toBlob === 'function') {
          canvas.toBlob(
            (blob) => {
              if (!blob) {
                finish(reject, new Error('画布导出失败'))
                return
              }
              const objectUrl = URL.createObjectURL(blob)
              finish(resolve, { path: objectUrl, size: blob.size || 0 })
            },
            'image/jpeg',
            q
          )
        } else {
          finish(reject, new Error('当前浏览器不支持 canvas.toBlob'))
        }
      } catch (e) {
        finish(reject, e)
      }
    }
    img.onerror = () => finish(reject, new Error('图片解码失败'))
    img.src = srcPath
  })
  // #endif
  return Promise.reject(new Error('当前环境不支持 Web 压缩'))
}

async function runCompressPass(srcPath, refWidth, refHeight, maxEdge, quality) {
  if (hasNativeCompressImage()) {
    return runNativeCompressPass(srcPath, refWidth, refHeight, maxEdge, quality)
  }
  if (hasWebCanvasCompress()) {
    return runWebCompressPass(srcPath, maxEdge, quality)
  }
  return { path: '', size: 0 }
}

function formatBytes(bytes) {
  if (!(bytes > 0)) return 'unknown'
  if (bytes >= 1024 * 1024) return (bytes / 1024 / 1024).toFixed(2) + 'MB'
  return Math.round(bytes / 1024) + 'KB'
}

/**
 * 上传前压缩单张图片（best-effort，永不抛错）。
 *
 * @param {string} filePath 本地图片路径
 * @param {Object} [options] 覆盖 FIELD_PHOTO_COMPRESS_OPTIONS 的参数；支持 force=true 强制重试
 * @returns {Promise<{path: string, compressed: boolean, skipped: boolean, cleanup: boolean, originalSize?: number, finalSize?: number}>}
 */
export async function compressImageForUpload(filePath, options = {}) {
  if (typeof filePath !== 'string' || !filePath) {
    return { path: filePath || '', compressed: false, skipped: true, cleanup: false }
  }
  if (isRemoteUrl(filePath)) {
    return { path: filePath, compressed: false, skipped: true, cleanup: false }
  }
  if (!options.force && isImageCompressed(filePath)) {
    return { path: filePath, compressed: false, skipped: true, cleanup: false }
  }
  if (!canCompressImage()) {
    return { path: filePath, compressed: false, skipped: true, cleanup: false }
  }

  const cfg = {
    ...FIELD_PHOTO_COMPRESS_OPTIONS,
    ...(options || {})
  }

  try {
    const [originalSize, imageInfo] = await Promise.all([
      readFileSize(filePath),
      readImageInfo(filePath)
    ])
    const origWidth = imageInfo && imageInfo.width > 0 ? imageInfo.width : 0
    const origHeight = imageInfo && imageInfo.height > 0 ? imageInfo.height : 0
    const longEdge = Math.max(origWidth, origHeight)

    if (
      originalSize > 0 &&
      originalSize <= cfg.skipBelowBytes &&
      (longEdge === 0 || longEdge <= cfg.maxEdge)
    ) {
      markImageCompressed(filePath)
      return {
        path: filePath,
        compressed: false,
        skipped: true,
        cleanup: false,
        originalSize,
        finalSize: originalSize
      }
    }

    const pass1 = await runCompressPass(filePath, origWidth, origHeight, cfg.maxEdge, cfg.quality)
    const pass1Path = pass1 && pass1.path ? pass1.path : ''
    if (!pass1Path || pass1Path === filePath) {
      return {
        path: filePath,
        compressed: false,
        skipped: false,
        cleanup: false,
        originalSize,
        finalSize: originalSize
      }
    }

    const pass1Size = pass1.size > 0 ? pass1.size : await readFileSize(pass1Path)
    let bestPath = pass1Path
    let bestSize = pass1Size

    if (
      cfg.maxBytesAfterFirstPass > 0 &&
      pass1Size > cfg.maxBytesAfterFirstPass &&
      cfg.secondPassMaxEdge > 0 &&
      cfg.secondPassQuality > 0
    ) {
      try {
        const pass2 = await runCompressPass(
          pass1Path,
          origWidth,
          origHeight,
          cfg.secondPassMaxEdge,
          cfg.secondPassQuality
        )
        const pass2Path = pass2 && pass2.path ? pass2.path : ''
        if (pass2Path && pass2Path !== pass1Path && pass2Path !== filePath) {
          const pass2Size = pass2.size > 0 ? pass2.size : await readFileSize(pass2Path)
          if (pass2Size === 0 || pass1Size === 0 || pass2Size < pass1Size) {
            removeTempImage(pass1Path)
            bestPath = pass2Path
            bestSize = pass2Size
          } else {
            removeTempImage(pass2Path)
          }
        }
      } catch (pass2Error) {
        console.warn('[image-compress] 二次压缩失败，保留一次压缩结果：', (pass2Error && pass2Error.message) || pass2Error)
      }
    }

    if (originalSize > 0 && bestSize > 0 && bestSize >= originalSize) {
      if (bestPath !== filePath) removeTempImage(bestPath)
      markImageCompressed(filePath)
      return {
        path: filePath,
        compressed: false,
        skipped: false,
        cleanup: false,
        originalSize,
        finalSize: originalSize
      }
    }

    markImageCompressed(bestPath)
    if (originalSize > 0 || bestSize > 0) {
      console.log(
        '[image-compress] 压缩完成：' +
          formatBytes(originalSize) +
          ' -> ' +
          formatBytes(bestSize)
      )
    }

    return {
      path: bestPath,
      compressed: true,
      skipped: false,
      cleanup: bestPath !== filePath,
      originalSize,
      finalSize: bestSize
    }
  } catch (error) {
    console.warn('[image-compress] 压缩失败，已回退原图：', (error && error.message) || error)
    return { path: filePath, compressed: false, skipped: false, cleanup: false }
  }
}
