import { useUserStore } from '@/store'
import { getSessionVersion, createSessionChangedError } from '@/utils/auth'
import {
  compressImageForUpload,
  FIELD_PHOTO_COMPRESS_OPTIONS,
  markImageCompressed,
  unmarkImageCompressed,
  removeTempImage
} from '@/utils/image-compress'

const owners = new Map()
let photoSequence = 0
let draftSequence = 0

/** A page owns its draft until unload, session change, or another instance opens it. */
export function openFieldDraft(kind, scope) {
  const version = getSessionVersion()
  let account = String(useUserStore().id ?? '')
  let key = ''
  let disposed = false
  const owner = { sequence: ++draftSequence }
  function active() {
    if (disposed || version !== getSessionVersion() || !scope) return false
    const currentAccount = String(useUserStore().id ?? '')
    if (!account) account = currentAccount
    if (!account || account !== currentAccount) return false
    if (!key) {
      key = ['field-draft:v1', kind, account, scope].map(encodeURIComponent).join(':')
      const existing = owners.get(key)
      if (!existing || existing.sequence < owner.sequence) owners.set(key, owner)
    }
    return owners.get(key) === owner
  }
  active()
  return {
    active,
    read() {
      if (!active()) return null
      const raw = uni.getStorageSync(key)
      return raw ? JSON.parse(raw) : null
    },
    write(value) {
      if (!active()) throw createSessionChangedError()
      uni.setStorageSync(key, JSON.stringify(value))
    },
    clear(photos) {
      if (!active()) return
      uni.removeStorageSync(key)
      for (const photo of photos || []) removeDraftPhotoFile(photo)
    },
    dispose() {
      disposed = true
      if (owners.get(key) === owner) owners.delete(key)
    }
  }
}

function photoPrefix() {
  return uni.env.USER_DATA_PATH + '/zxt-field-photo-'
}

/** Use the app's persistent private directory. Never save a camera temporary URI as a draft. */
export async function keepDraftPhoto(source, watermark) {
  const prepared = await compressImageForUpload(source, FIELD_PHOTO_COMPRESS_OPTIONS)
  const effectiveSource = prepared.path || source
  const id = Date.now().toString(36) + '-' + (++photoSequence).toString(36) + '-' + Math.random().toString(36).slice(2, 9)
  const suffix = String(effectiveSource).split(/[?#]/)[0].match(/\.(jpe?g|png|webp|gif|heic|heif|bmp)$/i)
  const path = photoPrefix() + id + (suffix ? suffix[0] : '.jpg')
  try {
    await new Promise((resolve, reject) => {
      uni.getFileSystemManager().copyFile({ srcPath: effectiveSource, destPath: path, success: resolve, fail: reject })
    })
  } finally {
    if (prepared.cleanup && effectiveSource !== source) removeTempImage(effectiveSource)
  }
  if (prepared.compressed || prepared.skipped) markImageCompressed(path)
  return { id, path, watermark, url: '', status: 'pending' }
}

export function removeDraftPhotoFile(photo) {
  if (!photo || !photo.id || !/^[a-z0-9-]+$/.test(photo.id)) return
  const prefix = photoPrefix() + photo.id + '.'
  if (!String(photo.path || '').startsWith(prefix) || !/^[a-z0-9]+$/i.test(photo.path.slice(prefix.length))) return
  unmarkImageCompressed(photo.path)
  try {
    uni.getFileSystemManager().unlink({ filePath: photo.path, fail: () => {} })
  } catch (error) {
    console.warn('[field-draft] 无法清理照片副本', error)
  }
}

/** Persist the receipt before starting the next file. A restored in-flight upload can be retried. */
export async function sendDraftPhoto(photo, upload, persist, active) {
  if (!active()) throw createSessionChangedError()
  if (photo.url) return { url: photo.url, watermarked: photo.watermarked }
  photo.status = 'uploading'
  try {
    const result = await upload(photo.path, photo.watermark)
    if (!active()) throw createSessionChangedError()
    if (!result || !result.url) throw new Error('上传未返回照片地址，请重试')
    photo.url = result.url
    photo.watermarked = result.watermarked
    photo.status = 'uploaded'
    persist()
    return result
  } catch (error) {
    if (active() && !photo.url) {
      photo.status = 'failed'
      persist()
    }
    throw error
  }
}
