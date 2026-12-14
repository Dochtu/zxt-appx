import { getToken } from '@/utils/auth'
import { hasConfirmedCurrentVersion } from '@/utils/agreement'
import { initPush, bindPushClientId } from '@/utils/push'
import { startBadgeAutoRefresh } from '@/utils/badge'
import { finishSplash } from '@/utils/splash-session'
import { checkAppUpdate } from '@/utils/app-update'

/** 首页或登录页 onReady 后，释放启动弹窗并补跑冷启动副作用。 */
export function completeSplashLanding() {
  // 门禁已被别人打开（启动页 cancelSplash / 已有一个落地页收尾过）时，本次不重复补跑。
  // 打日志的理由：若启动页走了 cancelSplash 分支，这里会静默跳过，推送与角标定时器
  // 都不会初始化 —— 恰恰是「角标正常但推送没了」这类现象的一个可能来源。
  if (!finishSplash()) {
    console.log('[splash] 启动门禁已打开，本次跳过启动后初始化（推送/角标由首个落地页负责）')
    return
  }

  runPostSplashBootstrap().catch((error) => {
    console.warn('[splash] 落地后初始化失败:', error)
  })
}

async function runPostSplashBootstrap() {
  // 未确认协议的用户由登录页在确认后初始化推送。
  // ★ 这里以前是静默 return：协议版本一变（AGREEMENT_META.version 改动）就会走这条，
  //   推送就此不再初始化，而日志里没有任何痕迹。必须留证据，否则「推送没了」无从查起。
  if (!hasConfirmedCurrentVersion()) {
    console.log('[push] 协议未确认，跳过推送初始化（同意协议后由登录页补跑）')
    return
  }

  Promise.resolve().then(initPush).catch((error) => {
    console.warn('[splash] 推送初始化失败:', error)
  })

  if (getToken()) {
    Promise.resolve().then(bindPushClientId).catch(() => {})
    startBadgeAutoRefresh()
  }

  Promise.resolve().then(() => checkAppUpdate({ manual: false })).catch((error) => {
    console.warn('[splash] 自动检查更新失败:', error)
  })
}
