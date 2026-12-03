# 智巡通 App 端实现说明

[返回项目首页](../README.md)

智巡通为团队项目，本人主要负责 App 端页面开发、功能模块开发，以及业务流程联调与调试。本文记录源码中的模块关系，便于阅读与演示；项目具备的能力与个人承担的工作分别说明。

## 业务代码阅读顺序

| 步骤 | 阅读入口 | 关注点 |
| --- | --- | --- |
| 1. 页面与路由 | [pages.json](../pages.json)、[任务中心](../pages/index.uvue) | 页面跳转、列表加载和操作入口 |
| 2. 派发与办理 | [巡检页面](../pages/work/publishtask/publishtask.uvue)、[任务办理](../pages/taskReply/index.uvue) | 检查点选择、输入状态、照片上传和提交结果 |
| 3. 表单展示 | [角色表单](../components/app-safety-role-form/app-safety-role-form.uvue)、[检查表格](../components/app-safety-form-table/app-safety-form-table.uvue) | 多角色展示、可编辑与只读状态、横向表格 |
| 4. 接口与数据 | [接口适配](../api/inspectionForm.js)、[序列化](../utils/inspection-serialize.js) | 接口空数据、字段归一化和提交载荷 |
| 5. 记录汇总 | [日检记录](../utils/safety-daily-records.js)、[日检汇总](../utils/safety-daily-summary.js) | 记录标识、重复记录与时间顺序 |

## 草稿和照片上传

[field-draft.js](../utils/field-draft.js)封装草稿读写、页面作用域校验和照片文件处理，[safety-form-page.js](../utils/safety-form-page.js)承载安全表单的共享交互逻辑。

调试时可沿“输入字段 → 暂存 → 离开页面 → 返回恢复 → 上传照片 → 提交”观察状态变化。照片仍在上传、上传失败或页面已切换时，需要分别检查页面提示与后续回调的处理，避免把异步结果写入错误页面。

## 接口联调与鉴权续期

[request.js](../utils/request.js)为请求入口，[token-refresh.js](../utils/token-refresh.js)协调双 Token 续期。多个请求遇到鉴权失败时共享同一刷新 Promise；会话版本用于区分账号切换前后的回调。

这部分是项目的公共能力。联调时需区分网络失败、业务失败和明确鉴权失败，并结合[会话管理](../utils/session.js)检查页面是否正确保留输入或跳转登录。

## Android 原生扩展

| 模块 | 项目中的实现 | 代码入口 |
| --- | --- | --- |
| 记住登录信息 | Android Keystore 管理 AES 密钥，AES/GCM 密文写入应用私有 SharedPreferences | [Kotlin 实现](../uni_modules/zxt-login-secret/utssdk/app-android/LoginSecretNative.kt) |
| OPPO 数字角标 | UTS 调用 Android `ContentResolver.call`，返回调用结果码用于诊断 | [OPPO 通道](../uni_modules/zxt-oplus-badge/utssdk/app-android/index.uts) |
| 通用桌面角标 | 引入第三方插件及其 ShortcutBadger 实现 | [第三方模块说明](../uni_modules/xtf-brage/readme.md) |

页面及业务模块通过桥接使用这些能力。接口返回结果、系统权限、厂商 launcher 是否展示角标是不同层次，实际显示效果需要真机核验。

## 一次业务演示

使用演示账号完成：登录 → 打开任务中心 → 查看任务 → 填写反馈与上传照片 → 查看结果。再展示安全检查表的草稿恢复和记录汇总，配合对应页面源码说明输入、请求、状态与返回结果的关系。

业务回归入口为 [test-review-regressions.cjs](../scripts/test-review-regressions.cjs)。仓库静态检查和模拟回归不能代替后端联调及真机验证。
