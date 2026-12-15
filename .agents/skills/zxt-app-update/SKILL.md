---
name: zxt-app-update
description: >-
  Use when releasing new Android/iOS versions, testing or troubleshooting in-app version checks,
  or modifying the auto-update dialog, APK download/install, or iOS external-link flow in zxt-appx.
---

# ZXT App Update Runbook & Architecture

Manages automatic cold-start and manual ("关于我们") version checking, full-screen `dialogPage` presentation over `tabBar`, Android in-app APK download/install, and iOS internal-link / OTA (`itms-services://`) updates in `zxt-appx` (uni-app x Vapor mode).

For full backend endpoint schemas, field normalization, and version-comparison rules, see [Backend API Contract & State Machine](./references/api-contract.md).

## Architecture & Key Files

| File | Responsibility |
| --- | --- |
| `config.js` | `appUpdate` config (`enabled`, `checkPath`, `timeout`) and fallback `appInfo.version` |
| `manifest.json` | Package `versionName` / `versionCode` and Android `REQUEST_INSTALL_PACKAGES` permission |
| `api/appUpdate.js` | Unauthenticated `fetchLatestAppVersion()` (`isToken: false`, `clientid` header) |
| `utils/app-update-core.js` | Pure version normalization, strict `!==` comparison, URL validation, notes parsing |
| `utils/app-update.js` | Runtime platform check, state machine (`updateState`), `dialogPage` / `showModal` fallback, Android 4-thread native downloader / throttled `uni.downloadFile` & `uni.installApk`, `openIosUpdateLink()` |
| `pages/common/update-dialog/index.uvue` | Transparent `dialogPage` (`disableScroll: true`), `onBackPress` guard, progress bar + live speed (`MB/s`),「后台下载 / 后台继续」, retry & copy-link fallback |
| `uni_modules/zxt-app-downloader` | Android UTS plugin using 4-thread HTTP Range buffered downloads + `WAKE_LOCK` + native notification bar progress (with single-stream fallback) |
| `uni_modules/zxt-external-url` | iOS UTS plugin (`openExternalUrl`) wrapping `UIApplication.shared.open` |
| `nativeResources/ios/Info.plist` | `LSApplicationQueriesSchemes` (`itms-services`, `itms-apps`) |
| `App.uvue` | `onAppShow` (`syncAppUpdateOnResume`) and `onAppHide` (`pauseUpdatePolling`) lifecycle sync |
| `utils/app-bootstrap.js` / `pages/home/index.uvue` | Cold-start auto-check after splash & privacy agreement gates |
| `pages/mine/about/index.uvue` | Manual「检查更新」entry |
| `scripts/test-update-regressions.cjs` | VM regression suite covering core, Android, iOS, fallback, and `onBackPress` |

## Workflow 1: Release a New Version (Android & iOS)

Follow this exact order so users never see an update prompt pointing to a missing package:

1. **Bump version in `manifest.json` & `config.js`** (shared for both platforms):
   - Set `manifest.json` `versionName` to the new release (e.g., `"2.0.7"`).
   - Increment `manifest.json` `versionCode` strictly higher than the previous release (e.g., `"213"` → `"214"`); Android blocks installs with a lower `versionCode`.
   - Sync `config.js` `appInfo.version` to match `versionName`.
2. **Build packages**:
   - **Android**: Build `.apk` with the same `packagename` (`com.campussafety`) and signing keystore as production, otherwise Android rejects overwrite install with a signature conflict. Ensure custom base/package includes `uni_modules/zxt-app-downloader` for 4-thread HTTP Range native downloads (older bases fall back to 200ms-throttled `uni.downloadFile`).
   - **iOS (Internal Distribution)**: Build `.ipa` with the same Bundle ID and a valid Enterprise (In-House) or Ad-Hoc (containing target device UDIDs) certificate. Ensure the installed client build includes `uni_modules/zxt-external-url` and `nativeResources/ios/Info.plist` (`LSApplicationQueriesSchemes`) so `UIApplication.shared.open` works.
3. **Upload & verify direct HTTPS access**:
   - **Android**: Upload `.apk` to object storage / server and confirm the HTTPS URL downloads directly without login or 403/404.
   - **iOS (choose one distribution mode)**:
     - **Direct OTA (`itms-services://`)**: Upload `.ipa` and update `manifest.plist` (`software-package` URL, `bundle-identifier`, `bundle-version`), then upload `manifest.plist`. **Both `.ipa` and `manifest.plist` MUST be served over CA-trusted HTTPS** (HTTP or self-signed certs fail with "无法安装"). The backend `downloadUrl` is `itms-services://?action=download-manifest&url=https://.../manifest.plist`.
     - **Internal Web Landing Page (`https://`)**: Upload `.ipa` to an internal distribution platform (e.g., Pgyer/Fir/self-hosted page) and verify the `https://...` landing URL opens cleanly in iOS Safari.
4. **Publish backend version record (LAST)**:
   - Insert/enable the `platform: "android"` and/or `platform: "ios"` record matching the exact `versionName`, `versionCode`, `downloadUrl`, `releaseNotes`, and `forceUpdate`.
5. **Verify**:
   - Open `GET {baseUrl}/system/app/version/latest?platform=android` and `GET {baseUrl}/system/app/version/latest?platform=ios` in a browser to confirm `data` is non-null.
   - Launch an older version on Android & iOS devices (or tap「检查更新」in「关于我们」):
     - **Android**: Verify prompt → in-app download progress (and「后台下载」notification progress + app backgrounding) → `uni.installApk` overwrite install → no prompt after upgrade.
     - **iOS**: Verify prompt → tapping「立即更新」opens the system OTA install dialog (`itms-services://`, system downloads in background) or Safari landing page (`https://`), and「后台继续」allows normal app usage while updating → overwrite install completes → no prompt after upgrade.

## Workflow 2: Test & Troubleshoot Updates

### Local Test Version Setup
To test upgrading against an already-published backend version (e.g. `2.0.6 / 213`), temporarily set `manifest.json` (`versionName` / `versionCode`) and `config.js` (`appInfo.version`) one version lower (e.g. `2.0.5 / 212`), rebuild/run on device, and verify overwrite install. Remember to restore/bump before releasing.

### Troubleshooting via `[app-update]` Console Logs
`utils/app-update.js` logs `[app-update] check start`, `[app-update] response`, `[app-update] check failed`, and `openDialogPage success / fail`.

| Symptom | Log / Cause | Fix |
| --- | --- | --- |
| Toast says「当前已是最新版本」when update is expected | `reason: "invalid-payload"` or `data: null` | Query `{baseUrl}/system/app/version/latest?platform=android&versionName=...&versionCode=...` directly. In RuoYi-Vue-Plus backends, unauthenticated queries often return `null` due to multi-tenant SQL filtering—ignore tenant plugin on this query (`TenantHelper.ignore` / `@InterceptorIgnore(tenantLine = "true")`) or ensure an enabled `android`/`ios` record exists with a valid `downloadUrl`. |
| Dialog does not cover screen or appears blank in Vapor | Missing `disableScroll: true` or stale `animationType` | Ensure `pages.json` entry `pages/common/update-dialog/index` keeps `"navigationStyle": "custom"`, `"backgroundColor": "transparent"`, and `"disableScroll": true`. |
| Manual「检查更新」ignored after failed cold-start open | `updateState.visible` stuck `true` without `activeDialogPage` | `checkAppUpdate({ manual: true })` automatically resets `visible` when `!activeDialogPage`; verify device isn't running an older bundle. |
| iOS「立即更新」falls back to Safari copy-link | Custom base built before adding `zxt-external-url` | Rebuild iOS custom base / package with `uni_modules/zxt-external-url` and `nativeResources/ios/Info.plist` (`LSApplicationQueriesSchemes`). |
| iOS OTA prompt says「无法安装」or fails silently | Non-CA HTTPS, mismatched `manifest.plist`, or missing cert/UDID | Ensure `.ipa` and `manifest.plist` use CA-trusted HTTPS (no HTTP/self-signed certs), `bundle-identifier` & `bundle-version` in `manifest.plist` match the `.ipa`, and the Enterprise/Ad-Hoc provisioning covers the device; first-time Enterprise installs require trusting the developer in `设置 → 通用 → VPN与设备管理`. |
| Web preview shows「当前平台暂不支持在线检查更新」 | Intentional guard in `getUpdatePlatform()` | Web/H5 previews (`uniPlatform !== 'app'`) and unsupported OSes skip APK/OTA updates by design. |

## Workflow 3: Modify Update Code & Verify

### Hard Constraints (uni-app x Vapor Mode)
- **Never chain `.then()` on `uni.downloadFile`**: It returns a `DownloadTask`, not a Promise (enforced by `lint-appx.py` rule E18). Always use `success`/`fail` callbacks and `task.onProgressUpdate(...)`.
- **Keep `update-dialog/index.uvue` ucss-compliant**: Single flat class selectors only (no descendant/sibling selectors or `&` nesting), no `scoped`, no `gap`/`vh`/`vw`/`min()`/`overflow-y: auto` (use `<scroll-view scroll-y>`), all text inside `<text>`, and semicolons on every declaration.
- **Keep `utils/app-update-core.js` zero-dependency**: No `uni` or `vue` imports so VM unit tests run directly.

### Verification Commands
Run all static checks (and the regression suite with Node.js) after every change:

```powershell
python scripts/check-deps.py
python scripts/check-routes.py
python scripts/check-style-syntax.py
python scripts/lint-appx.py
node --experimental-vm-modules --no-warnings --test scripts/test-update-regressions.cjs
node --experimental-vm-modules --no-warnings scripts/test-review-regressions.cjs
```
