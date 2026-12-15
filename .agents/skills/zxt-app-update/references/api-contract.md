# Backend API Contract & State Machine

## 1. Endpoint Specification

Configured in `config.js` (`appUpdate.checkPath`, default `/system/app/version/latest`, timeout `8000` ms).

- **Method**: `GET`
- **Auth**: Unauthenticated (`headers: { isToken: false }`), sends `clientid: config.clientId` header so update checks work on the login page before authentication.
- **Query Parameters**:
  - `platform`: `'android'` or `'ios'`
  - `versionName`: Local normalized version name (from `uni.getAppBaseInfo().appVersion`, fallback `config.appInfo.version`)
  - `versionCode`: Local build number (from `uni.getAppBaseInfo().appVersionCode`)

### Android Response Example
```json
{
  "code": 200,
  "msg": "操作成功",
  "data": {
    "versionName": "2.0.7",
    "versionCode": 214,
    "title": "发现新版本 v2.0.7",
    "releaseNotes": "1. 优化日常巡检照片上传稳定性\n2. 修复已知问题",
    "downloadUrl": "https://app.zxtong.site/download/zxt-2.0.7.apk",
    "forceUpdate": false,
    "fileSize": "38.5 MB",
    "publishTime": "2026-12-14"
  }
}
```

### iOS Response Example (Direct OTA via `itms-services://`)
```json
{
  "code": 200,
  "msg": "操作成功",
  "data": {
    "versionName": "2.0.7",
    "versionCode": 214,
    "releaseNotes": "1. 支持 iOS 内部分发更新",
    "downloadUrl": "itms-services://?action=download-manifest&url=https://app.zxtong.site/ios/manifest.plist",
    "forceUpdate": false
  }
}
```

### iOS Response Example (Internal Web Landing Page)
```json
{
  "code": 200,
  "msg": "操作成功",
  "data": {
    "versionName": "2.0.7",
    "versionCode": 214,
    "releaseNotes": "1. 支持 iOS 内部分发页更新",
    "downloadUrl": "https://app.zxtong.site/ios-install.html",
    "forceUpdate": false
  }
}
```

### iOS `manifest.plist` Reference Template (for `itms-services://` OTA)
Both `manifest.plist` and the `.ipa` URL inside it must be served over CA-trusted HTTPS:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>items</key>
  <array>
    <dict>
      <key>assets</key>
      <array>
        <dict>
          <key>kind</key>
          <string>software-package</string>
          <key>url</key>
          <string>https://app.zxtong.site/ios/zxt-2.0.7.ipa</string>
        </dict>
      </array>
      <key>metadata</key>
      <dict>
        <key>bundle-identifier</key>
        <string>YOUR_IOS_BUNDLE_ID</string>
        <key>bundle-version</key>
        <string>2.0.7</string>
        <key>kind</key>
        <string>software</string>
        <key>title</key>
        <string>智巡通</string>
      </dict>
    </dict>
  </array>
</dict>
</plist>
```

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `versionName` | `string` | Recommended | Primary comparison key (`"v2.0.7"` normalizes to `"2.0.7"`) |
| `versionCode` | `number \| string` | Optional | Fallback comparison key when `versionName` is omitted |
| `downloadUrl` | `string` | Yes | Android: `http(s)://...`; iOS: `https://`, `http://`, `itms-services://`, or `itms-apps://` |
| `releaseNotes` | `string \| string[]` | Recommended | Newline-delimited string or string array; falls back to `["优化应用体验并修复已知问题"]` |
| `title` | `string` | Optional | Defaults to `发现新版本 v{versionName}` |
| `forceUpdate` | `boolean \| number \| string` | Optional | Accepts `true`, `1`, `"1"`, `"true"`; hides cancel/dismiss and blocks hardware back |
| `fileSize` | `string` | Optional | Displayed in dialog metadata line |
| `publishTime` | `string` | Optional | Displayed in dialog metadata line |

If `data` is `null`, empty, missing both version fields, or `downloadUrl` fails scheme validation, `normalizeUpdatePayload()` returns `null` (auto-check is silent; manual check toasts「当前已是最新版本」).

## 2. Version Comparison Rules (`utils/app-update-core.js`)

Strict inequality (`!==`) is used so emergency rollbacks also prompt users:

1. `normalizeVersionName`: trims whitespace and strips leading `v` / `V`.
2. If backend returns non-empty `versionName`: prompt iff `remote.versionName !== local.versionName`.
3. Else if both backend and local have non-empty `versionCode`: prompt iff `remote.versionCode !== local.versionCode`.
4. Otherwise return `shouldUpdate: false` (`reason: 'version-uncomparable'`).

## 3. Runtime State Machine (`utils/app-update.js`)

`idle` → `prompt` → `downloading` (Android) / `installing` → `ready` / `failed`

- **Session dismissal**: Clicking「暂不更新」stores `dismissedVersionKey` in memory (re-prompts next cold launch; ignored when `forceUpdate: true` or during manual checks).
- **Android background download (`downloadMode: 'native' | 'uni'`)**:
  - Primary path uses `uni_modules/zxt-app-downloader` (native 4-thread HTTP Range downloader with 256 KB buffers, `PARTIAL_WAKE_LOCK`, and notification bar progress, falling back to single-stream if server omits `206` Range) so downloads saturate available bandwidth and continue in the background. Falls back automatically to 200ms-throttled `uni.downloadFile` if the native plugin is absent.
  - Clicking「后台下载」(`enterBackgroundDownload()`) sets `backgrounded: true` and closes the dialog without cancelling the download; `pages/mine/about/index.uvue` shows live progress (`下载中 X%` / `待安装`), and tapping「检查更新」reopens the dialog.
  - `App.uvue` calls `pauseUpdatePolling()` in `onAppHide` (stops JS interval without cancelling native download) and `syncAppUpdateOnResume()` in `onAppShow` (re-queries native progress, reopens dialog & installs on completion, and recovers completed APKs across restarts via `getSavedBackgroundDownload()`).
- **Android APK caching**: Successful download saves `downloadedFilePath`; if `uni.installApk` fails (e.g., returning from "Install unknown apps" permission settings), 「立即安装」/「重试安装」reuses `downloadedFilePath` without re-downloading.
- **iOS internal link (`downloadMode: 'ios-link'`)**: `startUpdateDownload()` delegates to `openIosUpdateLink()` → `openExternalUrl(url, cb)`. After handoff (`ready` / `installing`), non-force updates can tap「后台继续」(`enterBackgroundDownload()`) to use the app normally while iOS downloads/installs in the background; `syncAppUpdateOnResume()` re-surfaces `forceUpdate` dialogs if closed. On failure or missing native plugin, enters `failed` with「复制链接」(Safari toast) and「重新打开」.
