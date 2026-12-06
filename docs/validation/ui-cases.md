# T12 UI/四布局验证记录

日期：2026-12-07
分支：`Joehu1972/docs-approved-3d-block`
范围：作品列表、持续模式/上下文、四布局与最小可观察版本。

## 已执行（本机，无 APK）

| 项目 | 命令/方式 | 结果 |
| --- | --- | --- |
| 纯界面状态测试 | `npm run test:rules -- tests/contracts/ui-state.test.mjs tests/contracts/layout.test.mjs` | 13/13 通过（见 T12 提交前输出） |
| 全量规则/契约回归 | `npm run test:rules` | 170/170 通过（既有 157 + 新增 13） |
| 类型检查 | `npm run type-check` | 退出 0 |
| H5 辅助构建 | `npm run build:h5` | `DONE Build complete.` |

已锁定并测试的语义：

- 待放点击旧块只走放置；`EnterEdit` 是收起待放并允许 Select 的唯一入口。
- `MoveSelected → Cancel` 保持选中与原位，不产生移动编辑意图。
- 观察退出恢复 `previousBuildMode`，不恢复候选。
- 布局变化只推进 `layoutEpoch`，不改变文档修订/历史可用性/选择。
- `1280×800`、`800×1280`、`390×844`、`844×390` 扣不同 insets 后命中四 kind；原始短边足够平板但扣安全区后不足 600 时降为手机布局。
- 主要触点 `minTarget = 48`、`gap = 8`；场景/托盘矩形均在安全区内；手机分页减少每页形状数量而不缩小触点。
- 同一个 accepted `operationId` 重复送达只反馈一次；noop/取消/rejected 不播放“成功”；静音保留视觉，减弱动效保留结果。

## 未执行（外部条件缺失）

以下必须在 HBuilderX/Android 工具链与真机 APK 中执行；本机没有 HBuilderX/JDK/adb，
不能把 H5 构建或纯逻辑测试当成 APK 验收。

- 新建 A/B、各至少 5 块、A 撤销后切 B 新增再回 A 重做、满 300 移动/取消。
- 四真实方向（含安全区刘海/手势条）与手机分页的实际可操作性；同进程前后台、宿主重启继续。
- 保存/重启继续、删 B 不影响 A；保存中/已保存/暂未保存提示与未保存离场重试。
- G1 用例结果：需 T04–T12 领域/协议/存储/输入及原生用例共同通过；UI 能打开不等于 G1。
- 普通/高砖/斜坡代表资产的 APK 内实际渲染确认（本阶段只要求 12 种目录全部参与规则）。

## 实现边界

- `src/features/runtime.ts` 是根页面壳的唯一注入端口；`src/features/runtime-assembly.ts`
  把 Session 接入 Works/Autosave/Library，`src/adapters/uni/runtime-boot.ts` 在
  `src/main.ts` 启动时安装。H5/type-check 不直接 import UTS。
- 有 Android `block-runtime` 插件时为原生进程内检查点；H5/无插件时降级为内存 Session，
  页面徽标明确显示“内存检查点（降级，非原生 G0）”，不伪造原生结果、作品持久化或保存水位。
- 场景 `block-selected`/`input-mode` 现经既有信封回送 `features/editor/scene-sync.ts`，
  只更新 UI 模式/选中；`Works` 仍是唯一编辑权威。真机拾取/四布局闭环仍未执行。
- 声音素材与正式反馈按计划留 T16；当前 accepted 事件链只用无声视觉占位验证。
