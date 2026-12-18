/**
 * 电话号码清洗、校验与跳转系统拨号盘工具。
 *
 * 约定：
 * - Android：优先通过原生 UTS 插件（ACTION_DIAL）或 uni.makePhoneCall 拉起系统拨号盘并自动填入号码
 *   （仅填入号码由用户确认呼出，无需 CALL_PHONE 敏感权限）。
 * - iOS：优先通过 uni.makePhoneCall 或原生 UTS 插件 openExternalUrl('tel:...') 拉起系统拨号确认框
 *   （兼容尚未重打 uni-makePhoneCall 模块的旧调试基座）。
 * - 若号码为空或已脱敏（包含 '*'），不发起拨号，避免把星号填入拨号盘。
 * - 若当前运行环境不支持直接拨号（如未重打拨号模块的旧自定义调试基座、无通话能力的平板或桌面浏览器），
 *   统一降级复制号码到剪贴板并弹出 Toast 提示，杜绝点击后静默无响应。
 */

import {
  extractPhoneNumbers,
  normalizePhoneNumber,
  toTelDialTarget,
  isDialablePhone,
  pickPhoneField
} from '@/utils/phone-call-core'

// #ifdef APP-IOS
import { openExternalUrl } from '@/uni_modules/zxt-external-url'
// #endif

// #ifdef APP-ANDROID
import { openSystemDialer } from '@/uni_modules/zxt-external-url'
// #endif

export {
  extractPhoneNumbers,
  normalizePhoneNumber,
  toTelDialTarget,
  isDialablePhone,
  pickPhoneField
}

function showSafeToast(title) {
  if (typeof uni !== 'undefined' && typeof uni.showToast === 'function') {
    uni.showToast({ title, icon: 'none' })
  }
}

function copyPhoneFallback(phoneNumber, reason, resolve) {
  if (typeof uni !== 'undefined' && typeof uni.setClipboardData === 'function') {
    try {
      uni.setClipboardData({
        data: phoneNumber,
        success: () => {
          showSafeToast('已复制号码：' + phoneNumber)
          resolve({ ok: false, phoneNumber, fallback: 'clipboard', reason: reason || 'dialer_unavailable' })
        },
        fail: () => {
          showSafeToast('无法拉起拨号，请手动拨打 ' + phoneNumber)
          resolve({ ok: false, phoneNumber, reason: reason || 'dialer_unavailable' })
        }
      })
      return
    } catch (e) {
      // ignore and fall through to toast
    }
  }
  showSafeToast('无法拉起拨号，请手动拨打 ' + phoneNumber)
  resolve({ ok: false, phoneNumber, reason: reason || 'dialer_unavailable' })
}

function trySecondaryDialOrClipboard(phoneNumber, dialTarget, reason) {
  // #ifdef APP-ANDROID
  if (typeof openSystemDialer === 'function') {
    try {
      if (openSystemDialer(dialTarget) === true) {
        return Promise.resolve({ ok: true, phoneNumber, channel: 'android_native_dial' })
      }
    } catch (e) {
      // 旧基座无此原生方法或拉起失败，继续降级
    }
  }
  // #endif

  // #ifdef APP-IOS
  if (typeof openExternalUrl === 'function') {
    return new Promise((resolve) => {
      let settled = false
      const finish = (payload) => {
        if (settled) return
        settled = true
        resolve(payload)
      }
      try {
        openExternalUrl('tel:' + dialTarget, (ok) => {
          if (ok === true) {
            finish({ ok: true, phoneNumber, channel: 'ios_external_url' })
            return
          }
          copyPhoneFallback(phoneNumber, reason || 'ios_tel_open_failed', finish)
        })
      } catch (e) {
        copyPhoneFallback(phoneNumber, (e && e.message) || reason || 'ios_tel_open_exception', finish)
      }
    })
  }
  // #endif

  // #ifdef H5
  if (typeof window !== 'undefined' && typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? String(navigator.userAgent) : ''
    if (/Android|iPhone|iPod|HarmonyOS|Mobile/i.test(ua)) {
      try {
        const link = document.createElement('a')
        link.setAttribute('href', 'tel:' + dialTarget)
        link.style.display = 'none'
        document.body.appendChild(link)
        link.click()
        document.body.removeChild(link)
        return Promise.resolve({ ok: true, phoneNumber, channel: 'web_tel_link' })
      } catch (e) {
        // 浏览器拦截外链时继续降级复制剪贴板
      }
    }
  }
  // #endif

  return new Promise((resolve) => {
    copyPhoneFallback(phoneNumber, reason || 'dialer_unavailable', resolve)
  })
}

function dialSinglePhone(phoneNumber) {
  const dialTarget = toTelDialTarget(phoneNumber) || phoneNumber

  // #ifdef APP-ANDROID
  // Android 优先尝试显式 ACTION_DIAL 原生插件（无需 CALL_PHONE 权限，避免部分 ROM 上 makePhoneCall 因权限静默失败）
  if (typeof openSystemDialer === 'function') {
    try {
      if (openSystemDialer(dialTarget) === true) {
        return Promise.resolve({ ok: true, phoneNumber, channel: 'android_native_dial' })
      }
    } catch (e) {
      // 旧自定义基座尚未编译该方法时，继续走 uni.makePhoneCall 或剪贴板兜底
    }
  }
  // #endif

  if (typeof uni === 'undefined' || typeof uni.makePhoneCall !== 'function') {
    return trySecondaryDialOrClipboard(phoneNumber, dialTarget, 'dialer_unavailable')
  }

  return new Promise((resolve) => {
    let settled = false
    const finish = (payload) => {
      if (settled) return
      settled = true
      resolve(payload)
    }

    try {
      uni.makePhoneCall({
        phoneNumber: dialTarget,
        success: () => {
          finish({ ok: true, phoneNumber, channel: 'uni_make_phone_call' })
        },
        fail: (err) => {
          const errMsg = String((err && (err.errMsg || err.message)) || '')
          // 用户主动取消拨号弹窗不视为错误，也不弹出失败提示
          if (/cancel/i.test(errMsg)) {
            finish({ ok: false, phoneNumber, reason: 'cancelled' })
            return
          }
          trySecondaryDialOrClipboard(phoneNumber, dialTarget, errMsg || 'makePhoneCall_failed').then(finish)
        }
      })
    } catch (e) {
      trySecondaryDialOrClipboard(
        phoneNumber,
        dialTarget,
        (e && e.message) || 'makePhoneCall_exception'
      ).then(finish)
    }
  })
}

/**
 * 跳转系统拨号盘并自动填入手机号。
 *
 * @param {any} rawPhone
 * @param {{ label?: string, chooseWhenMultiple?: boolean }} [options]
 * @returns {Promise<{ ok: boolean, phoneNumber: string, channel?: string, fallback?: string, reason?: string }>}
 */
export function dialPhoneNumber(rawPhone, options = {}) {
  const candidates = extractPhoneNumbers(rawPhone)
  const phoneNumber = candidates.length ? candidates[0] : ''
  if (!phoneNumber) {
    const rawText = rawPhone === undefined || rawPhone === null ? '' : String(rawPhone).trim()
    const tip = rawText.indexOf('*') > -1
      ? '该号码已脱敏，无法直接拨打'
      : '暂无可拨打的联系电话'
    showSafeToast(tip)
    return Promise.resolve({ ok: false, phoneNumber: '', reason: tip })
  }

  if (
    options &&
    options.chooseWhenMultiple === true &&
    candidates.length > 1 &&
    typeof uni !== 'undefined' &&
    typeof uni.showActionSheet === 'function'
  ) {
    return new Promise((resolve) => {
      try {
        uni.showActionSheet({
          itemList: candidates.map(num => '拨打 ' + num),
          success: (res) => {
            const idx = res && typeof res.tapIndex === 'number' ? res.tapIndex : 0
            const chosen = candidates[idx] || phoneNumber
            dialSinglePhone(chosen).then(resolve)
          },
          fail: (err) => {
            const errMsg = String((err && (err.errMsg || err.message)) || '')
            if (/cancel/i.test(errMsg)) {
              resolve({ ok: false, phoneNumber: '', reason: 'cancelled' })
              return
            }
            dialSinglePhone(phoneNumber).then(resolve)
          }
        })
      } catch (e) {
        dialSinglePhone(phoneNumber).then(resolve)
      }
    })
  }

  return dialSinglePhone(phoneNumber)
}
