# 覆盖复核与缺陷修复记录（T01–T13、T16 验收前检查）

- 复核日期：2026-12-07。
- 工作区：`D:/project/orca/workspaces/3d-building-blocks/firefish`；分支 `Joehu1972/docs-approved-3d-block`。
- 复核基线：HEAD `264514d2359a2344a8b9b5ff74d4d9c05135b1f8`（`feat: complete licensed offline island content`），开始前 `git status --porcelain` 为空。
- 复核范围：T01–T13 与 T16 的验收前覆盖检查；T14/T15/T17 不在本次范围，相关文档/run 未创建。
- 复核方式：以实际源码和实际运行结果为准，不采信既有报告的“通过”字样；既有验证文档只作为历史输入，不删除、不改写其历史结论。
- 边界：本记录不声称 G0/G1/G2/G3/G4 任一关口通过；没有真实 APK、设备、儿童或性能 run 证据，相关项一律标“未执行”。

## 1. 结论摘要

| 项目 | 结果 |
| --- | --- |
| 计划 §1 + 各任务 Files 的范围内路径 | 71/71 存在；T01–T13/T16 无“计划要求但未建”的实现文件 |
| T14/T15/T17 文档与 `runs/` | 未创建（超出本次范围，未执行） |
| 确认并修复的明确缺陷 | 5 项（高 1、中 3、低/中 1） |
| 接线缺口 | 2 项已在本次复核后完成代码层接线（原生/真机验证未执行，见 §7.2/§11）；原生/设备证据仍未执行 |
| 测试真实性 | 23 个测试文件、204/204 通过、0 skipped、0 todo；未发现空断言或跳过 |
| 禁用项 | 修复 1 项构建产物 CDN 运行时请求；其余扫描项通过（见 §6） |
| H5 冒烟 | 首页可加载、无页面异常；仅 `/favicon.ico` 404；修复后外部网络请求 0（见 §8） |
| 最终验证 | `test:rules`、`type-check`、`build:h5`、`build:render`、`fixtures` 均退出 0 |

## 2. 复核命令与实际结果

以下命令均在当前工作区实际执行，退出码为真实结果。

| 命令 | 结果 | 说明 |
| --- | --- | --- |
| `npm run test:rules` | 退出 0 | 修复前 200/200；修复后 **204/204，0 skipped，0 todo** |
| `npm run type-check` | 退出 0 | `vue-tsc --noEmit` 无输出 |
| `npm run build:h5` | 退出 0 | `DONE Build complete.`；产物在 `dist/build/h5`（未提交） |
| `npm run build:render` | 退出 0 | 连续两次产物 SHA-256 相同：`52e3859a592db0346dcc2156f90b595ca9285e6113d867a2840165f594824ad0` |
| `npm run fixtures` | 退出 0 | 3 个 fixture 重新生成后与仓库字节一致（`git status test-fixtures` 为空） |
| `git diff --check` | 退出 0 | 无空白错误 |
| 本地静态服务 + 无头 Chrome H5 冒烟 | 退出 0 | 见 §8 |

## 3. 文件清单核对

### 3.1 计划 §1 映射与各任务 Files

“存在”按实际文件判断；解析路径为本机工作区。逐文件检查脚本覆盖 71 条路径（全部存在），下表按计划行合并展示。

| 计划路径 | 任务 | 状态 | 核对说明 |
| --- | --- | --- | --- |
| `package.json`、`package-lock.json` | T01/T03/T07 | 存在 | 脚本含 `test:rules/build:render/fixtures/report:perf`；锁文件存在 |
| `vite.config.ts`、`tsconfig.json`、`index.html` | T01 | 存在 | 本次为离线 CSS 守卫修改 `vite.config.ts`（见 D1） |
| `src/main.ts`、`src/App.vue` | T06/T12 | 存在 | 应用装配/生命周期；未直接 import UTS |
| `src/pages.json`、`src/manifest.json` | T01/T02/T13/T17 | 存在 | manifest 含 `blockIsland.flavors` 测试装配镜像 |
| `src/pages/index/index.vue` | T12 | 存在 | 列表/编辑两视图壳；运行时未接时如实显示不可用 |
| `src/domain/types.ts`、`catalog.ts`、`coordinates.ts` | T03 | 存在 | 12 形状/8 色/固定锚点四向坐标 |
| `src/domain/convex.ts`、`rules.ts`、`validate.ts` | T04 | 存在 | SAT/规则顺序/存档语义校验 |
| `src/domain/commands.ts`、`history.ts` | T05 | 存在 | 精确前后差量与 100 步游标 |
| `src/application/works.ts`、`lifecycle.ts` | T05/T06 | 存在 | 唯一作品中心与恢复/PendingCommit 协调 |
| `src/application/autosave.ts`、`library.ts` | T11/T12 | 存在 | 保存水位与列表/删除协调 |
| `src/ports/protocol.ts`、`session.ts`、`repository.ts`、`clock.ts` | T03/T05/T06/T10 | 存在 | 协议/原生/存储/时钟端口 |
| `src/adapters/uni/SceneHost.vue`、`bridge.ts` | T02/T06 | 存在 | Options API 宿主、renderjs IIFE 装载、信封路由 |
| `src/adapters/render/entry.ts`、`scene.ts`、`instances.ts`、`camera.ts` | T02/T07 | 存在 | 本地 IIFE 入口、Three 场景、实例身份、相机 |
| `src/adapters/render/picking.ts`、`candidates.ts`、`input.ts` | T08/T09 | 存在 | 最近可见面/候选滞回/指针状态机 |
| `src/adapters/storage/codec.ts`、`migration.ts`、`repository.ts` | T10/T11 | 存在 | 双代编码校验/保护迁移/参考仓储 |
| `src/uni_modules/block-runtime/package.json`、`interface.uts`、`app-android/index.uts` | T02/T06/T10 | 存在 | UTS 契约与 Android 实现；**未编译/未运行** |
| `src/features/library/WorkList.vue`、`editor/EditorPanel.vue`、`editor/ui-state.ts` | T12 | 存在 | 列表/编辑器面板/UI 意图状态；本次修短标签 |
| `src/features/editor/layout.ts` | T12 | 存在 | 四布局断点/48 触点；§1 未列但 T12 Files 要求 |
| `src/features/settings/SettingsPanel.vue`、`feedback/feedback.ts` | T12/T16 | 存在 | 声音/减弱动效与 accepted 反馈 |
| `src/static/render/block-render.js`、`manifest.json` | T02/T07 | 存在 | 522931 bytes；由脚本生成，未手改；协议/目录/指纹字段齐全 |
| `src/static/game/`、`src/assets/licenses.json` | T16 | 存在 | 9 个本地资产与逐文件许可/哈希；测试校验一致 |
| `src/config/build.ts`、`src/diagnostics/sampler.ts` | T13 | 存在 | 三 flavor 隔离/本地采样汇总 |
| `scripts/test.mjs`、`tsconfig.rules.json` | T03 | 存在 | 独立严格编译 + 零测试文件非 0 |
| `scripts/build-render.mjs`、`fixtures.mjs`、`report.mjs` | T02/T13 | 存在 | render/固定样本/报告脚本 |
| `tests/domain/*.test.mjs` | T03–T13 | 存在 | 6 个文件：catalog/coordinates/convex/rules/validate/history |
| `tests/contracts/*.test.mjs` | T03–T16 | 存在 | 17 个文件；见 §4 |
| `tests/helpers/fakes.mjs` | T05 | 存在 | FakeNative/FakeRepository/fakeClock/装配 |
| `test-fixtures/scene-100/300/500.json`、`manifest.json` | T13 | 存在 | SHA-256 与 manifest 一致；500 不能通过 300 校验 |
| `docs/validation/2026-12-07-toolchain.md`、`native-spike.md`、`protocol-cases.md`、`storage-cases.md` | T01/T02/T06/T10 | 存在 | 历史记录保留；真实 APK 项均标未执行 |
| `docs/validation/device-matrix.csv`、`performance-protocol.md` | T13/T14 | 存在 | 设备表目前只有表头（无伪造行）；报告协议说明完整 |
| `docs/validation/runs/`、`engineering-decision.md`、`child-protocol.md`、`child-observations.csv`、`child-decision.md`、`release.md` | T14/T15/T17 | **缺失（范围外）** | 属后续任务；本次不创建、不伪造 |

### 3.2 计划外新增/偏差文件（已存在且服务于计划目标）

| 路径 | 说明 | 分类 |
| --- | --- | --- |
| `src/adapters/uni/probe.ts`、`src/ports/probe.ts` | T02 原生探针编排与纯逻辑校验 | 计划外新增（任务内合理实现） |
| `src/features/editor/layout.ts` | T12 Files 明确要求；§1 表未单独列 | 计划内要求、§1 省略 |
| `src/features/runtime.ts` | 根页面壳的运行时注入端口 | 计划外新增（T12 装配边界） |
| `src/features/content/island.ts` | T16 固定装饰数据（不占可搭建格） | T16 允许的新增纯模块 |
| `src/features/feedback/audio.ts` | T16 本地 WAV 播放适配 | T16 允许的新增适配 |
| `src/config/offline-css.ts` | 本次新增：构建产物离线守卫（D1） | 复核修复新增 |
| `scripts/generate-game-audio.mjs` | T16 自制音效的确定性生成器 | T16 允许的新增脚本 |
| `docs/validation/render-cases.md`、`ui-cases.md` | T07–T09、T12 的本地纯逻辑记录 | 计划外验证记录（保留历史） |

**结论：** 逐文件脚本检查确认 71 条范围内路径全部存在；T01–T13、T16 的计划要求文件无缺失，未发现“计划要求但未建、由后续任务合并实现”的项。缺失项仅为 T14/T15/T17 的后续文档/run，按计划本就不应在这些关口发生前创建。

## 4. 契约与实现抽查

### 4.1 领域与规则（T03/T04）

| 检查点 | 结果 | 证据 |
| --- | --- | --- |
| 12 形状 ID/顺序、8 色 ID/sRGB | 符合 | `catalog.ts` 顺序与计划一致；`catalog.test.mjs` 6 条断言含完整顺序与 sRGB |
| 屋顶顶接点为空、底接点完整 | 符合 | `roofShape` top=[]；`catalog.test.mjs` 断言 6 顶点/5 面/top.length=0 |
| 盒体顶点公式与底/顶整数接点 | 符合 | `boxVertices`/`contactGrid`；测试逐顶点范围与整数格 |
| 四向旋转固定锚点 | 符合 | `rotateXZ` 四分支与 `worldPoint` 偏移；负坐标/四向测试通过 |
| Rules 评估顺序 | 符合 | 目标合法 → 同值 noop → 边界/高度 → 排除自身碰撞 → 仅 add 容量 → 仅 add/move 连接 |
| SAT 容差与贴面/贴边 | 符合 | `EPS=1e-6`，内部重合 ≤ 容差视为不相交；convex 测试含屋顶 AABB 交而凸体不交 |
| 满 300 移动、第 301 新增 | 符合 | `works.test.mjs` 满 300 一次移动 + 精确撤销；`rules.test.mjs` 第 301 判 Capacity |
| 存档语义不检连接图 | 符合 | 合法悬空块可保存/加载；重复 ID、屋顶穿模分别拒绝 |

### 4.2 作品中心与协议（T05/T06）

| 检查点 | 结果 | 证据 |
| --- | --- | --- |
| 100 条历史、最老丢弃 | 符合 | 101 条后仅 100 条，cursor=100；撤销到底后再撤销返回 NothingToUndo |
| 跨作品 redo 隔离 | 符合 | 两作品各操作后撤销，新编辑只截断自己的 redo |
| checkpoint 失败不发布 | 符合 | `CheckpointFailed` 后 workRev/历史/事件均不变 |
| 去重键与异负载冲突 | 符合 | `(session,epoch,work,operation)` 键；同 ID 异负载 RequestConflict |
| 代次/视图/模式/修订拒绝 | 符合 | `checkEnvelope` 与 Works 双层；旧 authority 返回 StaleSession |
| operationSeq 高水位 | 符合 | 旧序号 StaleOperation；新序号正常执行 |
| PendingCommit 500ms/2s | 符合 | 500ms 原 requestId 查询/重发；expired 全量对账；2s 保持冻结并提示 |
| 同进程 vs 进程重启恢复 | 符合（纯逻辑） | 同进程恢复历史；重启换 session、历史为空、从磁盘加载 |
| 真机序列（context 丢失/强杀等） | **未执行** | 无 HBuilderX/JDK/设备；见 `native-spike.md`/`protocol-cases.md` |

### 4.3 渲染、候选与输入（T07/T08/T09）

| 检查点 | 结果 | 证据 |
| --- | --- | --- |
| 实例双映射与末项补洞 | 符合 | 放 A/B/C→删 B→slot1=C，双向映射/矩阵同步；再移 C 仍更新同一 slot |
| 类型变更不得绕过命令 | 符合 | `TypeChangeRequiresCommand` |
| 扩容保留既有实例 | **修复后符合** | 原实现扩容会新建缓冲并丢失既有矩阵（D2）；现重新写回并 dispose 旧 mesh，新增测试覆盖 |
| canRelease 全等 | 符合 | 身份/修订/epochs/surface/after/contacts/status 全等且 valid/noop |
| 32/48 滞回与新层切换 | 符合 | 40 保留、49 释放；明确新 top 立即换层；epochs 变化清锁 |
| 输入取消/0/1 提交 | 符合 | SecondPointer 等 11 个 CancelReason 各有用例；无 Presented 0 提交、正常 1 提交、末点不同 0 提交 |
| 托盘 8 阈值/(0,-48) | 符合 | 只判一次；p 在 UI/q 在场景不得提交 |
| 真机快速轻点/长按/两指/重排 | **未执行** | 无 APK/设备；`render-cases.md` 已如实标注 |

### 4.4 存储与保存（T10/T11）

| 检查点 | 结果 | 证据 |
| --- | --- | --- |
| 双代提交顺序与阶段失败 | 符合（内存盘） | create/write/close/fsync/readback/replace/dirsync/receipt 各阶段失败均无成功凭据且保留好代 |
| 较新格式保护 | 符合 | schema99/catalog2 即使旧代有效也返回 newer，拒绝覆盖 |
| receipt 水位 | **修复后符合** | 旧回执只推进水位并继续请求最新快照；新增“in-flight flush 回执覆盖后回到已保存”测试（D4） |
| 删除线性化/坏标记/回收 | 符合（内存盘） | 删除标记最后清除；坏标记返回 delete-marker-error 且禁止自动恢复；墓碑阻止本进程复活 |
| prefs-only 保存与回退拒绝 | 符合 | rev 不变 prefs 递增可写；rev/prefs 任一回退拒绝 |
| 真机 fsync/rename/断电/强杀 | **未执行** | UTS 未编译；`storage-cases.md` 明确 fake ≠ Android 行为 |

### 4.5 UI 壳与布局（T12/T13）

| 检查点 | 结果 | 证据 |
| --- | --- | --- |
| 四布局断点/安全区/48 触点 | 符合 | 1280×800、800×1280、390×844、844×390 分别命中四 kind；场景/托盘不重叠、不进安全区 |
| 手机分页不缩小触点 | 符合 | 手机 itemsPerPage 少于平板，minTarget/trayItemSize 仍为 48 |
| 待放/改积木/观察状态语义 | 符合（纯逻辑） | EnterEdit 收候选、MoveSelected→Cancel 保留选择、观察退出恢复 previousBuildMode |
| 托盘短标签 | **修复后符合** | 原实现把尺寸段整体当宽度，显示 `砖1x2×undefined`（D3）；现为 `砖1×2` 等，新增测试 |
| 集成壳选中/移动接线 | **已接线（原生/真机验证未执行）** | 见 U2/§11：场景 `block-selected`/`input-mode` 带既有信封回送，`scene-sync.ts` 只改 UI 状态；`activate` 时从 `prefs.selectedBlockId` 恢复场景选中。真机拾取闭环仍未执行 |
| fixtures 确定性 | 符合 | 重跑 `npm run fixtures` 字节不变；SHA-256 与 `performance-protocol.md` 一致 |
| report 分位/incomplete | 符合 | `ceil(p*n)-1`；临时合成数据验证 system-present 满 60s+1 长帧→pending-closure，仅 raf-helper→incomplete（未写入仓库、非设备数据） |

### 4.6 内容与离线（T16）

| 检查点 | 结果 | 证据 |
| --- | --- | --- |
| 12 形状/8 色开放、装饰不占格 | 符合 | `assets.test.mjs` 断言；`island.ts` 装饰全部在可搭建边界外 |
| licenses 完整性/哈希一致 | 符合 | 9 个资产逐条登记 author/source/license/evidence，SHA-256 与文件一致 |
| 运行入口无远端依赖 | **修复后符合** | 修复前 H5 CSS 含 DCloud CDN 阴影图并真实请求（D1）；修复后 0 外部请求 |
| reduceMotion/静音/低质量 | 符合 | 静音保留视觉；reduceMotion 非必要动画 0 且保留预览/结果/层标记；低质量不减预览 |
| accepted 去重与反馈 | 符合 | 同 operationId 只反馈一次；noop/取消/rejected 无成功音效 |
| APK 内音频/资产/离线首装 | **未执行** | 无 APK/设备；不能把 H5 构建当 APK 证据 |

## 5. 测试真实性抽查

- `rg`/`Select-String` 未发现 `test.skip`、`test.todo`、`assert.ok(true)`、空测试体；测试总数 204，`skipped 0`、`todo 0`。
- 抽查到的断言均为可区分行为，例如：屋顶 AABB 相交但凸体不相交、SAT 贴面不碰撞、checkpoint 失败不发布、跨作品 redo 隔离、RequestConflict、DeleteMarkerError 禁止恢复、磁盘阶段故障无 receipt、32/48 边界、0/1 提交事件表、reduceMotion 动画数为 0。
- 测试不共享可变对象：`makeHarness`/`makeSaveHarness` 对文档、快照做结构化克隆；`FakeNative` 保留会话/代次语义。
- 明确的覆盖边界：`scene.ts`/`picking.ts`/`SceneHost.vue`/UTS 属于视图或原生代码，未被纯 Node 测试直接覆盖；本记录不把它们写成已验证（见 §7 U3）。
- 发现的“假通过”风险：`assets.test.mjs` 原先只扫描 `src`，因此没有发现构建产物 CSS 中的 CDN URL；本次已补纯函数测试，并在 H5 冒烟中用 CDP 网络事件验证修复后外部请求为 0（D1）。

## 6. 禁用项扫描

### 6.1 源码

| 检查项 | 结果 | 证据 |
| --- | --- | --- |
| 运行时 `http(s)://`/CDN/远程字体 | 通过 | 源码仅 `pages.json` 注释含文档 URL、`SceneHost` 对本地 `/static/render/manifest.json` 的 `fetch`；无远程脚本/字体/样式 |
| 运行时 localStorage 作品 | 通过 | 源码无 `localStorage`/`sessionStorage` |
| `Date.now` 决定修订顺序 | 通过 | 修订顺序由显式 `workRev` 递增；`Date.now` 仅用于删除 requestId、反馈伙伴间隙、指针时间戳 |
| 页面直接改 blocks/绕过 Works | 通过 | 页面/组件只发 `UiIntent`/信封；`blocks` 只在 `Works` 命令、存储 codec/migration 与视图实例同步中构造或消费 |
| 生产 flavor 500/诊断/故障注入 | 通过 | `production` 为 capacity 300、diagnostics/faultInjection=false；stress 仅测试配置 |

### 6.2 构建产物

| 检查项 | 结果 | 证据 |
| --- | --- | --- |
| H5 CSS/JS 远端依赖 | **修复前不通过、修复后通过** | 修复前 `dist/build/h5/assets/index-*.css` 含 `https://cdn.dcloud.net.cn/img/shadow-grey.png`，CDP 记录到真实 Image 请求；修复后该字符串消失，外部请求 `[]` |
| `block-render.js` 远端依赖 | 通过 | 唯一 `http://` 为 `http://www.w3.org/1999/xhtml` XML 命名空间，不是网络加载；无 `fetch/XMLHttpRequest/WebSocket/importScripts` |
| H5 主 JS 的 URL | 非运行时加载 | 保留 Vue 的 `https://vuejs.org/error-reference/...`（错误提示文本）与 SVG/MathML 命名空间；主 chunk 的 `fetch` 是 Vite 模块预加载（同源本地模块），页面 chunk 的 `fetch` 是本地 `/static/render/manifest.json`，均非外部网络依赖 |
| 生产包出现 500/诊断 | 通过 | 搜索 `dist/build/h5` 无 `block-island-stress`/`faultInjection`/`capacity:500` 命中；`manifest.json` 的 flavors 只是 T13 的构建装配声明 |
| 历史写盘 | 通过 | `SaveSnapshot` 只含 document/resumePrefs/prefsSeq；历史仅存在于原生内存检查点（UTS `checkpoints` map） |
| 设备/儿童/APK 伪造证据 | 无 | 未创建 `runs/`、child 文档、APK 记录；H5 冒烟明确标注非原生 |

## 7. 缺陷清单

### 7.1 已修复（均有测试或可复现证据）

| ID | 严重度 | 位置 | 缺陷与证据 | 修复 | 验证 |
| --- | --- | --- | --- | --- | --- |
| D1 | **高**（禁用项/假通过） | `vite.config.ts`、`src/config/offline-css.ts`、`tests/contracts/assets.test.mjs` | uni-app H5 编译器向框架 CSS 注入 `https://cdn.dcloud.net.cn/img/shadow-grey.png`；页面 3s 后真实请求该图片。原 assets 测试只扫 `src`，未覆盖构建产物，形成假通过 | 新增纯函数 `inlineRemoteCssAssets`，构建 `generateBundle` 时把已知远端图片内联为 1x1 PNG；仍有远端 `url(http...)` 时直接构建失败 | 新增单测覆盖内联/残留失败；`npm run build:h5` 后 CDP 冒烟外部请求为 `[]`，CSS 无 CDN 字符串 |
| D2 | 中 | `src/adapters/render/instances.ts`、`src/adapters/render/scene.ts` | 同一类型实例超过初始容量 32 时，`allocate` 重建缓冲但未重写既有 slot，旧块矩阵/颜色丢失（视觉堆到原点）；`scene.meshPort.allocate` 还会保留旧 InstancedMesh，造成重复渲染与资源泄漏 | 扩容后按 records 重写既有矩阵/颜色并 setCount；`allocate` 先移除并 dispose 旧 mesh 再创建新 mesh | 新增“2→4 扩容后 A/B/C 矩阵与颜色保留”测试；渲染侧 dispose 逻辑由代码路径核对（真机资源增长仍待 T14） |
| D3 | 低/中 | `src/features/editor/ui-state.ts`、`EditorPanel.vue` | 托盘短标签把 `brick-1x2` 的 `1x2` 整体当宽度，显示 `砖1x2×undefined` | 提取 `shortShapeLabel` 正确解析尺寸段并渲染为 `砖1×2`/`高1×1`/`坡2×2` | 新增测试覆盖 12 个目录标签，断言不含 `undefined` |
| D4 | 中 | `src/application/autosave.ts` | 保存进行中调用 `flush` 会把同一快照排入 `queuedSnapshot`；回执已覆盖当前状态后该队列未清，`status` 永久停在 `saving`，UI 显示“保存中”而实际已可靠保存 | 回执应用后，若 `queuedSnapshot` 已被水位覆盖则清空 | 新增“in-flight flush 回执后回到 saved”测试；复现脚本确认修复后 `saved`、queued=false |
| D5 | 中 | `src/adapters/render/scene.ts` | `ensureBoard` 在每次 `activate`/替换时重建地面与网格，但只从场景移除不 dispose；`dispose` 也未释放，形成几何/材质泄漏（T07 资源寿命要求） | 新增 `disposeBoard()`，遍历释放地面/网格几何与材质；`ensureBoard` 与 `dispose` 共用 | 代码路径证据：每次 activate 都会新建 `PlaneGeometry`/`MeshLambertMaterial`/`GridHelper`，修复后旧对象先释放；真机资源计数仍待 T14 |

### 7.2 接线/证据缺口状态（U1/U2 已于复核后接线）

| ID | 严重度 | 状态与缺口 | 原因/影响 | 后续 |
| --- | --- | --- | --- | --- |
| U1 | 中 | **已接线（原生/真机验证未执行）**：新增 `session-backend.ts`（native/in-memory 纯选择与适配）、`runtime-assembly.ts`（把 Session 接入 Works/Autosave/Library）、`native-storage.ts`（原生双代存储接入启动装配）、`runtime-boot.ts`，并由 `src/main.ts` 启动安装；H5/无插件降级为内存 Session/Repository，UI 显示“内存检查点（降级，非原生 G0）” | 原缺口是 `installShellRuntime` 无生产调用、UTS Session/存储未装配。现在装配选择与两条降级路径均有纯逻辑测试；原生适配只按 `interface.uts` 既有原语调用（Session：`acquireLease/checkpoint/queryCheckpoint/listCheckpoints`；存储：`storageExists/storageReadUtf8/storageList/storageRemove/storageCommitGeneration/storageCommitDeleteMarker`），不把未编译的 UTS 当已验证 | 真实 APK 的 UTS 编译、同进程恢复、强杀与租约序列仍未执行；原生双代存储 Repository 已接线（UTS 未编译/真机未验证），非 Android 或缺少任一必需存储原语时降级为内存 Repository（降级路径不保留作品，未验证），不能据此声称 G0/G1 通过 |
| U2 | 中/高（T12 集成） | **已接线（原生/真机验证未执行）**：`SceneHost` 的 `block-selected`/`input-mode`/`gesture-cancelled` 带既有信封回送；新增 `scene-sync.ts` 校验 session/authority/view/work 后只改 `ui-state`，页面 `onSceneMessage` 已处理，`activate` 时从 `prefs.selectedBlockId` 恢复场景选中；`Select` 意图可回送 `select` 包 | 原缺口是场景选择/模式未回送逻辑侧 UI，集成壳的“点块选中→改色/转块/拿起/拆除”提示可能不一致。现在 UI 只消费状态，不写 blocks；Works 仍是唯一编辑权威 | 真机拾取/移动/四布局闭环及 G1 序列仍未执行；H5/纯测试通过不能替代 APK 证据 |
| U3 | — | UTS 编译、Android `fsync/rename/dirsync`、WebGL2、同进程检查点、强杀恢复均未执行 | 本机无 HBuilderX/JDK/设备；继续按 `native-spike.md`/`storage-cases.md` 标“未执行” | 由所有者/协调者安排环境后补证 |
| U4 | — | `docs/validation/runs/`、`engineering-decision.md`、child 文档、`release.md` 不存在 | T14/T15/T17 超出本次范围，且这些关口需要真实设备/儿童/APK | 后续任务创建，不得用本次文档替代 |

## 8. H5 冒烟（尽力而为，非原生证据）

- 服务方式：临时 Node 静态服务提供 `dist/build/h5`（端口 5055，等价于 `http-server`），不修改仓库脚本。
- 浏览器：本机 Google Chrome `158.0.8127.88`，headless，CDP 采集 `Runtime`/`Log`/`Network`/`Page` 事件。
- 结果：
  - `document.title` = `积木小岛`，`readyState=complete`；
  - 页面正文包含预期的“本机运行时尚未连接……”提示与空作品列表；未显示伪造作品/编辑结果；
  - `pageErrors: []`；
  - 唯一控制台错误：`/favicon.ico` 404（模板无 favicon，非致命、非禁用项）；
  - 修复前外部网络请求：`https://cdn.dcloud.net.cn/img/shadow-grey.png`（D1 证据）；
  - 修复后外部网络请求：`[]`；
  - 截图：`docs/validation/h5-smoke.png`（PNG，758×482，25002 bytes）。
- 未执行：编辑器/场景/WebGL2/输入序列未在 H5 或 APK 中打开；原因是运行时未安装且无 APK/设备。原生 UTS 运行时缺失导致的“本机运行时未连接”属预期，不记为缺陷。

## 9. 未执行关口清单

| 关口/任务 | 状态 | 说明 |
| --- | --- | --- |
| G0（T02 真实 APK 离线 WebGL2/桥/UTS 可靠写/同进程检查点） | **未执行/未通过** | 无 HBuilderX/JDK/设备；七步探针均未执行 |
| G1（T12 真机两作品/四布局/历史/取消/离线恢复闭环） | **未执行/未通过** | 纯逻辑测试通过不等于 G1；另见 U1/U2 |
| T10/T11 真机故障注入、强杀、删除竞态 | **未执行** | 仅有内存盘/纯逻辑证据 |
| T13 真实性能 run 与报告 | **未执行** | 无设备 run；`report.mjs` 在无 system-present 时输出 incomplete |
| T14/G2 两品牌中端平板性能与工程结论 | **未执行** | 超出本次范围；`device-matrix.csv` 只有表头 |
| T15/G3 儿童观察 | **未执行** | 超出本次范围；无 child 文档/数据 |
| T16 APK 内音频/资产/离线首装/减弱动效 | **部分未执行** | H5 构建与纯测试通过；APK 行为未取证 |
| T17/G4 签名离线 APK/升级保档/权限备份 | **未执行** | 超出本次范围；无 APK/release 记录 |

## 10. 复核当时状态（历史）

- 复核时验证：`npm run test:rules` 204/204（0 skipped）、`npm run type-check` 退出 0、`npm run build:h5` 退出 0、`npm run build:render` 退出 0 且两次产物哈希一致、`npm run fixtures` 退出 0 且字节不变、`git diff --check` 退出 0。
- 提交信息：`chore: verify plan coverage and fix review findings`（提交后的最终 HEAD 以 `git log -1` 为准）。
- 工作区：提交后应为 clean；未 push、未开 PR，未修改产品规格/License/源模板。
- 复核时新增的文件：`docs/validation/review.md`、`docs/validation/h5-smoke.png`、`src/config/offline-css.ts`；其余为缺陷修复与测试补充。历史验证文档未被删除或改写结论。
- 后续接线修复（U1/U2）与最新计数见 §11。

## 11. 复核后接线修复（U1/U2）

- 日期：2026-12-07；分支 `Joehu1972/docs-approved-3d-block`；工作区 `D:/project/orca/workspaces/3d-building-blocks/firefish`。
- 提交信息：`fix: wire native session and scene-to-UI state`（确切 SHA 以 `git log -1` 为准）。
- 结论：U1/U2 已在代码层接线，原生编译/真机验证未执行；本记录不声称 G0/G1/G2/G3/G4 任一关口通过。

### 11.1 U1：UTS Session 装配

| 改动 | 说明 |
| --- | --- |
| `src/features/session-backend.ts` | 新增 `selectSessionBackend` 纯选择函数：仅 Android 且 `block-runtime` 插件可解析时返回 `native`，否则 `in-memory` 并带 `degraded`；`createNativeSession` 按 `interface.uts` 同名原语做 JSON 适配；`createMemorySession` 保留同进程检查点/结果索引与旧租约 `expired` 语义 |
| `src/features/runtime-assembly.ts` | 把 `Session` 实际构造成 `Works + Autosave + Library`，封装 `ShellRuntime`；初始化失败/未就绪可通过 `describe()` 与 `whenReady()` 区分 |
| `src/adapters/uni/runtime-boot.ts`、`src/main.ts` | 启动时解析平台/原生插件并 `installShellRuntime`；H5/无插件降到内存 Session，不再显示“未连接”而是明确降级徽标 |
| `src/adapters/storage/memory.ts` | H5/测试与原生存储不可用时的显式降级 Repository；不冒充 Android 双代可靠存储，降级路径不保留作品（重启保留未验证） |
| `src/application/autosave.ts` | 新增只读 `subscribeStatus`，让 UI 保存状态随真实回执变化；不改变保存水位语义 |
| `src/uni_modules/block-runtime/utssdk/interface.uts`、`app-android/index.uts` | 最小增量：新增只读 `listCheckpoints()` 与 `CheckpointSnapshot`，供同进程逻辑重建取回已打开作品；UTS 仍未编译/未运行 |

### 11.2 U2：场景选中/模式回送 UI

| 改动 | 说明 |
| --- | --- |
| `src/features/editor/ui-state.ts` | 新增 `applySceneSelection`/`applySceneMode`：只更新 UI 模式、选中、工具可用性，不调用 Works、不写 blocks |
| `src/features/editor/scene-sync.ts` | 新增 `applySceneUiMessage`：核对既有信封的 `protocolVersion`/`processSessionId`/`authorityEpoch`/`viewEpoch`/`workId`；不匹配返回 `stale-session`/`stale-view`/`stale-work` 并保持原状态；`modeEpoch` 不作为门控，因为场景本身是模式来源 |
| `src/adapters/uni/SceneHost.vue` | `block-selected`/`input-mode`/`gesture-cancelled` 回送既有 `envelope`；`activate` 时从 `prefs.selectedBlockId` 与文档恢复场景选中 |
| `src/pages/index/index.vue` | `onSceneMessage` 处理 `block-selected`/`input-mode`，经 `scene-sync` 后只写 `ui-state` 并持久化继续偏好（prefsSeq，不进 workRev/历史）；`Select` 意图可把选中块回送场景 |

消息契约增量：只给已有场景→逻辑侧消息附加既有 `Envelope` 字段，未新增协议版本/消息类型，未改变 T06 信封核对顺序与 T09 输入状态机语义。场景回送只改 UI，不产生 `EditCommand`、不递增 `workRev`、不产生编辑历史。

### 11.3 本次验证与边界

| 命令 | 结果 |
| --- | --- |
| `npm run test:rules` | **213/213 通过，0 skipped，0 todo**（204 既有 + 9 新增：runtime-assembly 5、scene-ui 4） |
| `npm run type-check` | 退出 0 |
| `npm run build:h5` | 退出 0，`DONE Build complete.` |
| `npm run build:render` | 退出 0，产物 `artifactSha256=52e3859a592db0346dcc2156f90b595ca9285e6113d867a2840165f594824ad0`（与复核基线一致） |
| `git diff --check` | 干净 |
| H5 无头冒烟（本次，仅 H5） | `dist/build/h5` 静态服务 + headless Chrome 加载首页：作品列表为空、无页面异常、显示“内存检查点（降级，非原生 G0）”徽标；未点击新建/编辑，非原生证据 |

验证边界：本机没有 HBuilderX/JDK/设备。`interface.uts`/`app-android/index.uts` 的 `listCheckpoints` 与原生 Session/存储调用面**未编译、未运行**；同进程重建/强杀/租约序列、APK 内桥接、WebGL2 与场景拾取闭环均**未执行**。内存 Session/Repository 的通过不是原生 G0 或 G1 证据；原生双代存储 Repository 已接线（见 §11.4），但 UTS 未编译、真机未验证，APK 重启保留与强杀恢复仍未验证；降级路径不保留作品。

### 11.4 原生双代存储 Repository 接线（U1 后续）

- 日期：2026-12-07；分支 `Joehu1972/docs-approved-3d-block`；提交信息 `fix: wire native dual-generation storage repository`（确切 SHA 以 `git log -1` 为准）。
- 目标：替换启动装配中“永远内存 Repository”的现状，同时保留 H5/测试/缺原语的显式降级。
- 边界：只做接线与 fake 模块测试；不编译/运行 UTS，不声称 APK、真机、强杀、T14/T15/T17 或 G0–G4 任一关口通过。

| 改动 | 说明 |
| --- | --- |
| `src/adapters/uni/native-storage.ts` | 新增 `asNativeStorageModule`（缺任一必需原语返回 null）、`selectStorageBackend`（平台/能力→`{kind, degraded, reason, label, factory}` 纯选择）、`createNativeRepository` 与 `createStorageBackend`；非 Android/无插件/缺函数时构造 `MemoryRepository` 并标记降级 |
| `src/adapters/storage/repository.ts`、`src/ports/repository.ts` | 最小增量：`FilePort` 拆出只读 `FileReaderPort` 并新增 `DurableCommitPort`（镜像 `StorageFileRequest`/`StorageDeleteRequest`/`StorageWriteResult`）；`StorageRepository` 在提供 durable 端口时把“临时文件→fsync→读回→原子替换→目录同步→再读回”整段交给 UTS 原语，槽位选择/编码/校验/迁移/墓碑仍由既有双代算法唯一裁决；租约权威支持读取当前租约的函数 |
| `src/adapters/storage/sha256.ts` | 新增可注入 SHA-256 端口：有 `crypto.subtle` 时优先，否则纯 JS；用于 checksum/expectedSha256 完整性校验。`interface.uts` 未导出独立摘要函数，原生提交会按 payload 字节复算并读回校验，摘要不一致只导致提交失败（见“未验证项”） |
| `src/features/runtime.ts`、`runtime-assembly.ts`、`src/pages/index/index.vue` | `RuntimeStatus` 新增 `storageLabel`，与 `storage` 同源生成“原生双代文件”/“内存（降级，非原生 G0）”；徽标按 `storageLabel` 显示，不再有“原生检查点·内存存储（重启不保留）”的旧文案 |
| `tsconfig.rules.json` | 纳入 `native-storage.ts` 与 `sha256.ts`，使选择/适配可被 node:test 直接编译运行 |
| `tests/contracts/native-storage.test.mjs`、`tests/helpers/fakes.mjs`、`tests/contracts/runtime-assembly.test.mjs` | 新增 fake UTS 存储模块与 10 条测试：平台/能力选择、缺函数降级、commit→load 闭环、摘要不一致/写失败/谎报成功均拒绝且不误标已保存、删除不复活、选择描述与真实 Repository 一致、文案一致、纯 JS SHA-256 与 Node crypto 对拍 |

| 命令 | 结果 |
| --- | --- |
| `npm run test:rules` | **223/223 通过，0 skipped，0 todo**（213 既有 + 10 新增） |
| `npm run type-check` | 退出 0 |
| `npm run build:h5` | 退出 0，`DONE Build complete.` |
| `npm run build:render` | 退出 0，`artifactSha256=52e3859a592db0346dcc2156f90b595ca9285e6113d867a2840165f594824ad0`（与基线一致） |
| `git diff --check` | 干净 |

原生未验证项（不得当成已通过）：

1. `interface.uts`/`app-android/index.uts` 的 `storageCommitGeneration`/`storageCommitDeleteMarker`/`storageReadUtf8` 等**未编译、未运行**；本机无 HBuilderX/JDK/设备。
2. 真机 `fsync/rename/dirsync`、强杀后两代恢复、删除竞态、并发保存串行队列（`storageQueueDepth`）未取证。
3. `interface.uts` 没有独立摘要原语，逻辑侧暂时使用纯 JS/WebCrypto `HashPort`；建议后续在 UTS 导出 `sha256Utf8`（或等价摘要函数）并复用 `MessageDigest`，替换纯 JS 实现后再做真机对拍。
4. 纯 JS `HashPort` 的正确性由 Node crypto 对拍与已知向量证明；真机 V8 下 `crypto.subtle` 是否存在、纯 JS 性能与字节一致性未实测。
5. APK 工作区“重启保留作品”与 H5/降级路径的差异未验证；降级路径明确不保留作品。
