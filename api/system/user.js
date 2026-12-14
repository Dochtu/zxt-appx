import upload from '@/utils/upload'
import request from '@/utils/request'
import { getSessionVersion, createSessionChangedError } from '@/utils/auth'
import {
  canCompressImage,
  isImageCompressed,
  compressImageForUpload,
  AVATAR_COMPRESS_OPTIONS,
  removeTempImage
} from '@/utils/image-compress'

const AVATAR_UPLOAD_TIMEOUT = 30000

// 用户密码重置
export function updateUserPwd(oldPassword, newPassword) {
  const data = {
    oldPassword,
    newPassword
  }
  return request({
    url: '/system/user/profile/updatePwd',
    method: 'put',
    data: data
  })
}

// 查询用户个人信息
export function getUserProfile() {
  return request({
    url: '/system/user/profile',
    method: 'get',
    silent: true
  })
}

// 修改用户个人信息
export function updateUserProfile(data) {
  return request({
    url: '/system/user/profile',
    method: 'put',
    data: data,
    silent: true
  })
}

/**
 * 注销（删除）当前登录账号。
 *
 * 契约：POST /system/user/profile/deactivate，body 可带 { reason }。
 * ★ 服务端处理成功后应立刻失效当前 token 并删除/匿名化账号数据，
 *   因此调用方不得再叠加 /auth/logout（必然 401），本地清理由 store 完成。
 *
 * silent: true —— 失败文案由「我的」页统一用弹窗承载，
 * 避免 toast（request 内置）与弹窗重复提示同一个错误。
 */
export function cancelAccount(data) {
  return request({
    url: '/system/user/profile/deactivate',
    method: 'post',
    data: data || {},
    silent: true
  })
}

// 用户头像上传
export function uploadAvatar(data) {
  const filePath = data && data.filePath
  const sendFile = targetPath => upload({
    url: '/system/user/profile/avatar',
    name: data.name,
    filePath: targetPath,
    timeout: AVATAR_UPLOAD_TIMEOUT
  })

  if (!filePath || !canCompressImage() || isImageCompressed(filePath)) {
    return sendFile(filePath)
  }

  const sessionVersion = getSessionVersion()
  return compressImageForUpload(filePath, AVATAR_COMPRESS_OPTIONS).then(prepared => {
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
