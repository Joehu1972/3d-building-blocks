# 渲染资产与实例身份验证记录（T07）

- 记录日期：2026-12-07。
- 分支：`Joehu1972/docs-approved-3d-block`；任务提交：`feat: render local instanced catalog with stable identities`（确切 SHA 以 `git log` 为准）。
- 环境：Node `v24.13.0`、npm `11.6.2`；**HBuilderX 未安装、无 JDK、无连接设备**。Android SDK 位于 `C:\Users\hxy66\AppData\Local\Android\Sdk`，`adb devices` 为空。
- 结论边界：本记录只证明本地构建、纯实例映射测试与 TypeScript 编译有真实输出。**真实 APK 中的 WebGL2、InstancedMesh 渲染、拾取与 8 色可辨性全部未执行**，逐项标“未执行/阻塞”。

## 1. 依赖与构建

- 锁定版本：`three@0.166.1`（`r166`），类型声明 `@types/three@0.166.0`，均写入 `package.json` 与 `package-lock.json`，不使用 CDN。
- 构建命令：

```powershell
npm run build:render
```

输出（本机实测）：

```text
[build-render] src/static/render/block-render.js 478273 bytes
[build-render] src/static/render/manifest.json { ... }
```

- 产物为单个 IIFE 文件 `src/static/render/block-render.js`，由 `scripts/build-render.mjs` 生成，**不手改**。
- 同一源码连续构建两次 SHA-256 相同（`deterministic=True`）。
- 产物内唯一 `http://` 是 `document.createElementNS("http://www.w3.org/1999/xhtml", ...)` 的 XML 命名空间，不是远端脚本/字体依赖；无动态 `import(`。
- `manifest.json` 由脚本生成，字段与实测值：

```json
{
  "protocolVersion": 1,
  "catalogVersion": 1,
  "rulesHash": "054c2aafe7fd9261ea78a5642b10817cc33557675110e32b0c54de03da8fd770",
  "sourceRevision": "7018a14cf990f829c38420c1b449f7d124e6a053b8d143864a592796cc5a91b1",
  "artifactSha256": "beb4e266527f4a5ba8febe34b6bbb66ff3dd733470362d8283e086c83a499d44"
}
```

- `artifactSha256` 与构建后文件哈希一致；`sourceRevision` 是渲染/规则源码内容指纹（排序拼接后 SHA-256），不依赖提交时间或时钟。

## 2. 纯逻辑已执行证据

```powershell
npm run test:rules -- tests/contracts/instances.test.mjs
npm run test:rules
npm run type-check
```

| 项目 | 结果 |
| --- | --- |
| `tests/contracts/instances.test.mjs` | 8/8 通过 |
| 全套 `npm run test:rules` | 74/74 通过（T06 后 66 + T07 新增 8） |
| `npm run type-check` | 退出 0 |

断言覆盖：

1. 放 A/B/C → 删 B → 末项 C 补洞到 slot 1，双向映射与实例矩阵同步更新；删除中项后再移动 C 仍更新 C 的同一 slot。
2. 拾取 `instanceId` 经映射还原稳定 `blockId`，未知实例返回 `null`。
3. 同 `blockId` 改 `typeId` 抛 `TypeChangeRequiresCommand`，不允许绕过编辑命令。
4. `replace` 按权威文档同步：删除缺失项、保留稳定 ID、更新移动/颜色。
5. 实例颜色取目录 sRGB，矩阵/颜色/包围体更新调用被记录。
6. `prepare/activate/suspend/dispose` 幂等；10 轮后 GPU 计数、rAF 循环、监听器均回基线。
7. `dispose` 释放全部类型实例并清空双向映射，可再次 `prepare`。

## 3. 真实 APK / 真机验证（全部未执行）

| # | 检查 | 预期 | 状态 | 阻塞原因 |
| --- | --- | --- | --- | --- |
| R1 | `canvas.getContext('webgl2')` | 成功创建 WebGL2；失败时明确报“不支持”，不暗退 WebGL1 | 未执行 | 无 HBuilderX/APK、无设备 |
| R2 | 12 类型共享几何/材质 | 普通砖、高砖、屋顶外观与目录主体一致；draw call 按类型而非按块增长 | 未执行 | 同上 |
| R3 | InstancedMesh 实例颜色 | 8 色可辨，颜色不串块 | 未执行 | 同上 |
| R4 | 点选拾取 | 点中块返回稳定 `blockId`，不是数组下标；删/移后拾取仍正确 | 未执行 | 同上 |
| R5 | 资源寿命 | context 丢失/视图重建后从权威快照全量重建，循环与监听器不叠加 | 未执行 | 同上 |
| R6 | 包内装载路径 | `/static/render/block-render.js` 与 `manifest.json` 在 APK 内可读，无远端请求 | 未执行 | 同上 |
| R7 | 两侧版本核对 | manifest 与产物版本不一致时拒绝激活并显示错误 | 未执行 | 同上 |

补充：`SceneHost.vue` 在装载 IIFE 后读取 `manifest.json` 并调用 `assertManifestCompatible`，不一致即失败；该路径尚未在真实 APK 中验证。

## 4. 未验证 / 阻塞清单

1. WebGL2 在目标 WebView/设备上的实际可用性未验证（本机仅 H5/类型检查）。
2. InstancedMesh 渲染、8 色可辨、包围体重算后的拾取正确性未验证。
3. 真实 APK 的包内 asset URL、`fetch` 相对路径与 renderjs 装载时序未验证。
4. 帧率、draw call、显存/内存与循环叠加未测量；渲染存在不等于 60 FPS 达标。
5. 普通轮廓、原位轮廓、候选、接触环/支点等独立对象属于 T08/T09 范围，本次未实现。

## 5. 复现命令

```powershell
npm install
npm run build:render
npm run test:rules -- tests/contracts/instances.test.mjs
npm run test:rules
npm run type-check
```

在具备 HBuilderX + JDK + 真机的机器上补做 R1–R7，并保存 APK 哈希、设备型号/WebView、原始日志；未取得日志前保持“未执行”。

## 6. T08 最近可见表面、目标层/滞回与呈现候选门控

- 记录日期：2026-12-07；分支 `Joehu1972/docs-approved-3d-block`。环境同上：Node `v24.13.0`、npm `11.6.2`、无 HBuilderX/JDK/设备。
- 新增纯模块：`src/adapters/render/candidates.ts`（`ScreenPoint/SurfaceHit/CandidateToken`、`resolveCandidate`、`canRelease`、32/48 滞回）、`src/adapters/render/picking.ts`（最近可见实体拾取、侧/斜面阻挡、原块 origin）。
- 修改：`src/adapters/render/scene.ts`（拾取与候选叠加、`lastPresentedToken` 仅在真实 `renderer.render` 后推进）、`src/ports/protocol.ts`（`CandidateIdentity` 与可选 `presented` 复核字段）；`src/adapters/render/entry.ts` 与生成的 `src/static/render/*` 同步暴露视图侧候选接口（计划 Files 未列入口文件，见交接报告偏差）。

### 6.1 纯逻辑已执行证据

```powershell
npm run test:rules -- tests/contracts/candidates.test.mjs
npm run test:rules
npm run type-check
npm run build:render
```

| 项目 | 结果 |
| --- | --- |
| `tests/contracts/candidates.test.mjs` | 11/11 通过 |
| 全套 `npm run test:rules` | 85/85 通过（T07 后 74 + T08 新增 11） |
| `npm run type-check` | 退出 0 |
| `npm run build:render` | 退出 0，单文件 IIFE 与 manifest 由脚本重新生成 |

断言覆盖：

1. `canRelease` 四断言（终点新候选未呈现 / 无已呈现 / p 入 UI / 身份不同）+ q 入 UI、workRev 变化、invalid 候选均拒绝。
2. 最近可见 side/slope 阻挡隐藏 top，无候选；不先过滤不可连接面再穿透。
3. 原层距离 40 逻辑单位保留、49 释放；camera/layout/mode/view 任一 epoch 变化清锁。
4. 明确进入新 top 立即换层，旧候选不压新表面。
5. origin 返回 noop 候选、after 等于原块、contacts 为空；自身顶面不作为移动支撑。
6. candidateId 由稳定 token 字段确定（时钟/随机被替换后结果相同），after 或 epoch 变化即不同。
7. 同屏幕距离按 x、y、z、quarter 固定顺序排序。
8. 被占用位置返回 invalid 候选（用于无效叉）且不得释放提交。
9. 移动候选保留原 ID/类型/颜色/朝向，只在合法空地给出 valid。

### 6.2 原生包视觉验证（全部未执行）

| # | 检查 | 预期 | 状态 | 阻塞原因 |
| --- | --- | --- | --- | --- |
| C1 | 整块预览 | 预览几何与目录主体一致、贴合落点、不偏移 | 未执行 | 无 HBuilderX/APK、无设备 |
| C2 | 接触格/连接环 | 接触点环与实际接点一致，提示不偏移实际落点 | 未执行 | 同上 |
| C3 | 独立支点方框 | 支点方框位于锚格中心，不随块尺寸漂移 | 未执行 | 同上 |
| C4 | 目标层引线 | 引线连到目标层，层切换时立即更新 | 未执行 | 同上 |
| C5 | 无效叉 | 碰撞/无连接位置显示叉，且该候选不能提交 | 未执行 | 同上 |
| C6 | 快速点按呈现门控 | 未呈现的候选松手不提交；真机观察快速轻点 | 未执行 | 同上 |

`lastPresentedToken` 的实现以“真实 `renderer.render` 返回后赋值”为工程近似；渲染帧是否已被系统合成必须由真机/系统工具取证，本文件不据此声明触摸到屏幕延迟或帧率达标。

### 6.3 未验证 / 阻塞清单

1. 真实 APK 中拾取精度、遮挡关系与候选叠加位置未验证。
2. `sourceRevision`/`artifactSha256` 变更后两侧 manifest 核对未在 APK 内验证。
3. renderjs 内联输入接线与候选呈现回调属于 T09；尚未与真机事件序列联调。
