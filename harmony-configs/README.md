# harmony-configs —— 鸿蒙（HarmonyOS）原生配置覆盖层

uni-app x 不会把鸿蒙的包名、签名证书、权限写进 `manifest.json`。这些信息由本目录在构建阶段**整文件覆盖**到自动生成的鸿蒙工程（`unpackage/dist/build/app-harmony/`）中。

## 目录内容

| 文件 | 作用 | 是否入库 |
| --- | --- | --- |
| `build-profile.json5` | 签名证书（p12/cer/p7b）、SDK 版本、构建模式 | ❌ 含密码密文，已被 `.gitignore` 排除 |
| `entry/src/main/module.json5` | 应用权限（网络、相机）、uni-push 的 GETUI_APPID | ✅ |
| `entry/src/main/resources/base/element/string.json` | 权限申请理由等字符串资源 | ✅ |

## 签名材料位置

三个文件必须存在，**绝对路径**写在 `build-profile.json5` 里：

- 私钥库：`C:\Users\10509\Desktop\Harmony\zxtong_hy.p12`（别名 `zxtong_debug_hy`）
- 证书：`C:\Users\10509\Desktop\Harmony\zxtong_release_certificate.cer`
- 签名描述文件：`C:\Users\10509\Desktop\Harmony\zxtong_release_profileRelease.p7b`

其中的 `storePassword` / `keyPassword` 是 hvigor 的加密密文（`00000018…` 开头），**不能替换成明文密码**——hvigor 会报 `The length of the storePassword or keyPassword ... is less than 32` 并中断构建。密文由 HBuilderX / DevEco 的证书配置对话框生成。

## 换机器 / 重配证书

1. 把上述三个文件拷到新机器的同一位置，或修改 `build-profile.json5` 里的路径；
2. 若密文无法解密（换了机器后 DevEco 的加密材料不匹配），删掉本目录的 `build-profile.json5`，在 HBuilderX 里打开 `manifest.json` →【鸿蒙 App 配置】→ 点【配置发布证书】重新选这三个文件并输入密码，HBuilderX 会重新生成一份可用的配置；
3. 打包：`发行` → `App-Harmony-本地打包`。产物在 `unpackage/dist/build/app-harmony/`。

## 与 manifest.json 的分工

- `app-harmony.distribute.bundleName`（`com.campussafety.hy`）留在 `manifest.json`，它是包名；
- 华为 AGC 的 App ID / Client ID（`6917620272232526534`）不在任何项目文件里，只存在于 AGC 后台与 `agconnect-services.json`；
- 签名、SDK 版本、权限归本目录。
