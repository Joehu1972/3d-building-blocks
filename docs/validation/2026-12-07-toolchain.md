# 工具链取证记录（T01）

- 记录日期：2026-12-07。
- 分支：`Joehu1972/docs-approved-3d-block`，起点提交 `6fd6e10edfc2b02aa2bbaa56029b20f08a792d2f`（T00 已完成，开始前 `git status --porcelain` 为空）。
- 环境：本机 Windows，工作区 `D:/project/orca/workspaces/3d-building-blocks/firefish`；源模板 `D:/project/HBuilderProjects/my-vue3-project` 只读，未修改。
- 结论边界：本记录只证明 CLI 依赖解析、锁文件、`type-check` 与 H5 构建有真实输出；**HBuilderX、UTS 插件发现、原生预览/基座、签名与 APK 均未取得**，全部按下述阻塞项如实记录，不把 H5 成功写成原生成功。

## 1. 环境取证表

每项先用 `Get-Command`、注册表卸载项、开始菜单快捷方式及已知安装目录只读确认路径，再对绝对路径调用版本命令。命令 `cli` 在本机是 PowerShell 别名 `Clear-Item`（`Get-Command cli` 解析为 Alias → `Clear-Item`），**不是** HBuilderX，未据此误判工具存在。

| 项目 | 实际值 | 取证方式 | 状态 |
| --- | --- | --- | --- |
| Node | `v24.13.0` | `node --version` | 取得 |
| npm | `11.6.2` | `npm --version` | 取得 |
| npm registry | `https://registry.npmmirror.com`（`npm config get registry`） | `npm view @dcloudio/uni-app version` 返回 `2.0.2-5030820261130001` | 可访问 |
| DCloud 编译器版本 | `4.87（vue3）`（`npm run build:h5` 输出）；npm 包版本 `3.0.0-4080720251210001` | `npm run build:h5` 首行 | 取得 |
| HBuilderX 版本/插件 | **未取得** | `Get-Command HBuilderX/hbuilderx` 未找到；常见目录（`C:\Program Files\HBuilderX`、`C:\Program Files (x86)\HBuilderX`、`D:\HBuilderX`、`D:\Program Files\HBuilderX`、`C:\HBuilderX`、`%LOCALAPPDATA%\HBuilderX`、`%APPDATA%\HBuilderX`）均不存在；注册表 Uninstall 三项无 HBuilder/DCloud 条目；开始菜单无 HBuilder 快捷方式 | 阻塞 |
| JDK / `javac` | **未取得**；`JAVA_HOME` 为空 | `Get-Command java/javac` 均 not found | 阻塞 |
| Android Studio | **未取得** | 常见安装目录均不存在 | 阻塞 |
| Android SDK 根 | `C:\Users\hxy66\AppData\Local\Android\Sdk` | 目录存在，含 `build-tools`、`platform-tools`、`platforms`、`emulator`、`licenses` 等 | 取得 |
| SDK build-tools | `34.0.0`、`36.1.0`、`37.0.0` | `Get-ChildItem <sdk>\build-tools` | 取得 |
| SDK platforms | `android-34`、`android-36.1` | `Get-ChildItem <sdk>\platforms` | 取得 |
| adb | `Android Debug Bridge version 1.0.41`，`Version 37.0.0-14910828`；绝对路径 `C:\Users\hxy66\AppData\Local\Android\Sdk\platform-tools\adb.exe`（不在 `PATH`） | `<sdk>\platform-tools\adb.exe version` | 取得 |
| 连接设备 | **无**；`adb devices` 未列出设备 | `<sdk>\platform-tools\adb.exe devices` | 阻塞（无设备） |
| 设备 WebView 版本 | **未取得**（无连接设备） | 无法执行 | 阻塞 |
| CLI 工程打开方式 | **未取得**（无 HBuilderX） | 无法执行 | 阻塞 |
| 源码根 | 本仓库 CLI 工程源码根为 `src/`（`index.html` → `/src/main.ts`，`vite.config.ts` 使用 `@dcloudio/vite-plugin-uni`） | 静态读取 + H5 构建成功 | 取得（CLI 侧） |
| UTS 插件发现路径 | **未取得**；计划约定为 `src/uni_modules/block-runtime/`，尚未由 HBuilderX 证实 | 无 HBuilderX 无法取证 | 阻塞 |
| 自定义运行基座 | **未取得** | 无 HBuilderX/JDK 无法制作 | 阻塞 |
| 云/离线打包及签名管理 | **未取得**；DCloud AppID 与微信 AppID 仍为空，未领取新 AppID，未配置 applicationId/签名 | `src/manifest.json` 检查 | 阻塞（由所有者本机配置） |

## 2. 包管理器与锁文件

单一包管理器：**npm**。未使用 pnpm/yarn。

### 2.1 生成锁文件

```
npm install --package-lock-only --no-audit --no-fund
# 输出：up to date in 24s
# 退出码 0
```

- 生成 `package-lock.json`（lockfileVersion 3，1002 个条目）。
- 未修改 `package.json` 依赖声明，未顺手升级任何 DCloud 包。

### 2.2 解析版本（取自锁文件）

| 包 | 解析版本 |
| --- | --- |
| `@dcloudio/uni-app` | `3.0.0-4080720251210001` |
| `@dcloudio/vite-plugin-uni` | `3.0.0-4080720251210001` |
| `vue` | `3.4.21` |
| `vue-i18n` | `9.14.4` |
| `typescript` | `4.9.5` |
| `vite` | `5.2.8` |
| `vue-tsc` | `1.8.27` |
| `@vue/tsconfig` | `0.1.3` |
| `@dcloudio/types` | `3.4.19` |

DCloud 系列保持 `3.0.0-4080720251210001` 同一版本，互相兼容，无版本冲突。

### 2.3 安装

```
npm ci --no-audit --no-fund
# 输出：added 954 packages in 10s
# 退出码 0
```

告警仅 npm deprecated 提示（`inflight@1.0.6`、`phin@2.9.3`、`phin@3.7.1`、`rimraf@3.0.2`、`glob@7.2.3`、`abab@2.0.6`、`domexception@2.0.1`、`w3c-hr-time@1.0.2`），无 peer/版本不可解错误。未做升级。

## 3. type-check 与 H5 构建

### 3.1 `npm run type-check`

```
> block-island@0.0.0 type-check
> vue-tsc --noEmit

退出码 0
```

模板现有两份声明扩展（`shims-uni.d.ts`、`src/shime-uni.d.ts`）与 `tsconfig.json` 未产生冲突，未修改任何声明文件。

### 3.2 `npm run build:h5`

```
> block-island@0.0.0 build:h5
> uni build

编译器版本：4.87（vue3）
正在编译中...
DONE  Build complete.
退出码 0
```

产物：`dist/build/h5/index.html`（838 B）、`dist/build/h5/assets/index-hZIdvnWe.js`（112455 B）及 CSS、`dist/build/h5/static/logo.png`。`dist/` 已在 `.gitignore` 中，未提交。

无失败、无需修复即通过，故本任务未做任何依赖或配置的“最小兼容”改动。

## 4. 原生入口与 HBuilderX（阻塞）

以下步骤**未执行成功**，原因均为工具缺失：

- 在本机 `Get-Command`、注册表卸载项、开始菜单、常见安装目录中均未找到 HBuilderX，故无法打开仓库工程、确认 `src/main.ts`/`src/manifest.json`、记录实际菜单/CLI 入口、运行原生预览或制作自定义基座。
- 无 JDK/`javac`，无法执行 Gradle/原生编译；无 Android Studio。
- `adb devices` 无连接设备，无法记录设备 WebView 版本或安装/启动测试 APK。
- UTS 插件实际发现路径未取证：计划约定 `src/uni_modules/block-runtime/` 仅作为待验证约定，不得当作 HBuilderX 已接受的位置。
- DCloud AppID 仍为空，applicationId/签名/备份配置未配置，且按约束由所有者本机管理，不进入源码或日志。

**阻塞记录（不得因 H5 成功而判 G0 通过）：** HBuilderX 缺失、JDK 缺失、无连接真机、UTS 插件发现路径未知、自定义基座与签名未配置，均为 T02 原生验证的前置阻塞。T02 若无法取得原生入口，应停在调查阶段，不进入美术/内容阶段。本任务不伪造任何原生结果。

## 5. 与计划的偏差

- 无文件级偏差：只新增 `package-lock.json` 与本文档，`package.json` 依赖/脚本未改。`package-lock.json` 是计划要求的 T01 产物。
- 计划要求“必要时”才改 `tsconfig.json`/声明文件；实际 `type-check` 一次通过，无需改动。
- 计划要求“在实际 HBuilderX 打开仓库工程”，因本机未安装 HBuilderX 无法执行，已按失败/阻塞项如实记录，不标完成。

## 6. 复现命令

```powershell
npm install --package-lock-only
npm ci
npm run type-check
npm run build:h5
```

在具备 HBuilderX 与 JDK 的机器上补做：以 HBuilderX 打开本仓库 CLI 工程 → 记录源码根与 UTS 插件发现路径 → 制作自定义运行基座 → 记录原生预览/构建输出 → 连接真机执行 `adb devices` 并安装测试包。
