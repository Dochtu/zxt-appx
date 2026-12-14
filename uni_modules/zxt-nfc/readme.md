# zxt-nfc

自研三端（Android / iOS / HarmonyOS NEXT）NFC NDEF 读写 UTS 插件，面向检查点“碰一碰录入”与标签写入校验场景。

## 导出接口（三端统一）

- `getNfcStatus(): string`：返回 JSON `{ supported, enabled, canWrite, platform, reason }`
- `openNfcSettings(): boolean`：尝试跳转到系统 NFC 设置页（iOS 返回 `false`）
- `setNfcForegroundGuard(enabled: boolean): boolean`：在页面前台期间保持 `readerMode` 拦截（Android / HarmonyOS 生效，iOS 返回 `false`），防止贴卡后或页面停留期间弹出系统「选择打开的应用」
- `startNfcRead(alertMessage: string, callback: (resJson: string) => void): void`
- `startNfcWrite(text: string, lockReadOnly: boolean, alertMessage: string, callback: (resJson: string) => void): void`
- `stopNfcSession(): void`

## 防系统弹窗设计

1. **写入格式**：三端统一写入私有 NDEF MIME 记录（`application/vnd.zxt.cp`），避免 `text/plain` 被记事本/浏览器/第三方 NFC 工具抢占匹配；读取端同时兼容旧的 Text / URI 记录。
2. **持续前台拦截与冷却保护**：Android 与 HarmonyOS 保持单次 `readerMode` 注册不断开，并在单次读写完成后延迟 2 秒再释放（若页面已启用 `setNfcForegroundGuard(true)` 则全程保持直到 `onHide`/`onUnload`），避免卡片未移开时系统调度复活。

## 打包与真机验证前置条件

1. **三端均需重新制作自定义基座 / 原生打包**（公共基座不包含自研原生权限与插件代码）。
2. **Android**：清单声明 `android.permission.NFC` 与 `android.hardware.nfc (required="false")`，采用 `NfcAdapter.enableReaderMode` 避免触发系统默认读卡弹窗。
3. **iOS**：
   - `Info.plist` 声明 `NFCReaderUsageDescription`
   - `UTS.entitlements` 声明 `com.apple.developer.nfc.readersession.formats` = `["TAG"]`（iOS 13+ 禁止使用已废弃的 `NDEF`，`TAG` 同时涵盖 NDEF 读写）
   - 需在 Apple Developer 后台为对应 App ID 勾选 **NFC Tag Reading** 并重新生成 `.mobileprovision` 描述文件。
   - 仅支持 iPhone 7+ / iOS 13+ 真机，不支持模拟器和 iPad。
4. **HarmonyOS NEXT**：`module.json5` 声明 `ohos.permission.NFC_TAG`，通过 `@kit.ConnectivityKit` 的 `tag.on('readerMode')` 读取与写入。

## 贴纸硬件要求

- 推荐使用 **NFC Forum Type 2（NTAG213 / NTAG215 / NTAG216）**，并要求供应商**出厂已 NDEF 格式化**（iOS CoreNFC 无法格式化未初始化的空白卡）。
- 禁止使用 MIFARE Classic（S50）或纯 UID 卡，iPhone 无法读取。
- 贴在金属门框、配电箱、消防栓铁箱、实验室金属柜表面时，必须使用**抗金属 NFC 贴纸**。
