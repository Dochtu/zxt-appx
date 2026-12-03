/**
 * 协议内容数据源（唯一来源）。
 *
 * 说明：
 * 1) 本文件是《用户隐私协议》《服务政策》正文的**唯一数据源**；
 * 2) App 内页面（pages/common/agreement）直接读取本数据渲染；
 * 3) 部署用的静态 HTML 由 scripts/build_agreement_site.py 从本文件生成，
 *    因此「App 内置正文」与「域名上的 HTML」天然一致，不存在两份文案不同步的问题；
 * 4) 修改正文后请执行 `python scripts/build_agreement_site.py` 重新生成静态页面。
 *
 * 数据文件放在 utils/ 而不是 static/：static 目录只做原样拷贝、不参与编译，
 * 里面的 json 无法被 import 引用。
 */
import data from './agreement-data.js'

/** 协议全局元信息（版本号升级会让引导弹框重新触发一次） */
export const AGREEMENT_META = data.meta || { version: '1.0', updatedAt: '', company: '', email: '' }

/** 协议正文：{ privacy, service } */
export const AGREEMENT_CONTENTS = {
  privacy: data.privacy,
  service: data.service
}

export default AGREEMENT_CONTENTS
