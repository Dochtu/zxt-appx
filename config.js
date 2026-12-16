// 应用全局配置
export default {
  // 线上后端地址（必须是 https）。
  // ★ 禁止再改回 http / 裸 IP / 穿透地址：Android 9+ 默认禁明文，且明文会泄露 token 与口令。
  //   上游交付文档确认的线上地址为 https://zxt.shicihui.site。
  //   本工作副本当前指向自有部署域名 https://app.zxtong.site（本地联调选择，合并时保留）；
  //   如需与仓库默认对齐，只改这一行。
  baseUrl: 'https://app.zxtong.site',
  clientId: '428a8310cd442757ae699df5d894f051',
  /**
   * 登录态策略：双 Token + 滑动续期。ss
   *
   * 目标：用户活跃期间一直保持登录，只有「主动退出登录」「账号在别处登录（顶号）」
   *       以及账号禁用 / 注销 / 管理员强制下线才失效。
   *
   * ★ 前端不再按本地时间戳计算固定有效期（原 tokenTimeout = 7 天已移除）：
   *   1) 本地时钟可被改成过去时间从而绕过判定；
   *   2) 本地窗口与服务端会话有效期不一致时，会出现「界面还登着但接口全 401」。
   *   会话是否有效的权威判定统一交给服务端，前端只负责在 401 时用 refresh token 换新。
   *
   * mode: 'dual'   双 Token：access token 失效时用 refresh token 静默换取新凭证并重放原请求。
   *       'single' 降级开关：后端刷新接口尚未上线时改成此项，不发起刷新请求，
   *                直接依赖服务端 401 兜底清态；仍不会在本地强制过期。
   */
  auth: {
    mode: 'dual',
    refreshPath: '/auth/refresh',
    refreshTimeout: 10000
  },
  /**
   * App 自动检查更新配置（仅 Android App 端自动下载安装）。
   * checkPath 为免登录接口路径，后续后端接口地址调整时只改这里即可。
   */
  appUpdate: {
    enabled: true,
    checkPath: '/system/app/version/latest',
    timeout: 8000
  },
  /**
   * 固定检查范围（grid-scope）真机联调预览配置。
   * 当后端 `/safety/grid-scope/today-checklist` 尚未上线（返回 404/405）时：
   *   - enabled: true  → 自动从当前登录账号所属部门的真实检查点池中选取 maxPoints 个代表性检查点
   *                      作为负责检查点清单，并与当日真实发起的安全检查任务实时联动四态；
   *   - enabled: false → 严格按未配置范围降级为旧自由模式。
   * ★ 后端部署 `/safety/grid-scope/today-checklist` 后会自动走服务端权威返回，不再触发本预览兜底。
   */
  gridScopePreview: {
    enabled: true,
    maxPoints: 6
  },
  /**
   * 图片地址诊断开关（utils/image-url.js）。
   * true  → 控制台/logcat 打印每张图的 `raw -> resolved` 与加载失败原因，
   *         用来区分「地址不对」「地址对但被拒绝」「数据层没拿到 images」三类故障；
   * false → 完全静默。
   * ★ 发布包必须为 false：每张图都会打印完整 URL（含对象存储地址），泄露敏感资源地址。
   */
  debugMedia: false,
  /**
   * 允许在内置 WebView 中打开的域名白名单（只写 host，不含协议与路径）。
   * 用途：pages/common/webview/index.vue 会校验跳转地址，非白名单一律拦截，
   *      避免被构造型 URL（推送 payload、扫码内容、H5 query）诱导打开钓鱼                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          页。
   * 新增可信域名时必须同步这里，否则页面会打不开。
   */
  allowWebviewHosts: [
    'user.zxtong.site',
    'zxt.shicihui.site'
  ],
  // 应用信息
  appInfo: {
    // 应用名称
    name: "campus-safety-app",
    // 应用版本：仅作兜底，运行时以 uni.getAppBaseInfo().appVersion 为准（见 pages/mine/about）
    // 两份硬编码版本号一定会漂移，别再往上加第三份。
    version: "2.0.5",
    // 应用 logo：直接取打包用的应用图标（static/icons 里替换后的图），
    // 登录页 / 关于页共用这一份，不再单独维护第二张 logo 图
    logo: "/static/icons/192x192.png",
    agreements: [{
        key: "privacy",
        title: "用户隐私协议",
        url: "https://user.zxtong.top/privacy.html"
      },
      {
        key: "service",
        title: "服务政策",
        url: "https://user.zxtong.top/user-agreement.html"
      }
    ]
  }
}
