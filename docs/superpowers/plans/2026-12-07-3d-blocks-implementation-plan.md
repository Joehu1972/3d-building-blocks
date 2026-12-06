# 3D 积木游戏首版 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在用户指定的 HBuilder 模板上，先取得离线安卓技术验证证据，工程与儿童门槛分别通过且获后续授权后完成离线3D积木首版。

**Architecture:** 传统uni-app候选路线中，逻辑侧作品中心是唯一编辑权威，共享纯规则驱动视图预览与提交复核。renderjs/Three.js承载高频渲染和输入，小范围UTS适配承载同进程历史检查点、租约与私有双代文件。最终框架依据真实APK、真机和儿童观察决定。

**Tech Stack:** 已有Vue3/TypeScript/Vite/uni-app CLI模板；候选Three.js WebGL2、内联JavaScript renderjs、UTS Android；拟用Node内置test与独立TS编译测试纯规则，具体依赖/编译器在工具链取证后锁定。

---

## 0. 状态、依据和执行边界

本文件是计划交付，不是开发记录或游戏实施授权。除T00标为完成的模板导入/静态检查外，所有复选步骤均未执行。本轮未安装依赖、未创建本计划拟新增脚本、未运行游戏测试/构建/签名/安装APK。完整内容T16及最终交付T17是**条件阶段**，不得因计划已写好自动执行。上方技能标准header不授权派生其他worker；执行时遵守当前用户关于工作者数量、分支和工作区的指令。

输入优先级及追溯：

1. 产品规格：[2026-12-07-3d-blocks-game-design.md](../specs/2026-12-07-3d-blocks-game-design.md)，提交`a56599906f24644b48a216c29a107049abf30b0d`，本轮不改。
2. 延续的正式[架构](../../architecture/2026-12-07-3d-blocks-architecture.md)；保存逻辑权威、固定支点、最后呈现候选、同进程检查点及双代/删除隔离契约。
3. [模板来源记录](../../architecture/2026-12-07-hbuilder-template-baseline.md)及实际代码。用户已确认源`D:/project/HBuilderProjects/my-vue3-project`；目标`D:/project/orca/workspaces/3d-building-blocks/firefish`，分支`Joehu1972/docs-approved-3d-block`。源只读，不另起工程。

产品12形状/8色、32×32×16、300块、每作品100历史及各时序/性能/观察阈值为设计默认值，不能将计划重复列出解释为新增逐项批准或实测达标。500仅压力配置；无重力、无登录/服务端/遥测/云备份/任务关卡/组合移动/回收站。

## 1. 文件职责映射（先于任务拆分）

“已有”仅指实际文件存在；“新增”均指后续任务创建。普通页面沿用模板TS，场景宿主单独Options API，renderjs内联用JS。`src/uni_modules`位置在T01/T02以此CLI工程真实UTS发现结果核验；若编译器要求不同位置，先更新架构/本映射并保留证据再调整，不能无记录平铺整个工程。

| 路径 | 当前状态及单一职责 | 任务 |
| --- | --- | --- |
| `package.json`、`package-lock.json` | 前者已有，后者不存在；依赖/可重复构建与测试命令 | T01、T03、T07 |
| `vite.config.ts`、`tsconfig.json`、`index.html` | 已有CLI入口、页面类型与H5壳 | T01 |
| `src/main.ts`、`src/App.vue` | 已有，后续仅装配应用服务/生命周期 | T06、T12 |
| `src/pages.json`、`src/manifest.json` | 已有，根路由/身份/平台配置 | T01、T02、T17 |
| `src/pages/index/index.vue` | 已有示例，后续根页面壳，在列表和编辑视图间切换 | T12 |
| `src/domain/types.ts`、`src/domain/catalog.ts`、`src/domain/coordinates.ts` | 新增稳定类型/12形状8色/固定支点四向坐标 | T03 |
| `src/domain/convex.ts`、`src/domain/rules.ts`、`src/domain/validate.ts` | 新增SAT/连接边界容量/存档语义校验 | T04 |
| `src/domain/commands.ts`、`src/domain/history.ts` | 新增精确前后差量及100步游标 | T05 |
| `src/application/works.ts`、`src/application/lifecycle.ts` | 新增唯一作品中心与重建协调 | T05、T06 |
| `src/application/autosave.ts`、`src/application/library.ts` | 新增保存调度及列表/删除协调 | T11、T12 |
| `src/ports/protocol.ts`、`src/ports/session.ts`、`src/ports/repository.ts`、`src/ports/clock.ts` | 新增协议/原生/存储/测试时间接口 | T03、T05、T06、T10 |
| `src/adapters/uni/SceneHost.vue`、`src/adapters/uni/bridge.ts` | 新增Options API宿主及跨层信封 | T02、T06 |
| `src/adapters/render/entry.ts`、`scene.ts`、`instances.ts`、`camera.ts` | 新增本地渲染入口/资源/实例身份/相机 | T02、T07 |
| `src/adapters/render/picking.ts`、`candidates.ts`、`input.ts` | 新增最近可见面/候选滞回/指针状态机 | T08、T09 |
| `src/adapters/storage/codec.ts`、`migration.ts`、`repository.ts` | 新增编码校验/保护迁移/UTS包装 | T10、T11 |
| `src/uni_modules/block-runtime/package.json`、`utssdk/interface.uts`、`utssdk/app-android/index.uts` | 新增UTS插件声明/契约/宿主进程与可靠文件能力 | T02、T06、T10 |
| `src/features/library/WorkList.vue`、`src/features/editor/EditorPanel.vue`、`src/features/editor/ui-state.ts` | 新增作品管理/材料上下文/界面状态 | T12 |
| `src/features/settings/SettingsPanel.vue`、`src/features/feedback/feedback.ts` | 新增本地设置与已接受事件反馈 | T12、T16 |
| `src/static/render/block-render.js`、`src/static/render/manifest.json` | 新增预编译可离线装载IIFE与规则/目录/源码指纹 | T02、T07 |
| `src/static/game/`、`src/assets/licenses.json` | 新增获授权游戏资产与逐文件来源清单 | T16 |
| `src/config/build.ts`、`src/diagnostics/sampler.ts` | 新增正式/采样/压力配置与本地测试旁路 | T13 |
| `scripts/test.mjs`、`tsconfig.rules.json` | 新增纯模块编译及Node测试入口 | T03 |
| `scripts/build-render.mjs`、`scripts/fixtures.mjs`、`scripts/report.mjs` | 新增本地render构建、固定样本和指标归并 | T02、T13 |
| `tests/domain/*.test.mjs`、`tests/contracts/*.test.mjs`、`tests/helpers/fakes.mjs` | 新增可区分反例与受控故障设施 | T03–T13 |
| `test-fixtures/scene-100.json`、`scene-300.json`、`scene-500.json`、`manifest.json` | 新增固定合法布局/8色与校验值 | T13 |
| `docs/validation/2026-12-07-toolchain.md`、`native-spike.md`、`protocol-cases.md`、`storage-cases.md` | 新增工具链及协议/存储真机证据 | T01、T02、T06、T10 |
| `docs/validation/device-matrix.csv`、`runs/`、`engineering-decision.md`、`child-protocol.md`、`child-observations.csv`、`child-decision.md`、`release.md` | 新增设备原始记录/两类结论/交付记录 | T13–T17 |

`scene.ts`等同表省略目录的文件均与该行首文件位于同一目录；各任务下再给确切全路径。模板已有`src/env.d.ts`、`src/shime-uni.d.ts`、根`shims-uni.d.ts`及`src/uni.scss`保留；只有真实编译错误证明冲突时在T01最小修正。示例logo的分发许可未证实，正式资产前替换或补授权。

## 2. 阶段、依赖与估算

下表为人日初估，受未知工具链、UTS宿主实现、真机/监护人及儿童资源影响，可能重估；不承诺日历截止时间。范围不含外部资源等待，合计约49–86人日，T00为本次已完成工作。单人串行时不能将可并行的理论边界当作已缩短工期。

| 阶段/任务 | 依赖 | 人日 | 可以进入下一阶段的证据 |
| --- | --- | ---: | --- |
| A：T00基线、T01工具链、T02原生/WebGL2尖峰 | T00→T01→T02 | 4–9 | G0：实际APK离线显示WebGL2，往返桥可用，UTS可靠写/读及宿主同进程检查点得到实证 |
| B：T03类型目录、T04规则、T05作品历史、T06协议 | T03依T01；T04依T03；T05依T04；T06依T02/T05 | 11–18 | 纯规则反例与协议去重/租约/同进程恢复/进程重启通过 |
| B：T07渲染、T08候选、T09输入 | T07依T02/T03；T08依T04/T07；T09依T06/T08 | 8–14 | 最后呈现候选/点放/拖放/移动/取消的可复现真机序列 |
| B：T10双代原生存储、T11保存/恢复/删除 | T10依T02/T04/T06；T11依T05/T10 | 7–12 | 故障注入保住好代、删除不复活、偏好及几何水位正确 |
| B：T12最小完整交互壳 | T12依T09/T11 | 3–5 | G1：两作品/四布局/历史/取消/离线恢复代表性交互闭环，无硬故障 |
| C：T13采样样本、T14真机工程关口 | T13依T07/T10；T14依T12/T13 | 7–12 | G2：至少两品牌中端平板100/300达门槛、异常闭环；500单列 |
| D：T15匿名儿童观察 | 依T12/T14，先排除硬故障 | 2–4 | G3：至少5名有效样本核心任务门槛；工程/儿童结论分列 |
| E：T16完整内容（条件阶段） | G2+G3及后续实施授权 | 4–7 | 完整12形状8色/小岛伙伴/音效/减弱动效/授权资产进入回归 |
| F：T17回归及签名离线APK（条件阶段） | T16、G2/G3在最终包仍有效 | 3–5 | G4：完整功能/升级保档/权限备份/同签名交付记录与APK校验值 |

关键路径：T00→T01→T02→T06（同时等待T03→T04→T05）→T10→T11→T12（同时等待T07→T08→T09）→T14（同时等待T13）→T15→授权→T16→T17。T02发现文件/检查点不可达就暂停路线扩展，不等美术完成。

可并行边界仅为计划：G0取证期间可在接口稳定后做T03/T04；T07和T05分属渲染/权威状态；T10与T08可分别开发但都消费冻结接口；T13采样可在T07之后开始。禁止多个任务同时改`src/main.ts`、`src/App.vue`、根页面、`package.json`或插件实现而不协调；T06/T10对同一原生锁的变更必须串行集成。当前不派生代理。

## 3. 通用执行与验证约定

每个任务按下列复选步骤逐个执行，优先把较大的步骤拆为一个测试用例、一个函数或一条故障序列，每次约2–5分钟；真机15分钟轮次是例外，保留完整轮次。下文代码块固定数据契约、关键算法或区分性测试，工程师须实现列出的所有文件及逐项验收，不将示例测试通过代替全部契约。

每次代码提交前运行该任务精确测试，再运行`git diff --check`；显式`git add <该任务Files中的具体路径>`后`git commit -m "<该任务建议消息>"`，不得`git add .`收走别人的工作。测试脚本和命令仅在所属任务创建后可运行。未来安装依赖属于执行阶段，当前未执行。

纯模块测试采用`.mjs` + `node:test`，导入独立编译的`.test-build/src/...js`；不依赖Vue/UTS测试运行时。UTS可靠性/宿主生命周期必须另有真实APK故障证据，fake通过不能代替。每条真机用例记录源码修订、APK哈希、设备、前置状态、操作、预期/实际及原始日志路径；没有日志的项标未执行。

### T00：已完成的模板导入基线

**依赖/目标：** 无；用户指定模板安全落入当前仓库，不执行游戏功能。**Files：** 来源记录列出的15个文件、架构及本计划。

- [x] 解析源/目标绝对路径，确认指定分支；保留原未跟踪架构并核对产品基线。
- [x] 非跟随链接调查23文件，白名单复制15个，排除8个未引用图标；9原样、6最小身份/权限/忽略项适配。
- [x] 记录全部源文件和导入目标SHA256；词法去注释读取4个JSON/JSONC配置；核对首页/入口/图片引用。
- [x] 再次核对源清单/哈希、LICENSE和产品规格不变；检查结果见来源记录及交接报告。
- [ ] 开发执行者在开始T01前重读来源记录并复核当前git状态；导入数量与哈希不等于已构建或游戏已有能力。

**交付/验收：** 白名单15文件和真实来源记录；不包含锁文件、Three.js、UTS或APK。后续本地提交只提交本范围，原架构来源在提交说明中保留；本计划不承诺本轮已有提交。

### T01：HBuilderX实际工程与可重复工具链取证

**依赖：** T00。**目标：** 证明该CLI模板能以明确方式进入原生工具链。**估计：** 1–3人日。

**Files：** 修改`package.json`、必要时`tsconfig.json`/三个已有声明文件；创建`package-lock.json`、`docs/validation/2026-12-07-toolchain.md`。不改源模板。

- [ ] 建立取证表，逐项填写实际值或“未取得”：HBuilderX版本/插件、Node/npm、DCloud编译器版本、JDK、SDK/build-tools、adb、设备WebView、CLI工程打开方式、源码根、UTS插件发现路径、自定义运行基座、云/离线打包及签名由谁管理。先用`Get-Command`和已知安装目录只读确认路径，再调用该绝对路径版本命令；禁止把无关同名`cli`当HBuilderX。
- [ ] 在未来授权执行环境选择npm作为单一包管理器，执行`npm install --package-lock-only`，审阅变动后`npm ci`，记录解析版本和告警；失败即记录完整原因及最小兼容版本决定，不能顺手升级全部DCloud依赖。锁文件必须保持DCloud系列相互兼容。
- [ ] 执行模板已有`npm run type-check`、`npm run build:h5`。预期分别退出0、生成H5输出；若声明扩展冲突，仅按报错合并重复声明，保留uni生命周期类型；若缺少Sass等依赖，以编译错误为证据补入确切兼容版本和锁文件。把失败、修复、复跑结果都写入取证表。
- [ ] 在实际HBuilderX打开仓库工程，确认它使用`src/main.ts`、`src/manifest.json`，记录实际菜单/CLI入口，运行模板原生预览或构建基座；新DCloud身份/签名材料由所有者本机配置，不进入源码/日志。不把H5成功写成原生成功。
- [ ] 提交工具链证据和有意依赖变动，建议消息`build: record reproducible uni-app toolchain`；若无法原生打开或UTS发现未知，T02停止在调查，不进入美术阶段。

**失败/成功验证：** 缺工具、依赖不兼容、AppID/签名未配置分别列阻塞；仅在type-check/H5及原生入口均有真实输出时标本任务完成。**交付/验收：** 一份可复现的环境记录和一个包管理锁；尚不宣称G0通过。

### T02：最小原生桥、可靠文件与离线WebGL2 APK尖峰

**依赖：** T01。**目标：** 最先验证难以替代的UTS/进程/文件能力和视图桥，不等完整内容。**估计：** 3–6人日。

**Files：** 创建`src/adapters/uni/SceneHost.vue`、`src/adapters/render/entry.ts`、`scripts/build-render.mjs`、`src/static/render/block-render.js`、`src/static/render/manifest.json`、`src/uni_modules/block-runtime/package.json`、`src/uni_modules/block-runtime/utssdk/interface.uts`、`src/uni_modules/block-runtime/utssdk/app-android/index.uts`、`docs/validation/native-spike.md`；修改`package.json`、`src/pages/index/index.vue`、`src/manifest.json`仅装配探针。

- [ ] 写原生探针验收表，顺序固定为：插件可编译→桥ping→宿主进程令牌→同进程重建→私有文件首次可靠写读→强杀后恢复→离线WebGL2。每行记录失败码，失败不得显示总通过。探针接口先冻结为：

```ts
type NativeProbe = {
  processSessionId: string; authorityEpoch: number; hostPid: number;
  filesDirAvailable: boolean; durableWriteReadOk: boolean;
};
// interface.uts导出同名语义；具体回调/Promise形态以编译取证为准并写入记录。
type ProbePort = {
  acquireProbe(): Promise<NativeProbe>;
  putMemoryProbe(key: string, value: string): Promise<void>;
  getMemoryProbe(key: string): Promise<string | null>;
  writeReadProbe(payload: string): Promise<{ sha256: string; synced: boolean; replaced: boolean }>;
};
```

- [ ] 插件在宿主单进程保留原生内存令牌及map；获取新逻辑租约递增authorityEpoch。写`filesDir`临时文件，完成写/文件同步/同目录替换/必要目录同步后读回校验；无法可靠同步的错误向上返回。日志只含哈希/阶段，不含用户路径、密钥或作品内容。确认WebView渲染子进程不会创建第二写者。
- [ ] 增加最小render构建脚本，使用已验证Vite的library模式、IIFE单文件、inlineDynamicImports，不依赖CDN；在T01的锁文件基础上选定支持WebGL2的Three.js确切版本。`scripts/build-render.mjs`的构建核心及新命令定义如下，实际执行时将探针入口实现为包内一个旋转立方体和能力文本：

```js
import { build } from 'vite';
await build({ configFile: false, publicDir: false, build: {
  outDir: 'src/static/render', emptyOutDir: false,
  lib: { entry: 'src/adapters/render/entry.ts', name: 'BlockRender',
    formats: ['iife'], fileName: () => 'block-render.js' },
  rollupOptions: { output: { inlineDynamicImports: true } }
} });
// package.json scripts新增："build:render": "node scripts/build-render.mjs"
```

- [ ] `SceneHost.vue`使用Options API `methods.onViewMessage`接收renderjs `ownerInstance.callMethod('onViewMessage', envelope)`；逻辑向视图以受观察信封/递增messageSeq发送。内联renderjs为JS，通过DOM script装载包内IIFE，具体`static/render`URL必须在APK中验证并记录；装载失败显示错误，不退回远端。入口先要求`canvas.getContext('webgl2')`，失败输出明确不支持，不暗退WebGL1。
- [ ] 执行新建后才存在的`npm run build:render`、`npm run type-check`，再依T01记录的实际原生构建步骤制作本地测试APK。断网首次启动，检查WebGL2、ping信封原值、`putMemoryProbe('same-process','kept')`在视图/逻辑重建后仍为`kept`且hostPid/session相同；强杀宿主后内存值不存在、新session不同，但文件探针可恢复。
- [ ] 注入首次写、写半途、同步失败、替换失败及强杀；好文件不丢、失败不回`synced:true`。把工具链、APK哈希、原生线程/进程模型、包内资产装载路径、原始结果写入`native-spike.md`。建议提交`spike: prove native checkpoint storage and offline WebGL2`。

**失败/成功验证：** 只有真实APK证明原生内存跨同进程逻辑重建、私有文件可靠原语及WebGL2/桥可用，G0才通过。只在页面模块变量保留值、只获FileWriter回调、只在浏览器显示立方体均失败。**交付/验收：** 最小探针包及证据；做不到则记录路线阻塞，评估受控替代原生适配或框架，不扩大内容。

### T03：纯模块测试入口、类型、12形状8色与固定锚点

**依赖：** T01；可在T02取证期间独立推进，不能据此越过G0。**估计：** 2–3人日。

**Files：** 创建`tsconfig.rules.json`、`scripts/test.mjs`、`src/domain/types.ts`、`src/domain/catalog.ts`、`src/domain/coordinates.ts`、`src/ports/clock.ts`、`tests/domain/catalog.test.mjs`、`tests/domain/coordinates.test.mjs`；修改`package.json`增加`test:rules`。

- [ ] 创建不继承页面配置的独立严格编译配置：`target:ES2020`、`module:ES2020`、`moduleResolution:node`、`strict:true`、`rootDir:"."`、`outDir:".test-build"`、`types:[]`，`lib:["ES2020","DOM"]`，`include:["src/domain/**/*.ts","src/application/**/*.ts","src/ports/**/*.ts","src/adapters/uni/bridge.ts","src/adapters/render/candidates.ts","src/adapters/render/input.ts","src/adapters/storage/codec.ts","src/adapters/storage/migration.ts","src/config/**/*.ts","src/diagnostics/**/*.ts"]`。其中渲染纯模块仅用ports/type，不导入Three/DOM实例；TS模块内部用可编译的相对`.js`导入供Node ESM运行，不依赖页面`@`别名。未来新增纯模块必须补include。
- [ ] 新增测试命令`"test:rules":"node scripts/test.mjs"`。脚本完整执行核心如下；先创建两份测试文件再运行，零测试文件时必须退出非0：

```js
import { spawnSync } from 'node:child_process';
import { mkdir, writeFile, readdir } from 'node:fs/promises';
const compile = spawnSync(process.execPath,
  ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.rules.json'], { stdio: 'inherit' });
if (compile.status !== 0) process.exit(compile.status ?? 1);
await mkdir('.test-build', { recursive: true });
await writeFile('.test-build/package.json', '{"type":"module"}\n');
async function collect(dir) {
  const found = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.isDirectory()) found.push(...await collect(`${dir}/${e.name}`));
    else if (e.name.endsWith('.test.mjs')) found.push(`${dir}/${e.name}`);
  }
  return found;
}
const files = process.argv.slice(2);
const selected = files.length ? files : await collect('tests');
if (!selected.length) throw new Error('No tests selected');
const run = spawnSync(process.execPath, ['--test', ...selected], { stdio: 'inherit' });
process.exit(run.status ?? 1);
```

- [ ] 先定义下列类型并写四向/目录失败测试，执行`npm run test:rules -- tests/domain/coordinates.test.mjs tests/domain/catalog.test.mjs`，预期缺模块/断言失败；实现后同命令全通过。所有后续任务沿用字段，不另建第二种位置或修订命名：

```ts
export type Quarter = 0 | 1 | 2 | 3;
export type Vec3 = readonly [number, number, number];
export type Transform = Readonly<{ x: number; y: number; z: number; rotationQuarterTurns: Quarter }>;
export type BlockRecord = Transform & Readonly<{ blockId: string; typeId: string; colorId: string }>;
export type BoardSpec = Readonly<{ width: number; depth: number; height: number; capacity: number }>;
export type WorkDocument = Readonly<{
  workId: string; name: string; createdAt: string; updatedAt: string;
  schemaVersion: number; catalogVersion: number; anchorConvention: 'first-cell-center-v1';
  board: BoardSpec; workRev: number; blocks: readonly BlockRecord[];
}>;
export type ResumePrefs = Readonly<{
  camera: { target: Vec3; azimuth: number; elevation: number; distance: number };
  material: { typeId: string; colorId: string; rotationQuarterTurns: Quarter };
  mode: 'place' | 'edit' | 'observe'; selectedBlockId: string | null;
  tray: { category: string; page: number };
}>;
export type ShapeDefinition = Readonly<{
  typeId: string; size: Vec3; vertices: readonly Vec3[]; faces: readonly (readonly number[])[];
  bottom: readonly Vec3[]; top: readonly Vec3[]; renderAssetKey: string;
}>;
export interface Clock { now(): number; set(delayMs: number, run: () => void): unknown; clear(id: unknown): void }
```

- [ ] 在目录固定typeId：`brick-1x1`、`brick-1x2`、`brick-1x3`、`brick-1x4`、`brick-2x2`、`brick-2x3`、`brick-2x4`、`tall-1x1`、`tall-1x2`、`tall-2x2`、`roof-1x2`、`roof-2x2`；导出按此顺序的`CATALOG:readonly ShapeDefinition[]`。普通高1，高砖高2，size顺序为`[width,height,depth]`。导出`COLORS:readonly {colorId:string;srgb:string}[]`，8色ID依序`cream/coral/sun/apricot/leaf/mint/sky/lilac`；初始建议sRGB分别`#FFF2D6/#F47F77/#F4CD58/#EFA574/#81AB70/#9ACDB4/#83BBDD/#B4A0CE`，可辨性在T15/T16复核，不以颜色单独表状态。
- [ ] 盒体顶点按`[-.5,w-.5]×[0,h]×[-.5,d-.5]`，底/顶接点为`[i,0,j]`/`[i,h,j]`。屋顶统一沿局部+z升高，六顶点`[-.5,0,-.5],[w-.5,0,-.5],[-.5,0,d-.5],[w-.5,0,d-.5],[-.5,h,d-.5],[w-.5,h,d-.5]`，五面索引`[0,1,3,2],[2,3,5,4],[0,2,4],[1,5,3],[0,4,5,1]`；顶接点空，底接点完整。面朝向由凸体中心校正，渲染/拾取/规则共享目录。
- [ ] 坐标实现`rotateXZ(dx,dz,q)`按四个分支`[dx,dz],[-dz,dx],[-dx,-dz],[dz,-dx]`；`worldPoint(local,t)`先四向旋转再加`[t.x+.5,t.y,t.z+.5]`，不改锚点。写入测试：

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { rotateXZ, worldPoint } from '../../.test-build/src/domain/coordinates.js';
test('1x2第二格四向围绕固定第一格中心旋转', () => {
  assert.deepEqual([0,1,2,3].map(q => rotateXZ(0,1,q)), [[0,1],[-1,0],[0,-1],[1,0]]);
  assert.deepEqual(worldPoint([0,0,1], {x:4,y:2,z:5,rotationQuarterTurns:1}), [3.5,2,5.5]);
});
// catalog.test.mjs导入CATALOG/COLORS，断言12/8、ID唯一、两屋顶top.length===0、每底接点为整数。
```

- [ ] 验证两屋顶斜面朝向及0/90/180/270逻辑/渲染一致，提交`feat: define catalog anchors and pure test harness`。

**交付/验收：** 可运行纯测试、稳定目录和锚点；负坐标旋转结果保持原支点且尺寸不被误当最小角。**失败：** 半格漂移、屋顶有虚构顶接点、两运行侧目录版本不同均阻断。

### T04：凸体碰撞、连接、有限边界和悬空规则

**依赖：** T03。**估计：** 3–5人日。**目标：** 预览与提交共用同一个纯规则入口。

**Files：** 创建`src/domain/convex.ts`、`src/domain/rules.ts`、`src/domain/validate.ts`、`tests/domain/rules.test.mjs`、`tests/domain/convex.test.mjs`、`tests/domain/validate.test.mjs`。

- [ ] **先锁定本任务失败测试：** 按本任务下文的代码和数据表创建固定输入表和悬空/屋顶凸体反例，运行`npm run test:rules -- tests/domain/rules.test.mjs tests/domain/convex.test.mjs tests/domain/validate.test.mjs`；预期缺模块/缺行为而失败并保留输出，再逐个函数实现。下文同命令复跑须全部通过；不能跳过首次失败证据。

- [ ] 定义并先测试规则契约：

```ts
export type RuleIntent =
  | { kind: 'add'; after: BlockRecord }
  | { kind: 'move' | 'rotate' | 'recolor'; blockId: string; after: BlockRecord }
  | { kind: 'remove'; blockId: string };
export type RuleResult =
  | { status: 'valid'; contacts: readonly Vec3[] }
  | { status: 'noop' }
  | { status: 'invalid'; reason: 'Bounds'|'Height'|'Capacity'|'Collision'|'NoConnection'|'MissingTarget'|'InvalidRecord' };
// Rules.evaluate(document: WorkDocument, intent: RuleIntent): RuleResult
// validateDocument(document: unknown, supportedCapacity: number): RuleResult
```

- [ ] `convex.ts`实现变换凸体AABB粗筛和SAT窄相。轴集合为两体所有面法线、两体边向量叉积，跳过长度≤1e-6轴，归一化后投影；任一轴内部重合≤1e-6则不算实体相交。贴面/贴边合法；旋转不改变容差单位。`validate.ts`校验字段/版本/唯一ID/合法type/color/整数格与quarter/完整边界/数量/相交，不检连接图。
- [ ] `Rules.evaluate`严格顺序：目标和属性合法→相同before/after直接noop→完整体边界/高度→排除自身碰撞→仅add检查容量→仅add/move检查至少一底接点落地面或他块top。移动after必须保持ID/type/color/quarter；旋转只变quarter；改色只变color；remove不递归删依赖。上层悬空不触发重新校验删除。
- [ ] 为规则写表驱动反例，并在首次实现前运行`npm run test:rules -- tests/domain/rules.test.mjs tests/domain/convex.test.mjs tests/domain/validate.test.mjs`确认失败。每行实现一项后复跑：

| 固定输入 | 预期 |
| --- | --- |
| `brick-1x2`锚`(0,0,0)`quarter1 | Bounds，完整体越出x<0 |
| 高砖锚y15 | Height，不是按锚点≤16判通过 |
| 地面两盒贴面；另一对内部重叠0.25 | 前者不碰撞，后者Collision |
| `roof-2x2`及同体平移`(0,0.6,-1.2)` | AABB相交但凸体不交；用convex直接断言false，证明非屋顶整盒否决 |
| `roof-2x2`及同体平移`(0,0.2,0)` | 凸体相交true |
| 普通砖只一个底接点对齐他块顶面 | valid，支点允许悬挑 |
| 同一位置只碰到屋顶斜面，无兼容top | NoConnection |
| 300块移动到合法空地；第301块新增 | valid / Capacity |
| 悬空旧块同变换move；换到无支撑新位置 | noop / NoConnection |
| 悬空旧块原位合法rotate；移走支撑块 | valid，不要求全图通地面 |
| 存档含合法悬空块；重复ID/屋顶穿模 | 加载有效 / InvalidRecord或Collision |

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { Rules } from '../../.test-build/src/domain/rules.js';
const block = {blockId:'a',typeId:'brick-1x1',colorId:'cream',x:2,y:4,z:2,rotationQuarterTurns:0};
const doc = {workId:'w',name:'作品 1',createdAt:'2026-12-07',updatedAt:'2026-12-07',schemaVersion:1,
  catalogVersion:1,anchorConvention:'first-cell-center-v1',board:{width:32,depth:32,height:16,capacity:300},workRev:1,blocks:[block]};
test('悬空原位先识别noop而非新增连接否决', () => {
  assert.deepEqual(Rules.evaluate(doc,{kind:'move',blockId:'a',after:{...block}}),{status:'noop'});
  assert.equal(Rules.evaluate(doc,{kind:'move',blockId:'a',after:{...block,x:3}}).reason,'NoConnection');
  assert.equal(Rules.evaluate(doc,{kind:'rotate',blockId:'a',after:{...block,rotationQuarterTurns:1}}).status,'valid');
});
```

- [ ] 对输入文档冻结后重复评估，确认结果确定且无副作用；所有用例通过后提交`feat: share convex collision and placement rules`。

**交付/验收：** 领域反例全覆盖，Rules不导入uni/Three/文件。新增、移动、旋转、加载分开契约；不能为了测试通过降低300或加重力约束。

### T05：作品中心、精确命令与每作品100条历史

**依赖：** T04。**估计：** 3–5人日。**目标：** 唯一逻辑权威，移动/撤销/切作品均不重读旧盘或丢历史。

**Files：** 创建`src/domain/commands.ts`、`src/domain/history.ts`、`src/application/works.ts`、`src/ports/protocol.ts`、`src/ports/session.ts`、`tests/helpers/fakes.mjs`、`tests/domain/history.test.mjs`、`tests/contracts/works.test.mjs`。

- [ ] **先锁定本任务失败测试：** 按本任务下文的代码和数据表创建满300移动、checkpoint失败、100历史和跨作品反例，运行`npm run test:rules -- tests/domain/history.test.mjs tests/contracts/works.test.mjs`；预期缺模块/缺行为而失败并保留输出，再逐个函数实现。下文同命令复跑须全部通过；不能跳过首次失败证据。

- [ ] 定义精确命令和协议数据。命令before/after保存完整块值，不存“再转一次”函数，不把数组下标当ID；`operationId`是一次物理操作，`requestId`是其固定提交/查询标识，重试二者不变：

```ts
export type EditCommand = Readonly<{
  operationId: string; workId: string; kind: 'add'|'move'|'rotate'|'recolor'|'remove';
  blockId: string; before: BlockRecord|null; after: BlockRecord|null; committedRev: number;
}>;
export type HistoryState = Readonly<{ commands: readonly EditCommand[]; cursor: number }>;
export type Envelope = Readonly<{
  protocolVersion: 1; processSessionId: string; authorityEpoch: number;
  viewEpoch: number; workId: string; requestId: string; modeEpoch: number; messageSeq: number;
}>;
export type MutationRequest = Envelope & Readonly<{
  operationId: string; operationSeq: number; expectedWorkRev: number;
}>;
export type EditRequest = MutationRequest & Readonly<{
  intent: RuleIntent; candidateId: string;
}>;
export type EditResult =
  | { status:'accepted'; workId:string; requestId:string; workRev:number; prefsSeq:number; document:WorkDocument; canUndo:boolean; canRedo:boolean }
  | { status:'noop'; workId:string; requestId:string; workRev:number }
  | { status:'rejected'; workId:string; requestId:string; reason:string };
export type OpenWorkState = Readonly<{
  document: WorkDocument; resumePrefs: ResumePrefs; prefsSeq:number; history:HistoryState;
}>;
export type Lease = Readonly<{processSessionId:string; authorityEpoch:number}>;
export interface Session {
  acquire(): Promise<{lease:Lease; works:readonly OpenWorkState[]}>;
  checkpoint(lease:Lease, state:OpenWorkState, request:EditRequest|Envelope, result:EditResult):Promise<void>;
  query(lease:Lease, workId:string, requestId:string):Promise<EditResult|'unknown'|'expired'>;
}
```

- [ ] 写`History.append`先取`commands.slice(0,cursor)`再append，超过100移除最老项，cursor指向末尾；`History.undo/redo`分别返回应应用的完整before/after并移动cursor，作品workRev总递增。差量应用先验证当前块等于期望值，不符返回一致性错误，不能随手“修好”历史。新编辑只截断对应作品重做。
- [ ] 作品中心构造`new Works({session, load, clock})`，`load(workId)`为注入首次读取函数，`open(workId)`优先Map中的最新权威状态。公开`state(workId)`只读、`execute(req:EditRequest)`、`undo(req:MutationRequest)`、`redo(req:MutationRequest)`、`updatePrefs(envelope:Envelope,patch:Partial<ResumePrefs>)`及`subscribe(listener):()=>void`。listener收到的`WorkEvent`为`{kind:'accepted',operationId,result:EditResult}`或`{kind:'prefs',workId,prefsSeq}`，仅在原生checkpoint确认且状态发布后发；状态改变先构造下一份快照/历史，失败留旧状态并rejected，不发成功音效/保存事件。
- [ ] `tests/helpers/fakes.mjs`创建异步`makeHarness(documents)`，先acquire并await每个Works.open，再返回`works`、`request(workId,intent,overrides)`、`mutation(workId)`、`envelope(workId)`、`native`、`diskReads`。默认lease=`p1/1`、viewEpoch/modeEpoch=1；`request`/`mutation`读取当前rev、分配单调operationSeq和独立operationId/requestId，前者另有可追踪candidateId；`native.failNextCheckpoint`可让下一次checkpoint拒绝、`native.rebuildSameProcess()`保留checkpoint、`native.restartProcess()`清内存换session。首次load由documents克隆并计数；用结构化拷贝避免测试共用可变对象。
- [ ] 写失败测试后执行`npm run test:rules -- tests/domain/history.test.mjs tests/contracts/works.test.mjs`，逐项实现以下断言：

```js
test('满300仍一次移动、同ID且精确撤销', async () => {
  const h = await makeHarness([full300]); // full300在本测试用32列地面小砖按i%32、floor(i/32)生成
  const before = h.works.state('w').document.blocks[0];
  const after = {...before,x:20,z:20};
  const r = await h.works.execute(h.request('w',{kind:'move',blockId:before.blockId,after}));
  assert.equal(r.status,'accepted');
  assert.equal(h.works.state('w').document.blocks.length,300);
  assert.equal(h.works.state('w').history.commands.length,1);
  await h.works.undo(h.mutation('w'));
  assert.deepEqual(h.works.state('w').document.blocks[0],before);
  assert.equal(h.works.state('w').document.workRev,r.workRev+1);
});
test('checkpoint失败不发布新修订或历史', async () => {
  const h = await makeHarness([emptyW]);
  h.native.failNextCheckpoint = true;
  const result = await h.works.execute(h.request('w',{kind:'add',after:groundBlock}));
  assert.equal(result.status,'rejected');
  assert.equal(h.works.state('w').document.workRev,0);
  assert.equal(h.works.state('w').history.commands.length,0);
});
```

该测试文件局部定义`emptyW`为T04示例文档改`workId:'w',workRev:0,blocks:[]`，`groundBlock`为合法`brick-1x1`在`(0,0,0)`；`full300`用相同文档及300个稳定测试ID砖。测试代码顶部导入`node:test`、`node:assert/strict`及`makeHarness`，不使用隐藏全局fixture。
- [ ] 补断言：101条后仅100条、旋转4次计4条、同色/原位noop不增rev、不新增保存事件；两作品各操作→undo→切回→新编辑仅清自己的redo；同进程open不调用第二次load；删除未成功时不清history；已接受编辑中的块始终稳定ID。全部通过提交`feat: centralize work commands and per-work history`。

**交付/验收：** 所有编辑经Works，预览拿起不调用execute，UI不能直接改blocks。**失败：** checkpoint失败仍公布成功、满额移动被Capacity拒绝、切作品load旧盘覆盖内存或历史跨作品，均硬故障。

### T06：桥接代次、去重、确认查询与两类恢复

**依赖：** T02、T05。**估计：** 3–5人日。

**Files：** 修改`src/ports/protocol.ts`、`src/ports/session.ts`、`src/application/works.ts`、`src/adapters/uni/SceneHost.vue`、`src/uni_modules/block-runtime/utssdk/interface.uts`、`src/uni_modules/block-runtime/utssdk/app-android/index.uts`；创建`src/adapters/uni/bridge.ts`、`src/application/lifecycle.ts`、`tests/contracts/protocol.test.mjs`、`tests/contracts/lifecycle.test.mjs`、`docs/validation/protocol-cases.md`；装配`src/main.ts`/`src/App.vue`。

- [ ] **先锁定本任务失败测试：** 按本任务下文的代码和数据表创建重复/丢确认/代次失配及两类恢复反例，运行`npm run test:rules -- tests/contracts/protocol.test.mjs tests/contracts/lifecycle.test.mjs`；预期缺模块/缺行为而失败并保留输出，再逐个函数实现。下文同命令复跑须全部通过；不能跳过首次失败证据。

- [ ] 定义信封路由消息：`OpenSnapshot`、`EditRequest`、`EditResult`、`QueryResult`、`UpdatePrefs`、`CancelGesture`、`Prepare/Activate/Suspend/Dispose`、`ViewReady`；payload只含JSON普通值。`bridge.ts`比较protocol/session/authority/view/mode/work，再核对expectedWorkRev；失配返回`StaleSession/StaleView/StaleMode/StaleRevision`，视图刷新后需新手势，不自动重放旧落点。
- [ ] 去重表键`(processSessionId,authorityEpoch,workId,operationId)`，同时保存requestId、操作摘要和结果。先校验有效会话/租约，再查已处理请求，最后才检查新请求expectedWorkRev；否则重试会被自己的新修订错误拒绝。相同ID同负载返回原结果，不增历史；相同ID异负载`RequestConflict`。operationSeq维护每view高水位；查询结果已淘汰返回`expired`并要求全量对账，旧seq不得当新操作执行。尚未确认的结果不得淘汰；接收方确认后可仅保留水位及近期结果，生命周期/内存预算在T14测量，不以缓存淘汰重放旧操作。同进程acquire新租约后允许用新lease查询旧requestId的已保存结果，旧编辑信封本身仍拒绝；结果索引按process/work/request保留恢复关联。
- [ ] 实现`PendingCommit`超时策略：500ms未确认以同requestId发`QueryResult`，结果unknown时只重发原请求；expired时请求权威全量并结清该操作，不能新建ID再放；2s仍未结清显示等待/重试提示并保持编辑冻结，不能假装取消已接受编辑。切作品/返回先结清或查询已发请求，再发布新view/work；旧作品保存回执只更新旧作品水位。
- [ ] 原生checkpoint在作品锁中同时接收document/prefs/history/result和租约；逻辑acquire新authorityEpoch后，旧逻辑回调和原生写入都被拒绝。同进程逻辑重建先从checkpoint恢复所有opened works/history及结果，再接新编辑；context/视图重建只换viewEpoch不清历史；宿主进程重启换session，Repository.load后history为空。
- [ ] 先写以下区分序列再实现，以`npm run test:rules -- tests/contracts/protocol.test.mjs tests/contracts/lifecycle.test.mjs`观察失败→通过：

```js
test('重复/丢确认仍一条历史，查询返回确切旧结果', async () => {
  const h = await makeHarness([emptyW]);
  const req = h.request('w',{kind:'add',after:groundBlock});
  const first = await h.works.execute(req);
  const retry = await h.works.execute(req);
  assert.deepEqual(retry,first);
  assert.deepEqual(await h.native.query(h.lease,'w',req.requestId),first);
  assert.equal(h.works.state('w').history.commands.length,1);
  assert.equal(h.works.state('w').document.workRev,1);
});
```

`makeHarness`在此任务增加只读`lease`。同文件固定空文档/地面块定义沿T05约定显式写出。再测accepted丢确认→逻辑同进程重建→按原ID查询；旧view/mode/authority各自拒绝；原生checkpoint失败无编辑；work A迟到结果不改B；两次相同对象赋值仍因messageSeq触发两条消息。
- [ ] 真机序列分别记录：context丢失、场景dispose/重挂、Activity方向重建、同宿主逻辑重建、后台/前台、adb强杀宿主。记录实际hostPid/session/epoch、两作品rev/历史cursor及是否从disk恢复。采用T01实际adb路径/包ID，不在文档伪造可直接执行的固定包名。强杀后历史为空，同进程重建历史保留，才可标两类恢复通过。
- [ ] 跑相关纯测试及原生序列，提交`feat: isolate bridge epochs and process recovery`。

**交付/验收：** 可审阅故障序列与原生证据；低频全量最多300块开销留T14测量。**失败：** pending时累积第二编辑、迟到结果串档、历史写盘、租约只在JS检查而原生接受旧写，均阻断G1。

### T07：本地Three.js资产、实例化身份与显式资源寿命

**依赖：** T02、T03。**估计：** 2–4人日。

**Files：** 创建`src/adapters/render/scene.ts`、`src/adapters/render/instances.ts`、`src/adapters/render/camera.ts`、`tests/contracts/instances.test.mjs`；修改`src/adapters/render/entry.ts`、`scripts/build-render.mjs`及`src/static/render/manifest.json`。

- [ ] **先锁定本任务失败测试：** 按本任务下文的代码和数据表创建A/B/C删除中项、补洞映射及资源寿命反例，运行`npm run test:rules -- tests/contracts/instances.test.mjs`；预期缺模块/缺行为而失败并保留输出，再逐个函数实现。下文同命令复跑须全部通过；不能跳过首次失败证据。

- [ ] 冻结渲染入口和实例映射接口；没有权威写接口：

```ts
export interface SceneView {
  prepare(canvas: HTMLCanvasElement): Promise<void>;
  activate(document:WorkDocument,prefs:ResumePrefs):void;
  replace(document:WorkDocument):void;
  suspend():void;
  dispose():void;
}
export interface InstanceSlots {
  put(block:BlockRecord):number;
  remove(blockId:string):void;
  blockIdAt(typeId:string,slot:number):string|null;
}
```

- [ ] 按12类型共享逻辑主体几何/材质，使用InstancedMesh实例颜色；`blockId→{typeId,slot}`与`typeId/slot→blockId`双映射。删除以末项补洞并更新被搬块双向映射；改矩阵/颜色设置needsUpdate，增删/移动后更新必要包围球/盒。普通轮廓、原位轮廓、候选、接触环/支点独立少量对象，不混入权威实例。
- [ ] 在`instances.test.mjs`以可注入mesh port断言：放A/B/C→删B→slot1返回C→再移C仍更新C；type改变不允许绕过命令；拾取instanceId经映射还原稳定ID。运行`npm run test:rules -- tests/contracts/instances.test.mjs`；若实现依赖Three，将映射纯类从mesh调用隔离并将`instances.ts`加入严格编译include，fake只记录矩阵/包围体更新调用。
- [ ] 资源prepare/activate/suspend/dispose每个阶段幂等；dispose取消rAF/监听器、释放几何材质纹理，重建不依赖renderjs销毁钩子。context恢复从逻辑权威全量重建，绝不从最后预览恢复。测试连续prepare/activate/dispose10次只有一个循环/一组监听器，GPU资源计数回到基线。
- [ ] 扩展render构建生成`manifest.json`字段`protocolVersion/catalogVersion/rulesHash/sourceRevision/artifactSha256`，两侧开场核对不一致即拒绝激活；产物只由脚本生成，不手改。运行`npm run build:render`、实例测试及离线原生包；检查APK没有远端脚本/字体依赖，提交`feat: render local instanced catalog with stable identities`。

**交付/验收：** 真实APK中普通/高砖/屋顶与目录主体一致，8色可辨，删/移之后拾取仍正确；循环/资源增长在T14持续测。尚不把渲染存在写成60FPS通过。

### T08：最近可见表面、目标层/滞回与呈现候选门控

**依赖：** T04、T07。**估计：** 3–5人日。

**Files：** 创建`src/adapters/render/picking.ts`、`src/adapters/render/candidates.ts`、`tests/contracts/candidates.test.mjs`；修改`src/adapters/render/scene.ts`及`src/ports/protocol.ts`。

- [ ] **先锁定本任务失败测试：** 按本任务下文的代码和数据表创建canRelease四断言、可见遮挡和滞回反例，运行`npm run test:rules -- tests/contracts/candidates.test.mjs`；预期缺模块/缺行为而失败并保留输出，再逐个函数实现。下文同命令复跑须全部通过；不能跳过首次失败证据。

- [ ] 定义纯候选数据，屏幕逻辑单位和世界格分开：

```ts
export type ScreenPoint = Readonly<{x:number;y:number}>;
export type SurfaceHit = Readonly<{
  surfaceId:string; kind:'ground'|'top'|'side'|'slope'|'origin';
  blockId:string|null; world:Vec3; level:number; visible:boolean;
}>;
export type CandidateToken = Readonly<{
  candidateId:string; workId:string; workRev:number; viewEpoch:number; modeEpoch:number;
  cameraEpoch:number; layoutEpoch:number; surfaceId:string; level:number;
  after:BlockRecord; contacts:readonly Vec3[]; status:'valid'|'noop'|'invalid';
}>;
// resolveCandidate({document,material,hits,q,epochs,previous,excludeBlockId?}):CandidateToken|null
// canRelease(current:CandidateToken|null,lastPresented:CandidateToken|null,pInScene:boolean,qInScene:boolean):boolean
```

- [ ] picking取最近可见实体，侧/斜面仍阻挡，不先过滤它们；预览/标记不参与拾取，原位轮廓只在移动且未被遮挡时可返回origin。用主体代理和面类别，不把屋顶AABB顶当可连接表面。
- [ ] 仅从最近ground/top的可见连接区域枚举邻近格/材料底接点反推锚点，Rules筛选后按屏幕距离与`x,y,z,quarter`固定顺序排序。获取≤32、原表面/层保留≤48逻辑单位；明确进入另一表面立即切层，旧候选不压新表面。超过48、目标不再可见、p/q入UI、取消或相机/布局/模式变化清锁。
- [ ] `lastPresentedToken`只在本帧真实调用renderer.render后赋为该帧candidate；release立即重算终点token，所有身份/修订/epochs/surface/after/contacts相等且valid/noop才可提交。新增after.blockId在手势开始只分配一次；candidateId由该操作及稳定token字段确定生成，不含时间/随机新ID，保证同候选重算可相等。render回调仅是呈现门控近似，快速点按须真机观察；不用它替代系统帧证据。
- [ ] 写以下纯测试并运行`npm run test:rules -- tests/contracts/candidates.test.mjs`确认失败→通过：

```js
test('终点新候选未呈现不得释放提交', () => {
  assert.equal(canRelease(tokenB,tokenA,true,true),false);
  assert.equal(canRelease(tokenA,null,true,true),false);
  assert.equal(canRelease(tokenA,tokenA,false,true),false);
  assert.equal(canRelease(tokenA,tokenA,true,true),true);
});
```

测试文件显式构造`tokenA`为T04地面块+完整epochs，`tokenB`仅after.x/candidateId改变；额外断言同after但workRev变也失败、最近slope后隐藏top无候选、原层距离40保留/49释放、新top立即换层、origin返回noop且不为移动提供自顶支撑。
- [ ] 原生包展示一个整块预览、接触格/连接环、独立支点方框、目标层引线和无效叉；确认提示不偏移实际落点。提交`feat: gate placement on visible presented candidates`。

**交付/验收：** 预览/提交同候选、遮挡不穿透、固定支点可见。**失败：** 松手时自动换更合法位置、跨层旧锁优先、无呈现快速点按提交均硬故障。

### T09：点放、辅助拖放、显式移动、统一取消和相机模式

**依赖：** T06、T08。**估计：** 3–5人日。

**Files：** 创建`src/adapters/render/input.ts`、`tests/contracts/input.test.mjs`；修改`src/adapters/render/camera.ts`、`src/adapters/uni/SceneHost.vue`。

- [ ] **先锁定本任务失败测试：** 按本任务下文的代码和数据表创建残留触点取消及0/1提交事件表，运行`npm run test:rules -- tests/contracts/input.test.mjs`；预期缺模块/缺行为而失败并保留输出，再逐个函数实现。下文同命令复跑须全部通过；不能跳过首次失败证据。

- [ ] 定义状态和事件，`reduceInput(state,event)`为纯转换返回`{state,effects}`，effects只允许`Preview/Cancel/Submit/Select/Camera/Mode`，Submit交给Works桥：

```ts
export type InputMode = 'MaterialReady'|'PointPreview'|'TrayPending'|'TrayScroll'|'MaterialDrag'|
  'EditIdle'|'Selected'|'MoveReady'|'MovePreview'|'Observe'|'PendingCommit'|'WaitAllPointersUp';
export type CancelReason = 'SecondPointer'|'PointerCancel'|'LostCapture'|'Tool'|'Material'|'Mode'|
  'Work'|'Back'|'Background'|'Layout'|'Camera';
export type PointerEventData = Readonly<{pointerId:number;p:ScreenPoint;inScene:boolean;inTray:boolean;time:number}>;
// InputState包含mode、activePointerIds、gesture(operationId/epochs/startRev/originalBlock)、lastPresented、previousBuildMode。
// 事件使用Down/Move/Up/Presented/Cancel/CommitResult；Cancel携带上述reason，Up绝不由Cancel模拟。
```

- [ ] 默认点放：首个场景down只预览，q=p；move更新候选；up只经canRelease发一次Submit→PendingCommit。未呈现/无效/释放UI取消，保留材料；重复Up、兼容click、动画结束无Submit。commit accepted才成功反馈；noop取消反馈并回原选择。
- [ ] 托盘首次位移≥8时只判一次：沿滚轴≥朝场景位移→TrayScroll，否则MaterialDrag。滚动离开托盘也不变拖放；拖放出托盘后固定q=p+(0,-48)，画引线，p/q任一不在场景不得提交。点选托盘只更新材料。
- [ ] Selected只能显式“拿起/移动”进入MoveReady，引用originalBlock且不删权威块；move q=p、属性固定、Rules排除自己；origin候选noop先识别。无效up/Cancel保留原位并回Selected，不隐式继续拿起；普通点旧块不拖动。
- [ ] 统一取消先清gesture/candidate/layer/资格，再进入WaitAllPointersUp；所有残留pointerIds抬起前忽略新down。CancelReason中每项各一个测试；PendingCommit已发送的编辑由协议结清，不能Cancel抹掉已接受命令。工具提高modeEpoch后再做撤销/改色/旋转/拆除。
- [ ] Observe单指环绕、双指缩放/平移；搭建空白拖不转镜头，第二指取消预览。相机目标/俯仰/距离受场地约束，禁止地底/无限远；按钮左右45°、拉近/远、回小岛，先取消预览，不清作品/历史。返回搭建恢复进入前待放或选择状态，不恢复候选/拿起事务。
- [ ] 用可控事件序列测试`npm run test:rules -- tests/contracts/input.test.mjs`，核心例子：

```js
// drive(events, initialMode)在此测试文件中循环reduceInput并收集effects；state初值由createInputState(mode)提供。
test('取消后的剩余触点不能复活已取消移动', () => {
  const out = drive([
    down(1), down(2), up(2), move(1), up(1)
  ],'MoveReady');
  assert.equal(out.effects.filter(e=>e.kind==='Submit').length,0);
  assert.equal(out.state.mode,'Selected');
});
```

在该测试文件定义`down/move/up`返回完整事件数据（场景点100/100、pointerId、time递增）；`drive`附加一个Presented合法token只用于正常路径。再测down/up无Presented→0提交、Presented后正常up→1、末点不同→0、拖p在UI而q在场景→0、托盘scroll锁后离开→0、PendingCommit第二次down→0、相机按钮先Cancel后Camera。
- [ ] 真机覆盖快速轻点、长按滑动、两指、系统返回、来电/前后台、四方向重排、手指跨UI边界及满300移动；提交`feat: implement cancellable placement and camera modes`。

**交付/验收：** 主/辅助路径同一规则和候选门控，取消无修订/历史/成功音效；任何系统误放归硬故障，不归儿童误操作。

### T10：私有双代可靠提交、格式校验和故障注入

**依赖：** T02、T04、T06。**估计：** 4–7人日。

**Files：** 创建`src/ports/repository.ts`、`src/adapters/storage/codec.ts`、`src/adapters/storage/migration.ts`、`src/adapters/storage/repository.ts`、`tests/contracts/storage.test.mjs`、`tests/contracts/migration.test.mjs`、`docs/validation/storage-cases.md`；修改UTS两个契约/Android文件。

- [ ] **先锁定本任务失败测试：** 按本任务下文的代码和数据表创建替换失败、较新格式保护及坏档/迁移反例，运行`npm run test:rules -- tests/contracts/storage.test.mjs tests/contracts/migration.test.mjs`；预期缺模块/缺行为而失败并保留输出，再逐个函数实现。下文同命令复跑须全部通过；不能跳过首次失败证据。

- [ ] 定义正式磁盘协议，历史/触点/候选绝不能进入payload：

```ts
export type SaveSnapshot = Readonly<{document:WorkDocument;resumePrefs:ResumePrefs;prefsSeq:number}>;
export type Generation = Readonly<{
  schemaVersion:number;catalogVersion:number;workId:string;storageSeq:number;workRev:number;prefsSeq:number;
  payload:SaveSnapshot;checksum:string;
}>;
export type CommitReceipt = Readonly<{workId:string;saveId:string;processSessionId:string;authorityEpoch:number;storageSeq:number;workRev:number;prefsSeq:number}>;
export type LoadResult =
  | {status:'ok'|'fallback';generation:Generation}
  | {status:'newer'|'corrupt'|'deleted'|'missing'|'delete-marker-error';workId:string};
export interface Repository {
  load(workId:string):Promise<LoadResult>;
  commit(lease:Lease,snapshot:SaveSnapshot,saveId:string):Promise<CommitReceipt>;
  delete(lease:Lease,workId:string,requestId:string):Promise<void>;
  list():Promise<readonly {workId:string;status:LoadResult['status'];name:string}[]>;
}
```

- [ ] `codec.ts`按固定字段和递归key排序确定JSON序列化，UTF-8字节SHA256覆盖除checksum外所有元信息/payload，非有限数拒绝。定义`HashPort.sha256(bytes:Uint8Array):Promise<string>`为注入接口，测试用Node crypto，Android用已取证原生摘要能力，不能假设逻辑运行时有浏览器crypto.subtle。校验外层workId/rev/prefsSeq和payload一致、schema/catalog/anchor规范、T04语义。加载先查删除标记，再两代，最高有效storageSeq获选；遇完整可辨识较新格式/目录保护原数据，不能回旧代自动覆盖。
- [ ] 原生作品锁执行：核租约/未删→拒绝任一workRev/prefsSeq倒退→分配storageSeq→同目录pending全新临时文件→写完close/sync→读回字节及语义校验→替换较旧/无效槽→必要目录同步→确认新代可读→返回receipt。全程保留最新好代；首次创建两槽皆不存在也走同协议。缓存更新不参与可靠提交成功定义。
- [ ] 两代都坏保留字节和占位；一代坏回退且提示；临时文件不能变正式恢复源。`migration.ts`创建`migrateGeneration(oldBytes,fromVersion)`，支持明确的v0测试格式`{id,name,blocks:[{id,shape,color,anchor:[x,y,z],quarter}]}`→v1稳定字段，先保留原bytes，再验证新候选并可靠提交；高于1返回newer，迁移失败不写原槽，不能按包围盒重算锚点。
- [ ] 扩展fake文件port注入`create/write/close/fsync/readback/replace/dirsync/receipt/cache`每阶段失败。对首写和已有好代各执行，运行`npm run test:rules -- tests/contracts/storage.test.mjs tests/contracts/migration.test.mjs`，先失败后通过。固定反例：

```js
test('替换失败保留唯一好代且无保存成功凭据', async () => {
  const disk = makeFileHarness({a:validGen7,b:null});
  disk.failAt('replace');
  await assert.rejects(disk.repo.commit(lease,newSnapshot,'save-8'));
  assert.deepEqual((await disk.repo.load('w')).generation,validGen7);
  assert.equal(disk.receipts.length,0);
});
```

`makeFileHarness`在`tests/helpers/fakes.mjs`增加按阶段存byte数组/日志的内存盘，`validGen7`由codec对T05空文档rev7/prefs2生成，`newSnapshot`为rev8/prefs2。再测最新坏回storage6、两坏保留占位、schema99保护即使旧代有效、重复ID/悬空/屋顶穿模分别、prefs递增但rev不变能写、几何或偏好任一回退拒绝、cache失败receipt仍有效、空间不足保留好代。
- [ ] 在真实APK按同阶段注入及进程中断取证；`fsync/replace/dirsync`失败若无法实机触发，必须至少经原生可注入接口模拟并明确记录，突然断电耐受不能由强杀等同推断。故障钩子只测试包启用。提交`feat: commit validated private dual generations`。

**交付/验收：** 双代读写/校验/保护迁移可复现，可靠回执与文件证据对应。**失败：** 覆盖唯一好代、较新格式被空场景重写、回调当已保存，阻断路线；不承诺强杀/断电最后瞬间零丢失。

### T11：自动保存水位、独立偏好、删除竞态与缓存重建

**依赖：** T05、T10。**估计：** 3–5人日。

**Files：** 创建`src/application/autosave.ts`、`src/application/library.ts`、`tests/contracts/autosave.test.mjs`、`tests/contracts/deletion.test.mjs`、`tests/contracts/library.test.mjs`；修改`src/application/works.ts`、`src/application/lifecycle.ts`及UTS Android队列。

- [ ] **先锁定本任务失败测试：** 按本任务下文的代码和数据表创建prefs-only水位及删除竞态事件表，运行`npm run test:rules -- tests/contracts/autosave.test.mjs tests/contracts/deletion.test.mjs tests/contracts/library.test.mjs`；预期缺模块/缺行为而失败并保留输出，再逐个函数实现。下文同命令复跑须全部通过；不能跳过首次失败证据。

- [ ] 定义`Autosave`类，构造注入`{works,repository,session,clock}`并订阅Works事件；公开`flush(workId):Promise<void>`、`retry(workId):Promise<void>`、`status(workId):'saving'|'saved'|'unsaved'`和`dispose():void`。每作品SaveState为`{pendingSince,lastRequestedAt,inFlight,queuedSnapshot,savedWorkRev,savedPrefsSeq,status:'saving'|'saved'|'unsaved'}`。合法编辑去抖500ms，持续编辑最长1s请求一次最新状态；偏好结束后独立节流（初值500ms），prefsSeq递增不入历史。每次保存从当前Works原子采集document+resumePrefs+prefsSeq，不接受UI旧几何快照。
- [ ] 同作品仅一个inFlight，新请求合并为最新不可变快照；不同作品公平轮转。receipt核对work/session/lease，更新保存水位；只有`receipt.workRev>=current.workRev && receipt.prefsSeq>=current.prefsSeq`才已保存。排队、checkpoint、旧receipt、缩略图完成均不能标已保存。失败保留内存/好代→unsaved，可重试；返回/切作品/后台先Cancel再立即请求最新保存。
- [ ] `Library`类注入Works/Autosave/Repository及lease，公开`list()`、`create()`、`open(workId)`、`deleteConfirmed(workId,requestId)`；create生成新UUID/默认名/空文档与默认偏好，可靠提交初始代后Works.open，不生成编辑历史。删除前只出确认，不改卡；确认进入与save/checkpoint共用原生作品锁，禁止新save并结清/废弃旧写，可靠提交`deleted.marker`为线性化点，再清本作品checkpoint/history/pending/result。迟到保存/缩略图不得复活；ID不复用。删除失败解除临时阻止并保留卡/历史/队列；取消不发请求。
- [ ] 删除标记含workId/requestId/deleteSeq/checksum，坏/不可读标记禁止自动恢复旧代；回收先删两代/pending/cache，最后删标记/空目录。list从正式作品目录扫描重建索引，缩略图键`workId-workRev`，损坏显示通用卡；`newer/corrupt/delete-marker-error`保留异常占位而不是消失或修为空。
- [ ] 复跑精确时钟/队列测试，执行`npm run test:rules -- tests/contracts/autosave.test.mjs tests/contracts/deletion.test.mjs tests/contracts/library.test.mjs`预期通过。fake clock异步`advance(ms)`按时间顺序触发并等待被启动的调度微任务，fake repo支持手动resolve/拒绝当前write：

```js
test('prefs-only仍保存且旧回执不能盖住新水位', async () => {
  const h = await makeSaveHarness({workRev:8,prefsSeq:2});
  await h.updatePrefs({mode:'observe'}); // prefsSeq=3, workRev仍8
  await h.clock.advance(500);
  assert.equal(h.repo.calls[0].snapshot.prefsSeq,3);
  await h.updatePrefs({mode:'edit'}); // prefsSeq=4
  await h.repo.resolveNext({workRev:8,prefsSeq:3});
  assert.notEqual(h.status('w'),'saved');
});
```

在helpers创建`makeSaveHarness`装配真实Works/Autosave与Clock/Repository端口，不直接改真实state；`updatePrefs`内部走Works契约。额外测试连续编辑1s最迟有请求、A保存中切B迟到回执不改B、delete撞write/receipt/thumbnail各序列、delete失败保留历史、坏标记不复活、两坏占位、索引坏重建、满盘离开提示且重试后水位正确。
- [ ] 真机至少两作品切换/后台/删除/强杀矩阵，加“保存中/已保存/暂未保存”和未保存离开重试/确认离开界面证据；正常提交到可靠receipt≤2s目标在T14测量。提交`feat: coordinate save watermarks and deletion isolation`。

**交付/验收：** 每条保存提示可回查可靠凭据，删除取消/失败不清历史且不影响另一作品；不新增回收站/云恢复。

### T12：作品列表、持续模式/上下文、四布局与最小可观察版本

**依赖：** T09、T11。**估计：** 3–5人日。**目标：** 形成供真机/儿童验证的代表性交互闭环，不先完成全部美术。

**Files：** 修改`src/pages/index/index.vue`、`src/App.vue`、`src/main.ts`、`src/pages.json`；创建`src/features/library/WorkList.vue`、`src/features/editor/EditorPanel.vue`、`src/features/editor/ui-state.ts`、`src/features/editor/layout.ts`、`src/features/settings/SettingsPanel.vue`、`src/features/feedback/feedback.ts`、`tests/contracts/ui-state.test.mjs`、`tests/contracts/layout.test.mjs`。将两个纯界面状态文件加入`tsconfig.rules.json`的include。

- [ ] **先锁定本任务失败测试：** 按本任务下文的代码和数据表创建持续模式及四布局/安全区反例，运行`npm run test:rules -- tests/contracts/ui-state.test.mjs tests/contracts/layout.test.mjs`；预期缺模块/缺行为而失败并保留输出，再逐个函数实现。下文同命令复跑须全部通过；不能跳过首次失败证据。

- [ ] 根页面壳维持一个场景组件或显式prepare/suspend，不依赖它常驻保证历史。WorkList只发`Create/Open/RequestDelete/ConfirmDelete/CancelDelete`；新建生成新UUID及单调默认作品名、提交初始空作品和偏好后进入；Continue调用Works.open；删除卡只在Repository成功后移除。索引/缩略图异常显示可重建通用卡/异常占位。
- [ ] 固定UI意图与状态，UI不能传入完整新blocks数组：

```ts
export type UiIntent =
 | {kind:'PickMaterial';typeId:string;colorId:string;rotationQuarterTurns:Quarter}
 | {kind:'EnterEdit'} | {kind:'EnterObserve'} | {kind:'ReturnBuild'}
 | {kind:'Select';blockId:string} | {kind:'MoveSelected'}
 | {kind:'RecolorSelected';colorId:string} | {kind:'RotateSelected'}
 | {kind:'RemoveSelected'} | {kind:'Undo'} | {kind:'Redo'} | {kind:'Cancel'};
export type LayoutKind = 'tablet-landscape'|'tablet-portrait'|'phone-landscape'|'phone-portrait';
export type Insets = Readonly<{top:number;right:number;bottom:number;left:number}>;
// chooseLayout(width:number,height:number,insets:Insets) -> {kind,sceneRect,trayAxis,itemsPerPage,minTarget:48,gap:8}
```

- [ ] `ui-state.ts`持续展示材料形/色/quarter和“放积木/改积木/看一看”；EnterEdit是收起待放唯一入口；Selected集中改色/转块/拿起/拆除，MoveSelected显示原块缩略图/原位轮廓/Cancel，禁用不适用工具。undo/redo禁用仍显示含义。观察退出恢复previousBuildMode，不恢复candidate。
- [ ] `layout.ts`先扣安全区，用短边≥600逻辑单位作为初始平板断点（待设备复核），横屏托盘侧边、竖屏底部；手机分页减少可见材料数量，不缩按钮。布局目标为48×48及gap8，CSS像素/uni显示单位映射通过坐标适配器集中标定，不直接以设备物理像素计算。伙伴/提示pointer-events不抢场景；重排先Cancel，再更新layoutEpoch/投影，保存模式/选中ID/相机/托盘和所有历史。
- [ ] Settings包含声音与减弱动效，静音不影响完整视觉，默认不震动；`feedback.ts`只订阅新的accepted operationId，去重，noop/取消/rejected不播放“成功”。先用简单获授权本地短音或无声音的占位视觉验证事件链，正式素材留T16，不能远端加载。
- [ ] 先写测试并运行`npm run test:rules -- tests/contracts/ui-state.test.mjs tests/contracts/layout.test.mjs`：待放点击旧块仅放置路径，EnterEdit后才Select；MoveSelected→Cancel保持选择/原位；变布局不改变document/history；1280×800/800×1280/390×844/844×390扣不同insets后分别命中四kind，所有主要控件尺寸≥48、不进安全区、手机分页；同accepted事件重复送仅一次反馈。
- [ ] 在技术验证APK实际完成：新建A/B、各至少5块、A撤销后切B新增再回A重做、满300移动/取消、四布局、保存/重启继续、删B不影响A；记录G1用例结果。至少渲染普通/高砖/斜坡代表资产，12种目录仍全部参与规则，不要求本阶段完整美术。提交`feat: compose accessible work library and editor shell`。

**交付/验收：** 无必须完成的形状/教学/广告/联网等待，短示意可跳过只教点放；最小版本能承担产品§11.2全部技术验证操作。G1须T04–T12领域/协议/存储/输入及原生用例共同通过，UI能打开不等于G1。

### T13：测试构建配置、本地采样与固定100/300/500场景

**依赖：** T07、T10；完整交互采样待T12。**估计：** 3–5人日。

**Files：** 创建`src/config/build.ts`、`src/diagnostics/sampler.ts`、`scripts/fixtures.mjs`、`scripts/report.mjs`、`test-fixtures/scene-100.json`、`test-fixtures/scene-300.json`、`test-fixtures/scene-500.json`、`test-fixtures/manifest.json`、`tests/contracts/build-config.test.mjs`、`tests/contracts/sampling.test.mjs`、`docs/validation/device-matrix.csv`、`docs/validation/performance-protocol.md`；修改`package.json`、`src/manifest.json`的测试构建装配。真实run数据后续写`docs/validation/runs/`，不能创建虚假测量行。

- [ ] **先锁定本任务失败测试：** 按本任务下文的代码和数据表创建三配置隔离及16/60ms帧样例，运行`npm run test:rules -- tests/contracts/build-config.test.mjs tests/contracts/sampling.test.mjs`；预期缺模块/缺行为而失败并保留输出，再逐个函数实现。下文同命令复跑须全部通过；不能跳过首次失败证据。

- [ ] 冻结构建配置，正式与采样300同玩法，500只压力；applicationId基值由T01所有者确立，本步骤依据该值生成不同包ID，源码不写签名材料：

```ts
export type BuildFlavor = 'production'|'diagnostics'|'stress';
export function buildConfig(flavor:BuildFlavor) {
  return {
    flavor, capacity:flavor==='stress'?500:300,
    storageNamespace:`block-island-${flavor}`,
    applicationIdSuffix:flavor==='production'?'':`.${flavor}`,
    diagnostics:flavor!=='production', faultInjection:flavor!=='production'
  } as const;
}
export type Sample = Readonly<{
  runId:string;phase:'stable'|'transition';monotonicMs:number;
  presentedFrameMs?:number;inputFeedbackMs?:number;commitAckMs?:number;durableSaveMs?:number;
  source:'system-present'|'app-event'|'raf-helper';operationId?:string;
}>;
```

- [ ] 采样不在帧循环序列化全作品；本地环形数值缓冲定时批量写出，不联网。记录input事件→首个预览/选中响应、release→accepted确认、accepted→可靠receipt，保留时钟域及系统对齐方法。系统呈现帧取实际APK/系统工具，rAF数据source单列；T01/T14确认系统工具能否识别新渲染帧，不能把屏幕重复帧算成功。
- [ ] `scripts/fixtures.mjs`在纯编译成功后导入目录/校验器，以8×8个4×4格槽、逐槽累计高度确定性生成。普通尺寸最大2×4，高砖最高2；每槽最多8层，即使全高砖也不越16。第0槽第二块改为quarter1的1×4、锚x加3，落在2×2底座的部分顶面，形成悬挑；第三块改屋顶。其余按目录循环，颜色按index%8，保留无重力允许的局部失支撑语义，不做连通地面校验。固定算法核心为：

```js
const heights = Array(64).fill(0);
const blocks = Array.from({length:count}, (_,i) => {
  const slot = i%64, level = Math.floor(i/64);
  const override = slot===0 ? ['brick-2x2','brick-1x4','roof-2x2'][level] : undefined;
  const shape = CATALOG.find(s=>s.typeId===(override ?? CATALOG[i%12].typeId));
  const quarter = slot===0 && level===1 ? 1 : 0;
  const block = {blockId:`00000000-0000-4000-8000-${String(i+1).padStart(12,'0')}`,
    typeId:shape.typeId,colorId:COLORS[i%8].colorId,
    x:(slot%8)*4+(quarter===1?3:0),y:heights[slot],z:Math.floor(slot/8)*4,
    rotationQuarterTurns:quarter};
  heights[slot] += shape.size[1];
  return block;
});
```

`CATALOG`/`COLORS`均为T03稳定有序数组，COLORS元素含colorId/srgb。把blocks放入完整WorkDocument，100/300使用capacity300、500使用500，`validateDocument(document,capacity)`非valid即脚本失败。源码seed/算法版本固定为`rack-v1`，输出固化，不运行时重新随机生成。
- [ ] 为样本专设至少一段密集堆叠、悬挑和屋顶凸体邻接，显式记录各count形状/颜色直方图、总数、最大高度、SHA256与生成版本。普通/高砖/屋顶及8色缺一即fixture生成失败。满300移位场景留合法空槽，新增先拆再加不绕容量。相同文件所有设备复用。
- [ ] 新增脚本`"fixtures":"node scripts/fixtures.mjs"`、`"report:perf":"node scripts/report.mjs"`，仅创建后执行。`report.mjs <run-directory>`读取实际CSV/JSON、按run/count/quality/orientation/phase分组；p分位用排序后的`ceil(p*n)-1`，输出有效稳定60s窗及全程p50/p95/p99/平均有效FPS/输入p95/确认p95/保存延迟/长帧时刻，不跨设备冲抵、不丢异常行，无system-present数据则工程帧结论`incomplete`。
- [ ] 先写采样/配置测试，运行`npm run test:rules -- tests/contracts/build-config.test.mjs tests/contracts/sampling.test.mjs`。单元统计输入帧间隔`[16,16,16,60]`应报告一次长帧、p95=60，但因不足60s只能incomplete；用完整15min时序夹入一次60ms测试待闭环、夹入两次测试重复失败；仅raf-helper即incomplete；transition单列但不得把普通交互长帧改phase剔除。配置断言三namespace/包后缀不同、只有stress capacity500、production诊断和注入关闭。
- [ ] 执行已创建的`npm run fixtures`，复核100/300/500校验和、隔离导入（500拒入production）、8色/形状分布；测采样开启/关闭开销并记方法。提交`test: add isolated fixtures and local performance evidence`。

**交付/验收：** 可审计样本/配置/采样方法，报告无实际数据时明确未执行；压力包不能出现在正式作品列表，不以500通过替代300正式配置。

### T14：两品牌中端平板持续性能、故障复测和工程路线关口

**依赖：** T12、T13。**估计：** 4–7人日+设备等待。**Files：** 填写`docs/validation/device-matrix.csv`，创建`docs/validation/runs/<runId>/conditions.json`、`samples.csv`、`transitions.csv`、`anomalies.md`、`summary.json`及`docs/validation/engineering-decision.md`；优化时只修改由证据定位的责任文件，保留旧run。

- [ ] 准备至少两台不同品牌的实际中端安卓平板，按SoC/内存分档，不按品牌推断性能；另取至少一台手机做操作/四布局。设备表字段固定`deviceId,brand,model,soc,ram,android,webview,refreshHz,resolution`。每run条件另记APK/source哈希、build flavor、工具版本、quality/renderScale、orientation、亮度、电量/充电、后台负载、室温、热来源/起止温度或不可得、冷却方法。
- [ ] 每台先完整300，再100，500压力单列；count/方向/质量档各持续15分钟，默认60Hz或明记实际模式；同条件至少两轮，轮间记录冷却和初始热状态。早/中/末各保留≥60s连续操作可比样本，并报告全部连续交互。循环覆盖点放/拖放、层边缘、转块/改色、满额移动/取消、拆/撤销/重做、镜头及方向切换；方向/前后台过渡单列且保留恢复时长，不混稳定窗。
- [ ] 对每个有效60s窗同时判定：有效新帧平均≥59FPS、p95≤18ms、p99≤33.3ms、输入首反馈p95≤100ms；确认往返新增目标p95≤100ms单列，可靠保存正常≤2s；方向重排≤1s、前台≤2s为过渡目标。保留内存/热趋势，末段持续退化或资源增长须定位。若无法取得真实新呈现帧，帧结论未完成，不能以rAF签通过。
- [ ] 按产品§12.3执行异常闭环：取消误提交/串档/重复编辑/丢已保存修订/崩溃假死任一次硬故障阻断版本；同轮≥2次>50ms或跨轮同操作复现长帧、指标不达或热退化→该窗/轮失败；单轮仅一次>50ms且其余达标→待闭环，记录解释后同条件至少两轮完整15分钟无复发才可闭环，原异常保留。
- [ ] 先定位逻辑/桥序列化/原生checkpoint/CPU/GPU/质量/热，修复后复跑原用例及完整同条件轮次。不减300、不改规则/清历史换通过；500失败只报告压力余量。采样开销单独测量并解释，不能静默关闭不利测点。
- [ ] 编写工程结论表：每设备/方向/count/quality的硬故障、稳定窗、持续轮次、异常链、最终状态，未测机型不外推。至少两品牌中端平板均有合格100/300证据、生命周期与存储无未闭环硬故障才G2；手机操作另列，不自动宣称手机60FPS。
- [ ] 若优化/复测后持续失败或无法可靠满足输入/历史/存储契约，停止扩大当前路线并提交框架退出证据；候选Godot先测Android导出/同300场景与同契约，不双实现、不因孤立一帧立即换框架。保存技术无关格式/规则输入输出样本；具体切换另经用户确认。提交`test: document device evidence and engineering route decision`。

**交付/验收：** G2是逐设备证据结论，不能写成儿童体验已通过。设备不足或采样无法证明真实帧时结论“未完成”，不作路线成功/失败的猜测。

### T15：监护人在场的匿名儿童任务观察与单列结论

**依赖：** T12、T14；观察包已排除硬故障，资源由协调者/所有者安排。**估计：** 2–4人日+参与者等待。**Files：** 创建`docs/validation/child-protocol.md`、`docs/validation/child-observations.csv`、`docs/validation/child-decision.md`；若迭代，明确修改T08/T09/T12责任文件并建立新版本/新一轮记录。

- [ ] 写统一邀请/提示和停止规则：监护人事先知情在场、儿童自愿随时停，无计时评分/奖励；记录匿名样本编号、包哈希、设备/方向，不采姓名/联系/画像/音视频，不上传。建议每轮5–8名，至少5名实际核心任务有效观察；退出/未观察列缺失，资源不足即证据未完成。
- [ ] 逐人按统一邀请执行五个终点：选材料默认点放第一块；自由连续至少5块；各一次撤销与选中→拿起→合法重放；固定遮挡示例看一看/镜头后回搭建放块；返回列表找回原作并同进程继续一次撤销/重做。只允许产品本身可跳过短示意，成人不先演示成功；求助/明显卡住时最多一次预定短提示“看看现在亮着的是积木还是小眼睛”，不指具体位置。
- [ ] CSV列`roundId,sampleId,buildHash,deviceId,orientation,task,outcome,misplacements,modeConfusions,helpRequests,prompts,adultOperations,stopReason,notes`；outcome只取`independent/one-prompt/adult-or-failed/missing`。记录无效正常拒绝与系统误提交区别；拖放自愿另列，不会拖放不使已达点放主路径失败。
- [ ] 逐核心任务判门槛：n≥5、至少n-1独立，其余最多一次提示后完成、无因UI需代操作/失败；同类误放/模式困惑≥2儿童则阻断儿童通过并迭代。若取消误提交/丢原块/重复提交/丢档/崩溃立刻停止此版本观察，先修工程硬故障；儿童不适/不愿立即结束其参与。
- [ ] 若未达标，优先修入口/持续模式提示/触点遮挡/候选可读性，重新取首次使用样本并分列已学会者，不用教会后反复成功抹首次困难。与T14工程结论分列；仅证据指向不可修复时延/可靠性才纳入框架判断。
- [ ] `child-decision.md`逐任务列匿名分布、问题/迭代链和G3状态，不声称统计代表性。G2+G3成立才向用户申请完整内容阶段授权，未取得授权前T16/T17保持未执行。提交`test: record supervised child usability gate`。

**交付/验收：** 观察任务、帮助分类、问题和停止规则可复核；无儿童资源不能由成人/跑分替代G3。

### T16：完整首版内容、温暖小岛、反馈与离线许可（条件阶段）

**依赖：** G2、G3通过且明确获得后续完整内容实施授权。**估计：** 4–7人日。**Files：** 创建`src/static/game/island/`、`src/static/game/companion/`、`src/static/game/audio/`中的实际获授权资产、`src/assets/licenses.json`、`tests/contracts/assets.test.mjs`；修改`src/adapters/render/scene.ts`、`src/features/feedback/feedback.ts`、`src/features/settings/SettingsPanel.vue`、`src/features/editor/EditorPanel.vue`、`src/uni.scss`。正式素材精确文件名按许可清单登记，不虚构已有文件。

- [ ] 清点完整12形状/8色均开放；用目录几何制作圆润玩具表现，圆角/凸点不改变碰撞/接点。完成一个小岛、一个小熊和少量固定装饰，装饰不占可搭建格/提供隐形支撑、不发强制任务。替换演示logo，或先取得明确可离线分发许可。
- [ ] `licenses.json`每个条目固定`{path,sha256,author,source,license,redistributionEvidence,modified}`；自己创作注明作者和权利归属，第三方附许可原文/来源。不可确认许可或需远端授权的素材不能进最终包。字体优先系统字体，所有脚本/纹理/音效本地；不从概念HTML搬脚本当实现。
- [ ] 仅新accepted编辑播放轻柔本地音效，落位120–200ms、伙伴反应<1s且连续操作间隙触发；静音无声但保留视觉，reduceMotion关闭非必要弹跳且保留结果/预览/层标记。低质量只减装饰/阴影/渲染分辨率，不减触点/规则精度/轮廓。
- [ ] 写资产/反馈测试：扫描运行入口及CSS/资源清单不得含运行时`http(s)://`/CDN；许可source URL允许仅文档元数据，不能被运行加载。缺license/hash失败；noop/取消/重复accepted无第二音；reduceMotion非必要动画数0且预览存在。运行`npm run test:rules -- tests/contracts/assets.test.mjs`，如果测试直接读资产使用Node fs不纳入TS编译。
- [ ] 完整包四布局手查图标+短标签、色盲不依赖颜色、点放示意可跳过；重新跑T12使用闭环与T14代表性性能，内容变化影响手感时复做T15相应观察。提交`feat: complete licensed offline island content`。

**交付/验收：** 内容完整且玩法范围不扩大，许可未完成项阻断最终分发；性能或儿童关键路径回归失败退回对应关口。

### T17：完整回归、同签名升级保档、权限/备份与签名离线APK

**依赖：** T16及G2/G3在最终包仍有效。**估计：** 3–5人日。**Files：** 修改`src/manifest.json`及T01实际工具链要求的原生Android备份/manifest配置（真实路径先取证并补本计划，不凭空造配置生效）；创建`docs/validation/release.md`及最终run记录。签名材料和APK按所有者安全交付位置存放，私钥不入仓库。

- [ ] 最终功能矩阵逐项执行产品§13：首次新建/继续/删除、12×8材料、默认点放及辅助拖放、完整规则/悬空/旋转、满300移动/原位取消、100历史及跨作品、四布局/重排/同进程前后台/宿主重启、保存/坏档/新格式/删除竞态、声音/减弱动效、离线资产。每项链接精确用例/构建/设备证据，未测不勾通过。
- [ ] 按T01确定的HBuilderX路径及身份/签名流程构建首版签名离线APK，记录versionName/versionCode、实际applicationId、构建号、DCloud/依赖锁/工具链版本、source revision及APK SHA256；先装旧签名测试版本造两作品及偏好，再同签名覆盖升级，核对稳定ID/锚点/两代/偏好/迁移，历史按进程重启为空。升级不得要求先卸载。
- [ ] 用T01取得的Android SDK分析工具对最终APK读取合并manifest，列实际权限及SDK带入项，确认无相册/麦克风/定位/广泛存储/电话/账号等无关运行时请求；必要时调整manifest/模块并重打包。检查最终Android备份规则对私有作品/设置的云备份与设备迁移排除；不同系统规则需要实际API级别分别核验，不把源配置开关当已验证。
- [ ] 无网首次安装后新建/搭建/听音/保存/强杀重启继续/列表与删除全链路，测试中不依赖已预热远端缓存；检测无网络启动等待。正式包与diagnostics/stress同时安装验证包ID和存储隔离，正式UI无故障注入/500入口/采样上传。
- [ ] 最终内容包重跑两品牌中端100/300完整轮次及回归异常闭环，手机四布局可操作性；若最终包变动影响候选/模式或延迟，复做相关儿童关口，工程/儿童结论仍分列。确认无已显示保存修订丢失、串档、重复编辑、取消误提交和崩溃假死。
- [ ] `release.md`列APK真实交付路径/校验值、安装升级步骤、适测设备及未测范围、本地存档卸载/清数据会丢失的事实、无服务端备份、已知问题和G4证据。只有全部阻断项闭环才标可交付；提交`release: verify signed offline APK and upgrade data`，本计划没有推送/PR/部署步骤。

**交付/验收：** 一份真实签名APK及校验值和可追溯交付记录；签名/设备/儿童资源缺失即明确未完成，不以模板复制/静态检查或H5成功替代。

## 4. 产品/架构章节 → 任务 → 验证覆盖矩阵

| 产品章节 | 架构章节 | 任务 | 可区分的验证/关口 |
| --- | --- | --- | --- |
| §1事实与§11路线 | §1–2、§11–12 | T00–T02 | 来源23/导入15/哈希、实际CLI/TS入口、真实UTS/WebGL2离线APK，G0 |
| §2范围/非目标 | §1–3、§15 | T12、T16、T17 | 无登录云服务/任务/广告/回收站；完整离线闭环 |
| §3使用闭环 | §3–4、§8–9 | T05、T11、T12、T17 | 两作品继续最新权威内存，删除成功才清理，重启读好代 |
| §4场地/12形状8色 | §5、§10 | T03、T04、T07、T16 | 稳定目录、四向锚点、边界/高度/300容量、素材/色彩可辨 |
| §5.1碰撞/局部搭接 | §5.3 | T04 | 贴面/体重叠、屋顶AABB交而凸体不交、局部搭接valid |
| §5.2真实候选/层/遮挡 | §6.2–6.3 | T08、T09 | 最近侧/斜面阻挡、32/48滞回新层切换、最后呈现token一致 |
| §5.3固定支点旋转 | §5.2–5.3 | T03、T04、T08 | 1×2四向偏移、不重新锚定、旋转受阻无历史 |
| §5.4悬空/显式移动 | §5、§8 | T04、T05、T09 | 原块不删、满300可移、原位noop先判断、拆后不下落 |
| §6.1点放模式 | §6–7 | T06、T09、T12 | down不提交、无Presented不放、连续材料保留、EnterEdit单入口 |
| §6.2拖放/统一取消 | §6.1 | T09 | 阈值8判一次、q偏移48、p/q入UI拒绝、所有CancelReason/残留触点 |
| §6.3镜头恢复 | §6、§10 | T07、T09、T12 | Observe分离、按钮先取消、遮挡后换视角重新候选、回岛不清历史 |
| §7四布局/保留 | §4、§10 | T06、T09、T12、T14 | 四真实方向、安全区48触点、重排只改投影、同进程保留/新进程无历史 |
| §8职责/高低频 | §3、§7 | T05–T09、T13 | Works单写、纯规则同指纹、低频桥、无每帧全量序列化 |
| §9.1持续作品/偏好 | §4、§9.1 | T05、T06、T10 | 稳定ID/anchor/schema/catalog、checkpoint不写历史到盘 |
| §9.2保存时机/提示 | §9.2 | T10、T11、T14 | 500ms/1s、prefsSeq独立、旧receipt不标已保存、正常可靠落盘≤2s |
| §9.3迁移/坏档 | §9.3 | T04、T10、T11、T17 | 一坏回退、两坏占位、schema99保护、v0迁移保护原bytes、缓存重建 |
| §9.4历史/作品删除 | §8、§9.4 | T05、T06、T11 | 每作品100、精确逆值、跨作品redo隔离、删除保存锁/坏标记不复活 |
| §10资产/短反馈 | §10、§12 | T12、T16 | 许可与本地哈希、accepted唯一反馈、静音/减弱动效完整视觉 |
| §11.2最小验证与完整首版 | §13–14 | T02、T12、T14–T17 | G0/G1/G2/G3分别留证，完整内容需门槛及后续授权 |
| §11.3路线退出 | §14 | T14、T15 | 两品牌中端工程证据、优化同条件复测、儿童单列、切换先评估再确认 |
| §12.1条件/固定样本 | §10、§12–13 | T13、T14 | 100/300/500固定哈希、8色/形状/热/刷新率、压力独立包和存储 |
| §12.2持续指标 | §6.3、§13 | T13、T14、T17 | 每窗59FPS/p95/p99、输入/提交时延、15min早中末及至少两轮 |
| §12.3异常分层 | §13–14 | T13、T14 | 硬故障、重复长帧失败、孤立事件两轮闭环，保留原始失败 |
| §13功能/离线/升级 | §12–13 | T12、T17 | 最终签名无网首装、同签名升级保档、权限/备份/压力隔离，G4 |
| §13.1儿童观察 | §13–14 | T15 | 监护人在场、匿名5–8/有效≥5、n-1独立、同困惑≥2阻断，G3 |
| §14风险/§15事实边界 | §15 | T00、T01、T14、T15、T17 | 未执行与事实分列，不把复制/H5/rAF/成人观察混成通过 |

## 5. 当前事实、外部条件和框架切换触发

| 分类 | 当前结论 | 后续动作/责任边界 |
| --- | --- | --- |
| 事实完成 | 用户指定模板15文件已引入，23源清单/哈希不变，最小身份/权限适配，架构/来源/本计划交付 | 交接时报告git状态和检查；不等于工具链可构建 |
| 计划未执行 | T01–T17的依赖安装/测试脚本/游戏模块/UTS/Three/构建/APK/真机/儿童观察 | 每任务按复选步骤取证，命令创建后才可运行 |
| 预存工作 | 原未跟踪架构已作为正式输入延续，产品规格及LICENSE未修改 | 不重置其他改动，提交仅本次有意范围 |
| 外部条件 | 实际HBuilderX/Android工具链及DCloud身份/签名、两品牌中端平板/手机、监护人与匿名儿童、素材分发许可 | 所有者/协调者安排；缺失时相应关口未完成，不猜测通过 |
| G0退出/暂停触发 | UTS不能可靠调用、宿主同进程历史保留做不到、私有同步替换不可证、实际WebView无WebGL2 | 先定位可修工具链/适配问题，停止内容扩张，提供替代/框架评估请求 |
| G2退出触发 | 优化并同条件复测仍持续不达100/300性能或输入/历史/保存可靠性门槛 | 记录失败证据，评估Godot导出与同输入输出样本，具体切换需用户确认 |
| G3未过 | 模式/误放/入口困惑或核心任务未达标 | 优先交互迭代与新一轮观察；工程跑分不替代儿童结论 |
| 完整内容条件 | G2/G3各自具备证据且后续授权成立 | 才启动T16；本次文档与模板任务没有授予该阶段执行权限 |

## 6. 计划自审与执行交接

本轮自行审阅，不派生代理。已逐段对照产品§1–15及架构§1–16建立上表；检查了满300移动/悬空noop、固定支点、预览呈现门控、所有取消、100历史、跨作品/代次隔离、原生同进程与进程回收差异、可靠双代/偏好水位/删除线性化点及坏标记保护。工程测试与儿童结论、300正式与500压力、复制与构建、检查点与持久化均分开。

路径审阅以真实`src/main.ts`/CLI模板为基线，未生成根`App.vue/main.js/pages`。协议统一`workRev/prefsSeq/storageSeq`、`rotationQuarterTurns`、`processSessionId/authorityEpoch/viewEpoch/modeEpoch`，所有测试helper和新命令均注明创建任务。新增类型/接口先定义再消费；所有外部未知都有取得证据的动作，不用虚构执行结果填补。

计划完成后交给协调者审阅并安排执行；默认不开始T01，不请求本轮执行选择，也不派生其他工作者。执行时可按用户另行选择的技能流程逐任务推进，先G0、后代表性交互、再工程/儿童关口；完整内容及最终签名交付仍为条件阶段。
