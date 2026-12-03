# 智巡通 · ZXT App X

面向校园安全管理的移动巡检 App，连接隐患发现、任务派发、整改反馈、审核确认和检查记录汇总。

**团队项目 · 本人主要负责 App 端页面开发、功能模块开发，以及业务流程联调与调试。**

项目使用 **uni-app x 蒸汽模式、Vue 3、Pinia 和 UTS**。当前源码版本为 `2.0.2 / 209`，包含 Android、iOS、HarmonyOS 配置与适配代码；业务界面主要采用 `.uvue` 和 JavaScript 实现。

## 界面预览

手机尺寸 Web 预览截图，使用合成账号和任务；以下图片不是 Android 原生截图。运行环境见[截图说明](docs/screenshots/README.md)。

<p>
  <img src="docs/screenshots/01-home-web.png" width="230" alt="首页任务（演示数据）" />
  <img src="docs/screenshots/02-task-center-web.png" width="230" alt="任务中心（演示数据）" />
  <img src="docs/screenshots/03-safety-workbench-web.png" width="230" alt="安全管理与日检表（演示数据）" />
</p>

## 核心业务

| 场景 | App 端能力 |
| --- | --- |
| 任务处理 | 首页统计、任务列表、任务详情、任务派发和整改反馈 |
| 安全检查 | 日检、周巡、月调度表，角色化填写、草稿恢复、签字与汇总 |
| 组织协同 | 学院总览、检查点选择、待确认记录和我方记录 |
| 个人中心 | 登录、个人资料、头像、密码管理和水印设置 |
| 移动端集成 | 图片上传、扫码、推送、桌面角标及表格导出 |

```mermaid
flowchart LR
    A[发现隐患] --> B[派发巡检任务]
    B --> C[填写表单与上传照片]
    C --> D[整改反馈]
    D --> E[审核确认]
    E --> F[检查记录汇总]
```

## 个人职责与源码入口

本人参与 App 端页面与功能模块开发，并进行业务流程联调与调试。下面列出主要代码入口，便于结合实际页面阅读业务流程。

| 阅读方向 | 代码入口 |
| --- | --- |
| 首页与任务中心 | [首页](pages/home/index.uvue)、[任务中心](pages/index.uvue)、[首页组件](components/app-home-dashboard/app-home-dashboard.uvue) |
| 巡检派发与任务办理 | [安全检查](pages/work/publishtask/publishtask.uvue)、[任务办理](pages/taskReply/index.uvue) |
| 检查表与页面联动 | [表单组件](components/app-safety-role-form/app-safety-role-form.uvue)、[表格组件](components/app-safety-form-table/app-safety-form-table.uvue)、[字段草稿](utils/field-draft.js) |
| 数据处理与接口联调 | [检查表接口](api/inspectionForm.js)、[表单序列化](utils/inspection-serialize.js)、[日检记录去重](utils/safety-daily-records.js) |
| 已有业务回归 | [回归测试](scripts/test-review-regressions.cjs) |

[移动端实现说明](docs/mobile-engineering.md)进一步说明草稿、照片上传、鉴权续期和原生扩展的实现位置。

## 本地运行

1. 使用支持 uni-app x 蒸汽模式的 HBuilderX 打开根目录。入口使用 HBuilderX 内置的 Vue / Pinia，根目录无需执行 `npm install`。
2. 在 [config.js](config.js) 配置后端地址、客户端标识、续期接口和 WebView 域名。业务后端与账号需单独准备。
3. 在 [manifest.json](manifest.json) 检查 AppID、包名、权限和推送配置，通过 HBuilderX 运行到设备；UTS 插件需要相应的自定义基座。

Web 预览通过根目录 `index.html` 的 `/main` 入口启动；在 HBuilderX 选择运行到浏览器即可。Web 预览不包含 App 原生插件效果。

详细配置见[开发与运行说明](docs/development.md)，鸿蒙签名见[平台配置说明](harmony-configs/README.md)。证书、私钥和本机签名口令不入库。

## 开发检查

在根目录安装好 Python 3 与 Node.js 后执行：

```sh
python scripts/check-deps.py
python scripts/check-routes.py
python scripts/check-style-syntax.py
python scripts/lint-appx.py
node --experimental-vm-modules --no-warnings scripts/test-review-regressions.cjs
```

脚本覆盖静态依赖、语法、路由、样式规则和部分业务回归。原生插件、推送和发行包需另做构建与真机验证。

## 文档与目录

- [移动端实现说明](docs/mobile-engineering.md)：业务路径、关键模块和代码阅读顺序。
- [开发与运行说明](docs/development.md)：环境配置和初次导入记录。
- [迁移记录](docs/migration-notes.md)：旧工程迁移经验，阶段性状态以当前源码为准。
- [后端联调说明](deliverables/智巡通App改进-后端联调总文档-20261203.md)：App 与后端联调事项。

`pages/` 存放业务页面，`components/` 存放通用及业务组件，`api/` 封装接口，`utils/` 承载共享逻辑，`uni_modules/` 包含原生扩展及第三方模块。

仓库保留原有 [MIT 许可](LICENSE)和版权声明。`uni_modules/xtf-brage` 为第三方模块，其 Java 源码不作为个人开发成果说明。
