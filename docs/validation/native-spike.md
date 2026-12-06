# 原生桥、可靠文件与离线 WebGL2 探针记录（T02）

- 记录日期：2026-12-07。
- 分支：`Joehu1972/docs-approved-3d-block`；T02 起点 HEAD `fd2031b`（T00–T13 已完成，开始前 `git status --short` 为空）。
- 工作区：`D:/project/orca/workspaces/3d-building-blocks/firefish`；源模板只读，未 push、未开 PR。
- 结论边界：**真实 APK 的七步探针一步也没有执行。** 本机缺 HBuilderX、JDK/Android 原生编译环境与连接真机，因此本文件只记录探针代码、纯逻辑 fake 测试与本机可实测的 CLI 工具链事实；不得据此声称 G0 通过，也不得把 H5/浏览器结果写成离线 APK 证据。

## 1. 探针验收表（固定顺序）

实际状态列只允许“执行/未执行”。本次七行全部未执行，原因均为缺少 HBuilderX/JDK/设备，失败码列记 `未取得`，不填猜测值。

| # | 探针步骤 | 通过条件 | 实际状态 | 失败码/备注 |
| --- | --- | --- | --- | --- |
| 1 | 插件可编译 | HBuilderX/UTS 编译 `block-runtime` 成功，逻辑侧能解析并返回合法 `NativeProbe` | **未执行/阻塞** | 缺 HBuilderX；`interface.uts`/`app-android/index.uts` 未编译，失败码未取得 |
| 2 | 桥 ping | renderjs → Options API → 逻辑侧往返普通可序列化信封，值原样返回 | **未执行/阻塞** | 缺 HBuilderX/JDK/设备；仅 H5 通道，非 APK 证据 |
| 3 | 宿主进程令牌 | 同一宿主进程内 `processSessionId`、`hostPid`、`filesDirAvailable` 为真实值 | **未执行/阻塞** | 缺设备；`Process.myPid()`/`filesDir` 未在真机读取 |
| 4 | 同进程重建 | 逻辑运行时同进程重建后原生内存令牌仍在（`same-process=kept`），hostPid/session 不变 | **未执行/阻塞** | 缺设备；组件级探针无“重建逻辑运行时”入口，真机须由原生测试入口补充 |
| 5 | 私有文件首次可靠写读 | 新临时文件 → 写完 flush/fsync → 读回校验 → 同目录替换 → 目录同步 → 再读回，返回 `sha256/synced:true/replaced:true` | **未执行/阻塞** | 缺设备；同步/替换/读回均未在真机触发 |
| 6 | 强杀后恢复 | adb 强杀宿主后内存值不存在、新 session 不同，文件探针仍可恢复 | **未执行/阻塞** | 缺设备；`adb devices` 无设备，无法强杀 |
| 7 | 离线 WebGL2 | 断网首次启动，真实 APK 内 `canvas.getContext('webgl2')` 成功渲染且不暗退 WebGL1 | **未执行/阻塞** | 缺 HBuilderX/JDK/设备；无 APK，无 WebView 版本 |

**未执行的后果：** G0 的四项门槛（真实 APK 离线 WebGL2、桥往返、UTS 可靠写/读、宿主同进程检查点）均未取得证据。按计划，T02 只能停在调查/探针代码阶段，不扩大内容、不宣称路线通过。

## 2. 本机已实测的工具链事实

以下命令于 2026-12-07 在当前工作区实际执行，退出码与输出为真实结果；未执行的项目明确标注。

| 项目 | 实际值/结果 | 取证方式 | 状态 |
| --- | --- | --- | --- |
| Node | `v24.13.0` | `node -v` | 取得 |
| npm | `11.6.2` | `npm -v` | 取得 |
| HBuilderX | **未安装**；`Get-Command HBuilderX,hbuilderx` 无结果；`C:\Program Files\HBuilderX`、`C:\Program Files (x86)\HBuilderX`、`D:\HBuilderX`、`D:\Program Files\HBuilderX`、`C:\HBuilderX`、`%LOCALAPPDATA%\HBuilderX`、`%APPDATA%\HBuilderX` 均不存在 | `Get-Command` + `Test-Path` | 阻塞 |
| JDK | **未取得**；`Get-Command java,javac` 无结果，`JAVA_HOME` 为空 | `Get-Command` + `$env:JAVA_HOME` | 阻塞 |
| adb | `Android Debug Bridge version 1.0.41`，`Version 37.0.0-14910828`，路径 `C:\Users\hxy66\AppData\Local\Android\Sdk\platform-tools\adb.exe` | 绝对路径 `adb version` | 取得 |
| 连接设备 | **无**；`adb devices` 仅输出 `List of devices attached` | 绝对路径 `adb devices` | 阻塞 |
| Android SDK | 根 `C:\Users\hxy66\AppData\Local\Android\Sdk`；build-tools `34.0.0/36.1.0/37.0.0`；platforms `android-34/android-36.1` | 沿用 T01 记录（本次未重列目录） | 取得（T01） |
| `npm run type-check` | 退出码 0，无类型错误输出 | `vue-tsc --noEmit` | 取得 |
| `npm run build:render` | 退出码 0；`src/static/render/block-render.js` 512777 bytes；manifest `protocolVersion:1`、`catalogVersion:1`、`rulesHash:054c2a…fd770`、`sourceRevision:f7be9e…3f4ee`、`artifactSha256:71af88…ac997` | `node scripts/build-render.mjs` | 取得（本地构建） |
| `npm run test:rules` | 191/191 通过（T02 新增 11 条探针纯逻辑测试） | `node scripts/test.mjs` | 取得（纯逻辑） |
| `npm run test:rules -- tests/contracts/probe.test.mjs` | 11/11 通过 | 单文件测试 | 取得（纯逻辑） |
| APK / APK SHA256 | **不存在**；未构建、未签名、未安装 | 无 HBuilderX/JDK/设备 | 阻塞 |
| 设备 WebView 版本 | **未取得**；无连接设备 | 无法执行 | 阻塞 |

### 2.1 构建脚本与 WebGL2 前置检查（静态复核）

- `scripts/build-render.mjs` 使用 Vite library 模式：`formats: ['iife']`、`fileName: () => 'block-render.js'`、`rollupOptions.output.inlineDynamicImports: true`，产物为单文件、不依赖 CDN（见该文件 46–70 行）。
- `src/adapters/render/scene.ts` 在 `prepare(canvas)` 的第一步执行 `canvas.getContext('webgl2')`；失败抛 `WebGL2Unsupported`，没有 WebGL1 回退（见该文件 134–139 行）。
- `src/adapters/render/entry.ts` 先导出/注册 `BlockRender`，由 renderjs 装载本地 IIFE；`src/adapters/uni/SceneHost.vue` 在 `mountCanvas()` 中再次执行 `detectWebgl2()`，失败只报 `webgl2-unsupported`，不装载替代渲染器。
- 上述只证明**代码路径**存在；真实 APK 是否支持 WebGL2 仍未验证（第 1 节第 7 行）。

## 3. 探针接口与实现位置

| 位置 | 内容 | 验证状态 |
| --- | --- | --- |
| `src/ports/probe.ts` | 逻辑侧 `NativeProbe`、`ProbeWriteResult`、`ProbePort`（`acquireProbe/putMemoryProbe/getMemoryProbe/writeReadProbe`） | TypeScript 编译通过；非原生证据 |
| `src/adapters/uni/probe.ts` | 固定七步编排、`NativeProbe`/写读返回校验、失败码映射、缺证据记 `blocked`；`blockedProbeReport` 不伪造通过 | 11 条 fake 测试通过；非原生证据 |
| `src/uni_modules/block-runtime/utssdk/interface.uts` | 同名同义 `NativeProbe` 与四个 `function` 声明；作者/租约/文件原语 | **未编译** |
| `src/uni_modules/block-runtime/utssdk/app-android/index.uts` | 宿主进程 `processSessionId`（UUID）、`Process.myPid()`、内存 map、`writeReadProbe`（写/flush/FD sync/rename/读回哈希）；`acquireProbe` 只有在写读成功时置 `durableWriteReadOk:true` | **未编译、未运行** |
| `src/adapters/uni/SceneHost.vue` | 逻辑侧 `runNativeProbe()` 通过 `uni.requireNativePlugin('block-runtime')` 组装 `ProbePort`；视图侧上报真实 `getContext('webgl2')`；支持 `native-probe` 消息触发 | type-check 通过；**未在 APK 调用** |

**UTS 回调/Promise 形态说明：** `interface.uts` 当前声明为同步函数；`SceneHost.vue` 在逻辑侧包成 `Promise` 以匹配 `ProbePort`。真实 UTS 编译后是否允许该同步签名、`Map`/`FileDescriptor.sync`/`Os.fsync` 是否可用，均须由 HBuilderX + 真机取证；本记录不假设其成立。

## 4. 原生线程/进程模型（设计，未验证）

- 设计：仅宿主应用进程持有 `processSessionId`、`authorityEpoch`、检查点/结果/内存 map；WebView 渲染子进程不作为写者，也不创建第二份检查点。
- 设计：`acquireLease()` 在全局锁内递增 `authorityEpoch`；`checkpoint`/`storage*` 在作品锁内先校验租约，旧租约抛 `StaleSession`。
- 设计：`writeReadProbe(payload)` 写 `filesDir/block-probe.json.tmp`，写后 `flush` + `FileDescriptor.sync`，删除旧目标并 `rename`，读回 SHA-256 比对；任一步失败抛错，不返回 `synced:true`。
- **未验证：** 宿主进程与 WebView 进程的实际隔离、单写者、强杀后内存消失、文件同步/替换在 Android 文件系统上的实际语义。没有设备日志，不能把设计写成事实。

## 5. 包内资产装载路径（未在 APK 验证）

- 当前 renderjs 以 `script.src = '/static/render/block-render.js'` 装载本地 IIFE，并 `fetch('/static/render/manifest.json')` 做协议/目录校验；失败只显示错误，不退回远端。
- 该绝对 static 路径在 H5 构建中可用，但**在 APK 内的实际 URL 未取证**；必须由真机装载结果确认，失败时按计划显示错误而不是联网兜底。
- 无 CDN、无远程字体、无远程脚本作为运行依赖。

## 6. 未执行/阻塞清单与下一步

1. **未执行：** HBuilderX 打开 CLI 工程、UTS 插件发现路径确认、`block-runtime` 编译、自定义运行基座。
2. **未执行：** 制作本地测试 APK、断网首装、桥 ping、宿主令牌、同进程重建、首次可靠写读、强杀恢复、WebGL2 渲染。
3. **未执行：** 记录 APK 哈希、源码修订、设备型号/Android/WebView 版本、原始日志路径。
4. **下一步（需所有者/协调者提供环境）：** 安装 HBuilderX 与 JDK → 打开本仓库 CLI 工程 → 确认 `src/uni_modules/block-runtime/` 发现路径并编译 → 制作自定义基座/测试 APK → 连接真机按第 1 节顺序逐项执行 → 每行补失败码、APK SHA256、设备与原始日志路径；任何一行失败即保持阻塞，不显示总通过。
5. **G0 状态：** 未通过；本任务不声称 G0/G1/G2/G3 任何关口通过。

## 7. 复现命令（本机已执行部分）

```powershell
node -v
npm -v
Get-Command HBuilderX,hbuilderx
Get-Command java,javac
$env:JAVA_HOME
& 'C:\Users\hxy66\AppData\Local\Android\Sdk\platform-tools\adb.exe' version
& 'C:\Users\hxy66\AppData\Local\Android\Sdk\platform-tools\adb.exe' devices
npm run build:render
npm run type-check
npm run test:rules -- tests/contracts/probe.test.mjs
npm run test:rules
```

真机部分在具备 HBuilderX/JDK/设备后补做；本文不包含任何伪造的 APK、设备或原始日志数据。
