/**
 * 扫码入口 —— 替代老工程自研的 `components/scan/scan.vue`（301 行）
 *
 * 为什么不再保留那个组件：
 *   它整套相机预览 UI（video + 取景框 + 扫描线 + 相册解码 + 手动输入）都写在
 *   `v-if="isH5"` 分支里，**App 端一帧都不渲染** —— `mounted` 里直接调
 *   `uni.scanCode()`，拿到结果就 emit 出去。也就是说 App 上那个组件的实际行为
 *   就是"调一次原生扫码 + 解析结果"，其余 280 行是 H5 专用的 jsQR 解码链路
 *   （jsQR 依赖 `document` / `<video>`，uni-app x 的 App 端没有这些）。
 *   把一个 300 行的组件缩成一个函数，行为完全一致，还省掉了 App 上永远为 false 的分支。
 *
 * 保留的两处行为：
 *   1. 用户取消 → 静默返回 ''（老代码靠 `errMsg.includes('cancel')` 判断，不弹失败提示）
 *   2. 楼栋码 → 直接跳「学院总览」页，不把裸 id 抛给调用方
 *      （裸 id 还要反查一次是不是部门码，查得到才算楼栋码 —— 这个反查很关键：
 *       没有它，任何一个纯数字二维码都会被当成楼栋码跳走）
 */
import { scanDeptQr } from '@/api/system/dept'
import { buildCollegeOverviewUrl, parseBareScanId, parseScanDeptQrResult } from '@/utils/scan-dept-qr'

/**
 * 调原生扫码，只拿字符串。
 * @returns {Promise<string>} 二维码内容；用户取消或失败 → ''（不 reject，调用方少一层 catch）
 */
export function scanQrCode() {
  return new Promise(resolve => {
    uni.scanCode({
      scanType: ['qrCode'],
      success: res => {
        resolve(res && res.result ? String(res.result) : '')
      },
      fail: () => {
        resolve('')
      }
    })
  })
}

/**
 * 扫码并就地分发：楼栋码自己跳页，其余原样返回给调用方。
 * @returns {Promise<string>} 需要调用方处理的内容；'' = 已取消 / 已跳转 / 已消费
 */
export function scanAndDispatch() {
  return scanQrCode().then(result => {
    if (!result) return ''

    const deptQr = parseScanDeptQrResult(result)
    if (deptQr && deptQr.deptId) {
      uni.navigateTo({ url: buildCollegeOverviewUrl(deptQr.deptId) })
      return ''
    }

    const bareId = parseBareScanId(result)
    // 不是裸 id 形态 → 普通二维码，交给调用方
    if (!bareId) return result

    // 裸 id：可能是楼栋码，也可能只是别的数字码 —— 反查一次再决定
    return scanDeptQr(bareId, { silent: true })
      .then(() => {
        uni.navigateTo({ url: buildCollegeOverviewUrl(bareId) })
        return ''
      })
      .catch(() => result)
  })
}
