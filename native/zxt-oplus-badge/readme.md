# zxt-oplus-badge（暂存，待 UTS 编译问题解决后移回 uni_modules）

> 2026-11-05：首次放入 `uni_modules` 后整包编译失败（HBuilderX 5.33 字节码模式，无错误详情）。
> 已移出 `uni_modules` 恢复可编译状态。`index.uts` 已改为最小依赖版（只 import 三类、
> 只返回字符串、去掉自定义 type / 对象字面量 / Build / Intent），待报错原文确认后再移回。
> 移回步骤：整个目录复制到 `uni_modules/`，并在 `utils/badge.js` 里加回 OPPO 分支。

OPPO / 一加 / realme 桌面数字角标的**自研实现**，按 OPPO 开放平台官方文档直接调用，不依赖任何三方角标库。

- 官方文档：<https://open.oppomobile.com/documentation/page/info?id=13844>
- 平台：仅 Android（`utssdk/app-android`），宿主为 uni-app x
- 依赖：无。角标权限由宿主 `manifest.json` 声明，本插件不重复声明

## 接口

```uts
import { setOppoBadge, isOppoFamily, getLauncherPackage } from '@/uni_modules/zxt-oplus-badge'

isOppoFamily()             // 是否 OPPO / 一加 / realme
setOppoBadge(12)           // → { ok: boolean, code: string, count: number }
getLauncherPackage()       // 默认桌面包名，诊断用
```

`setOppoBadge` 的 `ok` **严格对应文档判据**：`ContentResolver.call()` 返回非空 `Bundle`。
`code` 取值：

| code | 含义 |
|---|---|
| `ok` | 返回非空 Bundle，调用生效 |
| `empty-result` | 返回 null，按文档判定未生效 |
| `exception` | call 抛异常（详情见 logcat `set oplus badge count failed`） |
| `no-context` | 取不到 Application Context，调用时机太早 |

## 文档要点（改代码前必对）

| 项 | 值 |
|---|---|
| uri | `content://com.android.badge/badge` |
| method | `setAppBadgeCount` |
| extras | `Bundle.putInt("app_badge_count", count)` |
| 第三参 | 固定 `null` |
| 成功判据 | `result` 不为空 |
| 必打日志 | `set oplus badge count:<count>` / 失败 `set oplus badge count failed<e>` |
| 版本要求 | ColorOS 16 及以上 |

## 为什么不用 ShortcutBadger（xtf-brage）

1. 它丢弃 `ContentResolver.call()` 的返回值与异常 —— 而返回值正是官方唯一的生效判据，导致失败完全不可观测；
2. 它按**默认桌面包名**匹配 `SUPPORTED_LAUNCHERS` 才分派 badger，库内登记的是 2017 年之前的
   `com.oppo.launcher`，ColorOS 12+ 已改为 `com.oplus.launcher`。匹配不上时静默落到 `DefaultBadger`：
   不调用、不抛异常、不打日志。

## 注意

- 改了 `utssdk` 下任何文件都必须**重打自定义基座**，热更新不生效。
- 若把 `targetSdkVersion` 改到低于 ColorOS 16 对应版本，本接口在旧系统上可能没有 provider，
  `call` 会抛异常并返回 `code=exception`，此时应回落到通知/红点方案。
