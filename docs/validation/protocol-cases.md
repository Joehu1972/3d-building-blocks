# 协议与恢复验证记录（T06）

- 记录日期：2026-12-07。
- 分支：`Joehu1972/docs-approved-3d-block`；任务提交：`feat: isolate bridge epochs and process recovery`（确切 SHA 以 `git log` 为准）。
- 工作区：`D:/project/orca/workspaces/3d-building-blocks/firefish`。
- 环境（沿用 T01 取证，未变化）：Node `v24.13.0`、npm `11.6.2`；**HBuilderX 未安装、无 JDK、无连接设备**；Android SDK 位于 `C:\Users\hxy66\AppData\Local\Android\Sdk`，`adb.exe` 可用但 `adb devices` 无设备。
- 结论边界：本记录只证明**纯逻辑协议/恢复**有真实测试输出（`node:test`）。所有需要真实 APK / UTS 编译 / 真机的序列均**未执行**，逐项标“未执行/阻塞”，不得把纯测试通过写成原生恢复通过。

## 1. 纯逻辑已执行证据

命令（任务收尾运行）：

```powershell
npm run test:rules -- tests/contracts/protocol.test.mjs tests/contracts/lifecycle.test.mjs
npm run test:rules
```

结果：

| 测试文件 | 用例数 | 结果 |
| --- | ---: | --- |
| `tests/contracts/protocol.test.mjs` | 7 | 全部通过 |
| `tests/contracts/lifecycle.test.mjs` | 8 | 全部通过 |
| 全套 `npm run test:rules` | 66 | 全部通过（T03–T05 既有 51 + T06 新增 15） |

覆盖的协议/恢复断言：

1. 同一 `EditRequest` 重复提交（模拟丢确认重试）只产生 1 条历史、`workRev` 只 +1，`Session.query` 按原 `requestId` 返回同一 `EditResult`。
2. 同 `operationId` 异负载返回 `RequestConflict`，不写历史、不改修订、不覆盖已保存结果。
3. `checkEnvelope` 顺序核对协议/会话/权威 → view → mode → 作品 → `expectedWorkRev`，分别返回 `StaleSession / StaleView / StaleMode / StaleRevision`；旧 `authorityEpoch` 的编辑被 `Works` 拒绝（`StaleSession`）。
4. 每 view `operationSeq` 高水位：旧序号返回 `StaleOperation`，不得当作新操作执行；新序号正常接受。
5. 迟到结果只更新对应作品，不串改当前作品。
6. 同进程逻辑重建后，新租约可按旧 `requestId` 查询已保存结果，旧租约查询返回 `expired`。
7. 相同对象两次发送仍因 `messageSeq` 产生两条消息（出站通道每次构造新消息）。
8. 同进程逻辑重建：从原生检查点恢复所有已打开作品与历史并继续编辑；宿主进程重启：新 `processSessionId`、检查点为空、从磁盘加载且历史为空、旧历史不复活。
9. 同进程重建后旧逻辑运行时的编辑被拒绝且不写检查点。
10. `PendingCommit`：500ms 未确认按原 `requestId` 查询；`unknown` 只重发原请求；`expired` 请求权威全量并结清；2s 仍未结清保持冻结并提示等待/重试；不新建 ID。

## 2. 真机序列（全部未执行）

以下序列必须在真实 APK 上取证。每行必须记录：源码修订、APK 哈希、设备型号/WebView、前置状态、操作、预期/实际、原始日志路径。当前无 HBuilderX/UTS 编译环境、无设备，故全部为**未执行**。

| # | 序列 | 前置/操作 | 预期 | 状态 | 阻塞原因 |
| --- | --- | --- | --- | --- | --- |
| N1 | WebGL context 丢失 | 编辑中触发 context lost → 恢复 | 视图从逻辑权威全量重建，历史不动，`viewEpoch` 递增，旧触点/候选失效 | 未执行 | 无 HBuilderX/APK，无设备 |
| N2 | 场景 dispose / 重挂 | 根页面在列表与编辑视图间往返，场景组件销毁后重建 | 作品/历史/修订不变，不重新读盘覆盖内存，仅新 `viewEpoch` | 未执行 | 同上 |
| N3 | Activity 方向重建 | 横竖屏切换 | 作品、历史、光标不变；视口/布局变化不取消已接受编辑 | 未执行 | 同上 |
| N4 | 同宿主逻辑重建 | 杀逻辑运行时但不杀宿主进程（或原生侧重建逻辑实例） | 同一 `processSessionId`，`authorityEpoch` 递增；从检查点恢复已打开作品/历史；旧逻辑回调被拒绝 | 未执行 | 依赖 UTS 插件真实编译与宿主生命周期注入 |
| N5 | 后台 / 前台 | Home 或切换应用后返回 | 不清历史；不把后台当进程重启；未结清 `PendingCommit` 不伪装取消 | 未执行 | 同上 |
| N6 | adb 强杀宿主 | `adb shell am force-stop <package>` 后重启 | 新 `processSessionId`；检查点消失；只从磁盘恢复文档，历史为空 | 未执行 | 无设备；包 ID 需由真实构建确定，本文档不伪造固定包名 |

补充待执行项：

- 记录每次实际 `hostPid`、`processSessionId`、`authorityEpoch`，以及两件作品各自的 `workRev`、历史 `cursor`、是否从磁盘恢复。
- `PendingCommit` 真机表现：500ms 查询往返、2s 等待提示、提交中切作品、账户/系统中断。纯测试只证明策略分支，不证明真实提交时延与呈现。
- 原生侧必须拒绝旧租约写入（不是只在 JS 检查）：需在 UTS 真实实现上注入旧 `authorityEpoch` 写请求取证。

## 3. 未验证 / 阻塞清单

1. **HBuilderX 未安装**：UTS 插件发现路径、`block-runtime` 编译、自定义运行基座均未取证。
2. **无 JDK**：无法原生编译。
3. **无设备**：N1–N6 全部未执行；`adb devices` 为空。
4. **UTS 源码未真实编译**：`src/uni_modules/block-runtime/utssdk/interface.uts` 与 `app-android/index.uts` 只是按契约实现的待编译源码，不能当成“已可运行”。
5. **SceneHost / render 脚本未在 APK 中验证装载路径**：`/static/render/block-render.js` 的包内 URL 仍需真实 APK 验证；装载失败只显示错误，不退回远端。
6. **提交时延未测量**：`PendingCommit` 的 500ms/2s 是协议策略，不是已测得的端到端延迟。

## 4. 复现命令

```powershell
npm run test:rules -- tests/contracts/protocol.test.mjs tests/contracts/lifecycle.test.mjs
npm run test:rules
npm run type-check
```

在具备 HBuilderX + JDK + 真机的机器上补做：构建自定义基座 → 安装测试 APK → 依 N1–N6 顺序执行并保存原始日志，再更新本文件；未取得日志前保持“未执行”。
