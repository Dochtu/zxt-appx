# 开发与运行说明

本文保留项目原有的配置、启动及开发说明。源码入口和当前功能概览见[项目首页](../README.md)。


智巡通是一款面向校园安全管理的移动巡检 App，围绕“发现隐患 → 派发任务 → 整改反馈 → 审核确认 → 汇总留档”组织日常工作，帮助网格员、安全员和管理人员协同完成校园安全检查。

本仓库提供基于 **uni-app x 蒸汽模式（Vapor）** 的 App 前端，采用 Vue 3 组合式 API、Pinia 和 UTS 原生插件。当前应用版本为 **2.0.2**（构建号 `209`），工程包含 Android、iOS 和 HarmonyOS 的配置与适配代码。

## 主要功能

- **首页与任务中心**：查看任务统计、待办事项、我发起的任务及任务详情。
- **巡检与隐患整改**：选择检查点、发布任务、填写问题、上传现场照片、提交整改结果并审核闭环。
- **安全检查表**：支持日检表、周巡表、月调度表，提供角色化填写、草稿恢复、签字与检查记录汇总。
- **组织与周期巡检**：学院总览、周期巡检、下级记录汇总及待确认记录。
- **通知与移动端能力**：集成 uni-push，包含 Android 桌面角标、图片水印、扫码、图片分析接口与表格导出等适配代码。
- **账号与个人中心**：登录、双 Token 续期、个人资料、头像、密码管理、隐私协议与服务政策。

## 技术栈

| 层次 | 技术与实现 |
| --- | --- |
| 应用框架 | uni-app x、Vapor、Vue 3 组合式 API |
| 状态管理 | Pinia |
| 页面与样式 | `.uvue`、SCSS、UCSS 兼容样式 |
| 业务与接口 | JavaScript 工具模块、统一请求与会话续期 |
| 原生扩展 | UTS、Kotlin、Swift；登录加密与桌面角标插件 |
| 开发与检查 | HBuilderX、Python、Node.js |

## 本地运行

1. 使用支持 uni-app x 蒸汽模式的 **HBuilderX** 打开仓库根目录。工程使用 HBuilderX 内置依赖，根目录无需执行 `npm install`；现有入口代码按 HBuilderX 5.25+ 的 Pinia 支持编写。
2. 在 [`config.js`](../config.js) 中按部署环境配置 `baseUrl`、`clientId`、登录续期接口和 `allowWebviewHosts`。后端接口、业务账号和推送服务需要单独准备，本仓库不包含服务端。
3. 检查 [`manifest.json`](../manifest.json) 的 DCloud AppID、包名、平台权限和 uni-push 配置。更换 AppID 或发布主体时，需要同步配置对应平台的推送服务。
4. 通过 HBuilderX 运行到目标设备。涉及 `uni_modules/*/utssdk` 的原生插件时，按 HBuilderX 提示制作或重打自定义基座；修改原生插件后需要重新构建基座。
5. 发行前配置各平台签名，并在真实设备验证登录、图片上传、任务处理、表单提交及通知。仓库中的平台适配代码不等于三端已经完成发行验收。

### 鸿蒙签名配置

发布到 GitHub 的 `manifest.json` 不包含签名口令和证书路径。请通过 HBuilderX / DevEco 的证书配置界面为本机生成签名配置；`harmony-configs/build-profile.json5` 以及证书和私钥文件已被忽略。

已有工作目录在本次迁移前的完整 `manifest.json` 保存在 `.git/github-import-backup/manifest.with-local-signing.json`，仅用于本机恢复，不会上传。克隆仓库后请自行配置证书，具体说明见 [`harmony-configs/README.md`](../harmony-configs/README.md)。

## 项目结构

```text
api/               后端接口封装
components/        通用组件、任务卡片与安全检查表组件
pages/             首页、任务、巡检、安全表单与个人中心
store/             Pinia 状态管理
utils/             请求鉴权、表单、草稿、汇总、导出等业务逻辑
uni_modules/       UTS 原生插件与第三方模块
native/            原生扩展源码
nativeResources/   平台原生资源
harmony-configs/   HarmonyOS 原生配置覆盖层
static/            图片、图标、字体及启动资源
styles/            全局基础样式
scripts/           依赖、路由、样式检查和回归测试
docs/              技术文档与迁移记录
deliverables/      联调说明、交付文档与素材源码
```

## 开发检查

需安装 Python 3 和 Node.js，在项目根目录执行：

```sh
python scripts/check-deps.py
python scripts/check-routes.py
python scripts/check-style-syntax.py
python scripts/lint-appx.py
node --experimental-vm-modules --no-warnings scripts/test-review-regressions.cjs
```

这些脚本覆盖模块依赖、JavaScript 语法、路由、样式规则及核心业务回归；App 编译、原生插件与推送仍需通过 HBuilderX 和真机验证。

## 文档与仓库说明

- [`docs/migration-notes.md`](migration-notes.md)：保留原 README 的完整迁移记录与排查经验。其中的阶段状态及相邻旧工程路径属于历史记录，以当前代码和本文的启动说明为准。
- [`harmony-configs/README.md`](../harmony-configs/README.md)：HarmonyOS 配置与签名说明。
- [`deliverables/`](../deliverables)：后端联调、实施说明与交付材料。

GitHub 仓库以当前工作目录的完整业务源码作为首次提交，未复制原远端的历史提交，避免把旧历史中的签名口令带入新仓库。原有本地分支和阿里云 `origin` 远端继续保留；GitHub 远端名为 `github`，默认分支为 `main`。

仓库保留原有 [`LICENSE`](../LICENSE)（MIT）及其版权声明；第三方模块同时遵循各自的许可说明。
