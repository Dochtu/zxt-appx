/**
 * 协议/政策统一入口层。
 *
 * 设计目标（对应用户需求 1~4）：
 * - 所有入口（首次引导弹框、《我的》页两行、关于我们页两行、登录页勾选行）都调用
 *   openAgreement()，跳同一个页面、读同一份数据 → 内容天然一致；
 * - 引导弹框的展示条件集中收敛在 needAgreementGuide()，只有“本机从未确认过当前版本”
 *   才返回 true，确认一次后写入本地记录，之后进入/再次登录都不再弹；
 * - 版本号发生变化（协议改版）时，needAgreementGuide() 会重新返回 true，
 *   让用户重新确认，这是合规要求，与“再次登录不弹”并不冲突。
 */
import config from '@/config'
import { AGREEMENT_CONTENTS, AGREEMENT_META } from './agreement-content'

/** 协议类型（与 agreement-data.json 的 key 一致） */
export const AGREEMENT_TYPE = {
  PRIVACY: 'privacy',
  SERVICE: 'service'
}

/** 协议详情页路由（pages.json 中注册） */
export const AGREEMENT_ROUTE = '/pages/common/agreement/index'

/** 本地已确认记录的存储键：{ version, at, source } */
const CONFIRM_STORAGE_KEY = 'agreement_confirmed_record'

/** 配置里 agreements 的默认顺序（与 config.js 保持一致，仅作兜底） */
const DEFAULT_ORDER = [AGREEMENT_TYPE.PRIVACY, AGREEMENT_TYPE.SERVICE]

/**
 * 读取本地已确认记录。
 * @returns {{version: string, at: number, source?: string}|null}
 */
function readConfirmRecord() {
  try {
    const raw = uni.getStorageSync(CONFIRM_STORAGE_KEY)
    if (!raw) return null
    return typeof raw === 'string' ? JSON.parse(raw) : raw
  } catch (error) {
    return null
  }
}

/** 当前协议版本号 */
export function getAgreementVersion() {
  return AGREEMENT_META.version
}

/** 当前协议更新日期（页面顶部展示） */
export function getAgreementUpdatedAt() {
  return AGREEMENT_META.updatedAt
}

/**
 * 本机是否已确认过“当前版本”的协议。
 * 版本号不同即视为未确认（协议改版后需重新确认）。
 * @returns {boolean}
 */
export function hasConfirmedCurrentVersion() {
  const record = readConfirmRecord()
  if (!record || !record.version) return false
  return String(record.version) === String(AGREEMENT_META.version)
}

/**
 * 是否需要弹「首次引导提示框」。
 * 只在“本机从未确认过当前版本”时为 true —— 确认过一次后，再次登录/进入都不再弹。
 * @returns {boolean}
 */
export function needAgreementGuide() {
  return !hasConfirmedCurrentVersion()
}

/**
 * 记录“已确认当前版本协议”。
 * @param {string} [source] 确认来源，便于埋点排查
 * @returns {boolean} 是否保存成功
 */
export function markAgreementConfirmed(source) {
  try {
    uni.setStorageSync(CONFIRM_STORAGE_KEY, {
      version: AGREEMENT_META.version,
      at: Date.now(),
      source: source || ''
    })
    return true
  } catch (error) {
    return false
  }
}

/** 清空确认记录（仅调试用，正常业务流程不要调用） */
export function resetAgreementConfirm() {
  try {
    uni.removeStorageSync(CONFIRM_STORAGE_KEY)
  } catch (error) {}
}

/**
 * 取协议配置项（标题 / 远程地址）。
 * 以 config.appInfo.agreements 为唯一配置来源，缺项时回退到内置文案。
 * @param {string} type AGREEMENT_TYPE
 * @returns {{key: string, title: string, url: string, docTitle: string, type: string}}
 */
export function getAgreementEntry(type) {
  const key = AGREEMENT_CONTENTS[type] ? type : AGREEMENT_TYPE.PRIVACY
  const content = AGREEMENT_CONTENTS[key] || {}
  const list = (config.appInfo && config.appInfo.agreements) || []
  const matched = list.find(item => {
    if (!item) return false
    if (item.key) return item.key === key
    // 兼容历史配置（无 key 字段）：按默认顺序取下标
    return list.indexOf(item) === DEFAULT_ORDER.indexOf(key)
  }) || {}

  return {
    type: key,
    key,
    title: matched.title || content.title || '',
    docTitle: content.docTitle || content.title || '',
    url: String(matched.url || '').trim()
  }
}

/**
 * 打开协议详情页。
 * 页面内部自行决定「远程 web-view（配置了 url）」还是「内置正文」，调用方无需关心。
 * @param {string} [type]
 */
export function openAgreement(type) {
  const entry = getAgreementEntry(type)
  const url = `${AGREEMENT_ROUTE}?type=${entry.type}`
  uni.navigateTo({
    url,
    fail: () => {
      // 页面栈满（10 层）时 navigateTo 会失败，退化为 redirectTo，保证入口始终可点
      uni.redirectTo({ url })
    }
  })
}

export { AGREEMENT_META }
export default {
  AGREEMENT_TYPE,
  AGREEMENT_ROUTE,
  getAgreementVersion,
  getAgreementUpdatedAt,
  hasConfirmedCurrentVersion,
  needAgreementGuide,
  markAgreementConfirmed,
  resetAgreementConfirm,
  getAgreementEntry,
  openAgreement
}
