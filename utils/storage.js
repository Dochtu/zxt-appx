import constant from './constant'

// 存储变量名
let storageKey = 'storage_data'

// 存储节点变量名
// 注意：必须把 constant 下所有需要落盘的键列进来，否则 storage.set(key, ...)
// 会被静默丢弃（set 只认白名单内的 key）。
let storageNodeKeys = [
  constant.avatar,
  constant.id,
  constant.name,
  constant.roles,
  constant.permissions,
  constant.deptId,
  constant.deptName,
  constant.unitIdentities
]

const storage = {
  set: function(key, value) {
    if (storageNodeKeys.indexOf(key) != -1) {
      let tmp = uni.getStorageSync(storageKey)
      tmp = tmp ? tmp : {}
      tmp[key] = value
      uni.setStorageSync(storageKey, tmp)
    }
  },
  setMany: function(entries) {
    if (!entries || typeof entries !== 'object') return
    let tmp = uni.getStorageSync(storageKey)
    tmp = tmp ? tmp : {}
    let changed = false
    const keys = Object.keys(entries)
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i]
      if (storageNodeKeys.indexOf(k) != -1) {
        tmp[k] = entries[k]
        changed = true
      }
    }
    if (changed) {
      uni.setStorageSync(storageKey, tmp)
    }
  },
  get: function(key) {
    const storageData = uni.getStorageSync(storageKey) || {}
    // ★ 不能用 `storageData[key] || ""`：0 / false 会被当成"没值"吞成空串
    //   （审计 P2-4：数值型账号字段为 0 时读出来变成 ""）。
    return Object.prototype.hasOwnProperty.call(storageData, key) ? storageData[key] : ""
  },
  remove: function(key) {
    let storageData = uni.getStorageSync(storageKey) || {}
    delete storageData[key]
    uni.setStorageSync(storageKey, storageData)
  },
  clean: function() {
    uni.removeStorageSync(storageKey)
  }
}

export default storage
