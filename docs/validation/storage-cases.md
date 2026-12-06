# 存储与保存验证记录（T10/T11）

- 记录日期：2026-12-07。
- 分支：`Joehu1972/docs-approved-3d-block`；任务提交：`feat: commit validated private dual generations`（T10）、`feat: coordinate save watermarks and deletion isolation`（T11），确切 SHA 以 `git log` 为准。
- 工作区：`D:/project/orca/workspaces/3d-building-blocks/firefish`。
- 环境（沿用 T01 取证，未变化）：Node `v24.13.0`、npm `11.6.2`。**HBuilderX 未安装、无 JDK、无连接设备**；UTS 编译、真实 APK、真机故障注入与强杀均**未执行**。
- 结论边界：本记录只证明**纯逻辑/内存盘故障注入**有真实 `node:test` 输出。它不证明 Android 文件系统在 fsync/rename/目录同步失败、空间耗尽或突然断电下的行为；不得把 fake 通过写成原生可靠提交通过。本方案本就不承诺突然断电最后瞬间零丢失。

## 1. 测试先行与首次失败证据

先创建测试与 `tests/helpers/fakes.mjs` 设施，当时实现模块不存在，运行指定命令得到模块缺失失败并保留原始输出：

```powershell
npm run test:rules -- tests/contracts/storage.test.mjs tests/contracts/migration.test.mjs
# 首次失败：36 tests / 0 pass / 36 fail，ERR_MODULE_NOT_FOUND .test-build/src/adapters/storage/codec.js
# 日志：.test-build/first-failure-t10.log（构建产物目录，不入库）

npm run test:rules -- tests/contracts/autosave.test.mjs tests/contracts/deletion.test.mjs tests/contracts/library.test.mjs
# 首次失败：ERR_MODULE_NOT_FOUND .test-build/src/application/autosave.js
# 日志：.test-build/first-failure-t11.log（不入库）
```

随后逐个实现并复跑，首次失败输出未被测试通过替代或删除。

## 2. 纯逻辑已执行证据

命令（各任务收尾与最终回归）：

```powershell
npm run test:rules -- tests/contracts/storage.test.mjs tests/contracts/migration.test.mjs
npm run test:rules -- tests/contracts/autosave.test.mjs tests/contracts/deletion.test.mjs tests/contracts/library.test.mjs
npm run test:rules
```

结果：

| 测试文件/范围 | 用例数 | 结果 |
| --- | ---: | --- |
| `tests/contracts/storage.test.mjs` | 29 | 全部通过 |
| `tests/contracts/migration.test.mjs` | 7 | 全部通过 |
| `tests/contracts/autosave.test.mjs` | 11 | 全部通过 |
| `tests/contracts/deletion.test.mjs` | 6 | 全部通过 |
| `tests/contracts/library.test.mjs` | 7 | 全部通过 |
| 全套 `npm run test:rules` | 157 | 全部通过（T03–T09 既有 97 + T10 36 + T11 24） |

### 2.1 T10 覆盖的确定性断言

内存盘按阶段注入失败（`create/write/close/fsync/readback/replace/dirsync/receipt/cache`），并覆盖首写与已有好代两条路径：

1. 替换失败保留唯一好代 `rev7`，不产生 receipt，不留下正式新代；首次创建两槽皆不存在时同样走完整协议并读回校验。
2. 第二次提交替换较旧/空槽，另一槽的原好代字节不被覆盖。
3. 最新代损坏、旧代有效 → `fallback` 并返回旧代；两代都坏 → `corrupt` 且保留原始字节，不修成空作品。
4. `schemaVersion=99` 与 `catalogVersion=2` 在旧代有效时仍返回 `newer`，提交被拒绝，较新格式字节原样保留。
5. 重复 ID 与屋顶穿模被拒且无 receipt；合法悬空块可保存（T04 存档语义不检查连接图，不重算锚点）。
6. `prefsSeq` 递增而 `workRev` 不变可写，receipt 带最新偏好水位；`workRev` 或 `prefsSeq` 任一回退均拒绝。
7. `cache` 阶段失败不影响 receipt 与代文件可读性；空间不足时保留好代，恢复空间后重试成功。
8. 每个提交阶段失败都不返回“已保存”，且至少保留最新好代（`replace` 之后的阶段失败允许新代已落盘但无凭据）。
9. checksum 篡改被判损坏；旧 `processSessionId`/`authorityEpoch` 提交被拒；删除后提交被拒。
10. 坏删除标记返回 `delete-marker-error` 且禁止自动恢复；删除后两代/pending/缓存被回收，删除标记最后清除，内存墓碑阻止本进程复活。
11. `list` 从正式作品目录扫描并重建损坏索引缓存；canonical JSON 递归 key 排序、拒绝 `NaN/Infinity/undefined`。
12. v0→v1 迁移稳定字段、精确保留整数锚点/朝向且不按包围盒重算；相同输入结果确定、输入字节不被修改；`schemaVersion=2` 返回 `newer`；重复 ID/非整数锚点/quarter 越界/屋顶穿模返回 `corrupt` 且不写原槽；迁移成功前原 bytes 保留，写入复用同一双代提交协议。

### 2.2 T11 覆盖的确定性断言

1. 仅偏好变化仍保存；旧 receipt（`prefsSeq=3`）只推进水位，不把 `prefsSeq=4` 标成已保存，并继续请求最新快照。
2. 合法编辑去抖 500ms；持续编辑每 300ms 一次时，最长 1s 必须发出请求且请求携带最新 3 块/rev3 快照。
3. 同作品只有一个 inFlight；期间新请求合并为最新不可变快照（篡改已提交快照不影响后续）。
4. A 保存中切 B：B 进单一写入队列；A 回执只推进 A 水位，B 独立等待自己的回执。
5. `flush` 取消去抖并立即请求，等待可靠回执后才返回；`dispose` 清理定时器、不再请求。
6. 满盘失败 → `unsaved`，`flush` 拒绝；`retry` 成功后水位与文档一致。
7. 回执 session/lease 不匹配不标已保存；显式重试后才标已保存。
8. Works 检查点成功、排队/缩略图完成都不能替代可靠 receipt。
9. 两作品待存时 FIFO 公平轮转，切换当前作品不丢旧作品待存。
10. 删除等待进行中写入结清后才提交删除标记，之后不再排队保存；删除失败解除阻止、保留卡片/历史并继续可保存。
11. defer 删除期间卡片仍在、迟到缩略图被接受；删除成功后缩略图清理，之后 `thumbnailReady` 返回 false 不复活。
12. 用户取消确认不发送删除请求；坏删除标记/两代损坏在 Library 保留异常占位，不消失、不修成空作品、不自动恢复旧代。
13. `create` 先可靠提交初始代再打开：空文档/默认名/默认偏好/无历史/ID 唯一且不复用已删除 ID；`open` 从磁盘恢复文档与偏好、历史为空，并清洗悬空 `selectedBlockId`；`list` 重建列表并隐藏已删除。

## 3. 真机/真实 APK 序列（全部未执行）

以下序列必须在真实 APK 上按同阶段注入取证。每行应记录：源码修订、APK SHA-256、设备型号/Android/WebView、前置状态、操作、预期/实际、原始日志路径。当前无 HBuilderX/JDK/设备，故全部为**未执行/阻塞**。

| # | 序列 | 前置/操作 | 预期 | 状态 | 阻塞原因 |
| --- | --- | --- | --- | --- | --- |
| S1 | 正常保存落盘 | 编辑 → 500ms 去抖 → 可靠回执 | 新代可读、receipt 的 seq/rev/prefs 与磁盘一致，提示“已保存” | 未执行 | 无 HBuilderX/JDK/设备 |
| S2 | `fsync` 失败注入 | 测试包在 fd.sync 抛错 | 返回失败、旧好代保留、无成功凭据 | 未执行 | 需原生可注入接口与编译后的 APK |
| S3 | `replace` 失败注入 | rename 前/中失败 | 旧好代保留、临时文件不是恢复源、提示暂未保存 | 未执行 | 同上 |
| S4 | 目录同步失败注入 | 目录 fsync 失败 | 提交不返回成功；磁盘状态按不可确认处理 | 未执行 | 同上 |
| S5 | 读回校验失败注入 | 写后读回字节不一致 | 拒绝提交，不替换好代 | 未执行 | 同上 |
| S6 | 写满磁盘 | 填满私有目录后编辑 | 保留内存与好代，提示重试；清理空间后重试成功 | 未执行 | 同上 |
| S7 | 强杀/进程消失 | `am force-stop` 后重启 | 新 processSessionId，从最新有效代恢复，历史为空；临时文件不被当正式代 | 未执行 | 无设备；不得以强杀等同突然断电 |
| S8 | 两作品切换/后台 | A 编辑中切 B、Home/返回 | 两作品各自水位/历史独立；后台前立即请求最新保存；不串写 | 未执行 | 同上 |
| S9 | 删除撞保存/缩略图 | 保存中确认删除、缩略图迟到 | 结清旧写后提交标记；卡片不复活；ID 不复用 | 未执行 | 同上 |
| S10 | 保存状态提示 | 保存中/已保存/暂未保存 | 仅可靠 receipt 覆盖当前 rev+prefs 才显示已保存；失败可重试 | 未执行 | 同上 |
| S11 | 未保存离开 | 满盘/失败时返回列表或退出 | 显示未保存提示；重试成功后水位正确；取消不清历史 | 未执行 | 同上 |
| S12 | 正常提交时延 | 300 块作品保存 | 到可靠 receipt 的 p95 ≤ 2s 目标在 T14 测量 | 未执行 | 本任务不测量性能 |

补充：断电/停电耐受性不能由强制停止进程推断；本方案不承诺突然断电最后瞬间零丢失。故障钩子只允许在测试包启用，正式包不得暴露注入入口。

## 4. 与计划的偏差（最小化并说明）

1. **删除标记回收顺序**：实现按计划“先删两代/pending/缓存，最后删标记与空目录”，同时在 `StorageRepository` 进程内保留已删除作品墓碑。这样删除后本进程的迟到提交/读取仍返回 `deleted` 并被拒绝；重启后目录已不可见（`missing`），不存在恢复入口。已删除 ID 另由 `Library` 记录且不参与新建。
2. **双代提交的 Node 参考实现与 UTS 原生实现并存**：Node 契约测试完整执行提交协议；Android 侧在 UTS 中实现同一阶段协议（临时文件→fsync→读回→rename→目录 fsync→再读回），但**未编译、未真机取证**，状态见第 3 节。
3. **偏好节流**：几何与偏好共用 500ms 去抖/1s 上限的保存请求，但偏好有独立 `prefsSeq` 且不入历史；同一快照原子采集文档+偏好，避免旧偏好覆盖新几何。
4. **端口最小扩展**：`Session` 增加可选 `currentLease()` 与 `dropWork()`；`Works` 增加 `currentLease/isOpen/snapshot/restore/close`；`Repository` 按计划保持四个方法。均为增量，未改动 T06–T09 对外信封/结果契约。
5. **“悬空”测试解释**：按 T04/架构“存档加载允许合法悬空块、不检查连接图”，保存校验对合法悬空块放行；重复 ID、越界/屋顶穿模仍拒绝；悬空的偏好 `selectedBlockId` 在恢复时清洗为 null。
6. **v0 时间戳**：v0 测试格式无时间戳，迁移用固定 epoch 保证确定性，不引入设备时钟。

## 5. 未验证/阻塞清单

1. HBuilderX 未安装、无 JDK → UTS 插件 `interface.uts`/`app-android/index.uts` 未真实编译打包。
2. 无设备 → 第 3 节 S1–S12 全部未执行；`adb devices` 为空。
3. 原生 fsync/rename/目录同步/空间不足故障注入只在 Node 内存盘验证；真实文件系统语义未取证。
4. 正常提交到可靠 receipt ≤ 2s、300 块序列化成本属于 T14 测量范围，本任务未测量。
5. 强杀/后台生命周期、同签名升级保档、权限/备份属于后续真机/交付任务，未执行。

## 6. 复现命令

```powershell
npm run test:rules -- tests/contracts/storage.test.mjs tests/contracts/migration.test.mjs
npm run test:rules -- tests/contracts/autosave.test.mjs tests/contracts/deletion.test.mjs tests/contracts/library.test.mjs
npm run test:rules
npm run type-check
```

在具备 HBuilderX + JDK + 真机的机器上补做：构建含测试故障钩子的自定义基座 → 依 S1–S12 执行 → 保存原始日志与 APK 哈希 → 更新本文件；未取得日志前保持“未执行”。
