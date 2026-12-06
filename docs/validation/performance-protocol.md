# 性能证据与固定样本协议

日期：2026-12-07
分支：`Joehu1972/docs-approved-3d-block`
任务：T13（测试构建配置、本地采样与固定 100/300/500 场景）

本文件定义方法，不伪造测量。当前没有真实 APK/真机 run 数据，因此
`docs/validation/runs/` 未创建，工程帧结论为**未执行**，不是通过。

## 1. 构建配置与数据隔离

`src/config/build.ts` 是唯一逻辑来源，`src/manifest.json` 的 `blockIsland.flavors`
是构建装配镜像，`tests/contracts/build-config.test.mjs` 防止两者漂移。

| flavor | capacity | storageNamespace | applicationIdSuffix | diagnostics | faultInjection |
| --- | --- | --- | --- | --- | --- |
| production | 300 | `block-island-production` | 空 | false | false |
| diagnostics | 300 | `block-island-diagnostics` | `.diagnostics` | true | true |
| stress | 500 | `block-island-stress` | `.stress` | true | true |

- 正式与采样 300 同玩法；500 只允许 stress 包，不能出现在正式作品列表。
- `applicationId` 基值仍由 T01 所有者确立；本任务只生成后缀，不写签名材料/最终包名。
- 本次未构建/安装三个 flavor 的 APK；包 ID 与实际存储隔离必须在真机取证（T17）。

## 2. 固定场景（rack-v1）

生成命令：`npm run fixtures`（先编译纯规则/配置，再确定性生成；运行时不重新随机）。

算法固定：8×8 个 4×4 格槽、逐槽累计高度；普通尺寸最大 2×4，高砖最高 2；
每槽最多 8 块，即使全高砖也不超过 16；第 0 槽第 1 块为 `brick-2x2`、
第 2 块为 quarter1 的 `brick-1x4` 且锚 x+3（落在 2×2 底座部分顶面形成悬挑）、
第 3 块为 `roof-2x2`；其余按 12 形状循环，颜色按 `index % 8`；保留无重力允许的
局部失支撑语义，不做连通地面校验。

| 文件 | count | capacity | 允许 flavor | maxHeight | SHA-256 |
| --- | --- | --- | --- | --- | --- |
| `test-fixtures/scene-100.json` | 100 | 300 | production, diagnostics | 3 | `2568f6ac96facbe4f38107cd156d7af31b75c8b456efbe501d33dbb68eaee537` |
| `test-fixtures/scene-300.json` | 300 | 300 | production, diagnostics | 7 | `878b09c4f1afa323cf93b46369706ccbd7ab4c5c541c9593c00a394fc51476d5` |
| `test-fixtures/scene-500.json` | 500 | 500 | stress only | 11 | `fc50354e99dd249f18a7051bada0eb4e6b48560a795ab7f76ab473b30dda535d` |

`npm run fixtures` 同时执行 `validateDocument(document, capacity)`；500 样本文档在
300 容量下必须为 invalid（已断言）。完整直方图以 `test-fixtures/manifest.json` 为准：

| 形状 | scene-100 | scene-300 | scene-500 |
| --- | --- | --- | --- |
| brick-1x1 | 8 | 24 | 41 |
| brick-1x2 | 9 | 25 | 42 |
| brick-1x3 | 9 | 25 | 42 |
| brick-1x4 | 10 | 26 | 43 |
| brick-2x2 | 8 | 25 | 42 |
| brick-2x3 | 8 | 25 | 42 |
| brick-2x4 | 8 | 25 | 42 |
| tall-1x1 | 8 | 25 | 42 |
| tall-1x2 | 8 | 24 | 40 |
| tall-2x2 | 8 | 25 | 41 |
| roof-1x2 | 8 | 25 | 41 |
| roof-2x2 | 8 | 26 | 42 |

| 颜色 | scene-100 | scene-300 | scene-500 |
| --- | --- | --- | --- |
| cream | 13 | 38 | 63 |
| coral | 13 | 38 | 63 |
| sun | 13 | 38 | 63 |
| apricot | 13 | 38 | 63 |
| leaf | 12 | 37 | 62 |
| mint | 12 | 37 | 62 |
| sky | 12 | 37 | 62 |
| lilac | 12 | 37 | 62 |

相同文件在所有设备复用；场景只作为性能/布局输入，不代表已通过性能门槛。

## 3. 采样方法（`src/diagnostics/sampler.ts`）

- `Sample` 只含 runId/phase/monotonicMs/数值时延/source/operationId，不含作品内容；
  不在帧循环序列化整份作品。
- 本地环形数值缓冲，满时丢最旧；定时批量写出到本地文件，不联网、不依赖远端。
- 帧间隔、输入首反馈、commit ack、可靠保存分别记录；时钟域使用同一单调时钟。
- `source` 单列：
  - `system-present`：实际 APK/系统工具确认的新呈现帧（工程帧结论只认这个）；
  - `app-event`：应用内事件；
  - `raf-helper`：rAF 辅助数据，不能签工程帧结论。
- `phase=stable|transition` 单列；方向变化/前后台过渡保留在 transition，不能把普通
  交互长帧改 phase 剔除。
- 长帧门槛：严格 `> 50ms` 记一次；分位固定为排序升序后 `ceil(p*n)-1`。
- 有效稳定窗：`phase=stable` 且 `source=system-present`，连续呈现帧累计 ≥60s；
  不足 60s 或只有 rAF → `incomplete`。
- 异常判定：完整窗内 0 次长帧 `pass`；1 次 `pending-closure`（需同条件再测）；
  ≥2 次 `failed`；不足 60s 一律 `incomplete`。不把 `incomplete` 写成通过。

## 4. 报告（`scripts/report.mjs`）

命令：`npm run report:perf -- <run-directory> [--out report.json]`

- 只读实际 `conditions.json`、`samples.csv`、`transitions.csv`，按
  run/device/count/quality/orientation/phase 分组；不跨设备冲抵，不丢异常行。
- 输出：有效稳定 60s 窗、全程 p50/p95/p99、平均有效 FPS、输入 p95、确认 p95、
  可靠保存 p95、长帧时刻；transition 单列。
- 若没有 system-present 数据，报告明确 `incomplete`，不用 rAF 替代。

## 5. 采样开销测量方法（未执行）

计划方法：同一台设备、同一 300 场景、同一质量档，交替进行“采样开启 / 关闭”各
至少 3 轮 × 60s；只比较同一设备同条件下的 `system-present` 窗，记录 p95、长帧数、
平均 FPS 与采样批次/文件大小。采样开销必须单列解释，不能静默关闭不利测点。
当前没有 HBuilderX/JDK/adb 与真机，未执行，不能给出开销数值。

## 6. 未执行/阻塞清单

- 三个 flavor 的 APK 构建、安装、包 ID/存储隔离与正式 UI 无 500 入口：未执行。
- 真实 `system-present` 帧采样（系统工具/APK）与 15min 早/中/末窗：未执行。
- 采样开启/关闭开销：未执行。
- `docs/validation/device-matrix.csv` 仅表头，未登记真实设备；不得用品牌推断性能。
- 本任务结论：固定样本与纯逻辑采样/报告规则已就绪；性能与设备结论**未完成**。
