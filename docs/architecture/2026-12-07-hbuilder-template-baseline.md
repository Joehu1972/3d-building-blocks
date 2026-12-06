# HBuilder 模板工程来源与导入基线

- 记录日期：2026-12-07；按本轮用户授权引入，不执行游戏功能开发。
- 源（解析后绝对路径）：`D:/project/HBuilderProjects/my-vue3-project`，只读。
- 目标（解析后绝对路径）：`D:/project/orca/workspaces/3d-building-blocks/firefish`。
- 分支：`Joehu1972/docs-approved-3d-block`，未创建或切换分支/工作区。
- 产品基线：`a56599906f24644b48a216c29a107049abf30b0d`。原有 `LICENSE` 和产品规格字节不变。
- 预存工作：开始时 `git status --short` 为 `?? docs/architecture/`，其中正式架构输入已存在，先备份再延续修订；没有丢弃该文件或另写一份替代架构。

## 1. 实查工程类型与目录

源共 23 个普通文件，无嵌套链接/重解析点，无源 `.git`、锁文件、已安装依赖、构建目录或项目级 AGENTS.md/CLAUDE.md。检查了两条路径的祖先指令文件，适用的会话指令引用 `C:/Users/hxy66/.codex/RTK.md`，已读取。没有发现额外路径指令。

这是 **传统 uni-app CLI / Vue 3 / TypeScript / Vite** 模板，路径名含 HBuilder 不改变其工程类型。当前实际目录如下；此表中的游戏模块并不存在：

```text
package.json          DCloud多端脚本和依赖声明；name已改block-island
vite.config.ts        defineConfig + uni插件
tsconfig.json         @vue/tsconfig继承，@/*指向src/*
index.html            H5壳，模块入口/src/main.ts
shims-uni.d.ts         Vue运行时选项声明扩展
.gitignore            模板规则及新增产物/个人配置/签名排除
src/
  main.ts             createSSRApp(App)
  App.vue             script setup lang=ts，启动/前后台日志示例
  env.d.ts            Vite和Vue SFC声明
  shime-uni.d.ts       源文件原名，另一个Vue选项扩展，未改名或删除
  manifest.json       JSONC，App/小程序配置
  pages.json          JSONC，唯一pages/index/index路由
  uni.scss            模板主题变量
  pages/index/index.vue  script setup lang=ts，logo和显示标题示例
  static/logo.png     示例页唯一引用图片，保留用于基线
docs/                 目标预存文档与本轮交付，未由模板覆盖
LICENSE               目标原有Apache-2.0文本，未覆盖
```

没有 `src/main.js`、根目录 `App.vue/pages/` 或 `uni_modules`。不能按根工程平铺复制，也不能把此示例页称为积木游戏。源码已有 TS，后续领域严格类型可渐进加入；普通 Vue 页面不必全改 Options API，renderjs 宿主单独适配，内联 renderjs 不能假定直接执行 TS。

## 2. 现有构建入口和依赖

`package.json` 已声明 `dev:h5`（`uni`）、`build:h5`（`uni build`）、H5 SSR、多种小程序/快应用脚本、`dev:custom`/`build:custom` 和 `type-check`（`vue-tsc --noEmit`）。没有专用 App/APK 脚本。保留模板所有脚本，不创造已跑通的构建结论。HBuilderX打开此 CLI 工程、源码根及UTS发现方式均需取证。

| 声明项 | 模板值 | 本轮状态 |
| --- | --- | --- |
| DCloud uni-app/app-plus/components/h5/多端及Vite插件等 | `3.0.0-4080720251210001` | 原样声明，未安装/解析 |
| Vue / @vue/runtime-core | `^3.4.21` | 未锁解析版本 |
| vue-i18n | `^9.1.9` | 模板声明，不代表游戏需翻译框架 |
| TypeScript | `^4.9.4` | 已声明，未执行类型检查 |
| Vite | `5.2.8` | 已声明，未运行 |
| vue-tsc / @vue/tsconfig | `^1.0.24` / `^0.1.3` | 兼容性未验证 |
| @dcloudio/types | `^3.4.8` | 未安装 |
| 锁文件 | 不存在 | 工具链任务选定单一包管理器后再生成 |
| Three.js / 原生UTS插件 / 游戏测试工具 | 不存在 | 后续最小验证新增，不是本轮能力 |

shell 可执行 Node `v24.13.0` 与 npm `11.6.2`；版本存在不证明适配此模板。没有安装依赖、运行 npm 脚本或验证 HBuilderX/JDK/Android SDK/adb 版本；未为探测工具而运行来源不明的 `cli` 命令。普通 CLI/H5构建不证明UTS可打包，须以真实原生APK证据判定。

## 3. 白名单、排除与适配

按逐文件白名单复制 15 文件：根部6个配置/入口文件、`src`下7个入口/配置/声明/样式文件、唯一首页及其logo。9个原样，6个最小适配。源路径和目标路径先经绝对解析核对，目标无同名应用文件冲突，复制没有覆盖docs或LICENSE，没有递归删除或移动。

8个未被任何模板源码引用的 `checkin/goals/settings/statistics` 普通/active图标未引入，它们的业务标签与本产品无关，见哈希清单。源无可分发依赖目录。未引入源 `.git`、`node_modules`、`unpackage`、`dist`、缓存、日志、签名/证书、令牌、个人HBuilder配置；源实查也没有这些内容。无链接，未递归跟随外部位置。

| 文件 | 适配及原因 |
| --- | --- |
| `package.json` | name由模板通用名改为`block-island`，不改依赖/脚本 |
| `index.html` | 空title改积木小岛 |
| `src/manifest.json` | 设置独立显示名/描述；显式Android权限数组清空，去掉模板默认相机/账号/电话/系统设置/网络切换等无关声明；清理一处源模板行尾空白以通过diff检查 |
| `src/pages.json` | 导航标题改积木小岛，路由与样式不变 |
| `src/pages/index/index.vue` | Hello改为“积木小岛（工程基线）”，其余示例结构保留 |
| `.gitignore` | 增补HBuilder产物、个人配置、测试/渲染构建输出、环境凭据和签名材料排除 |

源DCloud AppID、微信AppID原本为空，目标继续为空，未领取新AppID。未发现实际远端服务地址、密钥、SDK服务配置或签名值；统计原本关闭并继续关闭。最终Android applicationId、签名、备份配置及合并权限都未配置/验证；清空声明不能保证最终APK无附加权限。不能继承个人服务身份，也不能把空ID称为打包已可用。

模板源码/演示logo没有随附独立许可证或素材授权证明。用户授权作为本地工程基线复制；仓库原有Apache文本不自动证明外来素材已具备最终APK分发许可。完整内容前确认来源授权，无法确认则用自行制作/获授权资产替换演示logo；不把8个排除图标重新当游戏素材。

## 4. 文件清单与SHA256

以下源哈希在复制前记录，复制/文档工作后再次核对23文件清单及哈希均未变化；目标哈希对应本轮身份/权限适配后的磁盘文件字节，不是Git blob哈希。后续检出若受Git换行转换影响，磁盘字节哈希可能改变；应同时核对文本差异。哈希是来源证据，不是构建/安全/游戏正确性证明。

| 源相对路径 | 字节 | 源 SHA256 | 目标 SHA256 / 处理 |
| --- | ---: | --- | --- |
| `.gitignore` | 208 | `CCA193D0074F3692F1373521057EFF78F2889672E3BC80704834D91B75CBABE5` | `493BFA40339DD449F47E665E0CD5376410EA7C621EF8AB345DA816DF1872CBE7`（适配） |
| `index.html` | 666 | `19B01B08739B798EA46B9CA6B4737F949E53F29C36EDA10AF8B3938E10FFB5B5` | `93F3E95C9C8EB8A590F03C05E5935DE98E72F06A7E7D921E726262DEAC4261D0`（适配） |
| `package.json` | 2965 | `6B11EB7F33BF567C34C9DE03D8A3019BDBC1BC9DC7B2A89B4BA9AC4485B02546` | `EE46C2E8A120B92E5E3F4DBDFCF3A8E2E9E3AF100186125488D071AD92A9F32E`（适配） |
| `shims-uni.d.ts` | 204 | `AA665D6A22C34EF3C84A0DE28C7E3156C419D8BBCDA2DDD24D85AFBADE06C7B4` | `AA665D6A22C34EF3C84A0DE28C7E3156C419D8BBCDA2DDD24D85AFBADE06C7B4`（原样） |
| `src/App.vue` | 268 | `B7EC49DCA44F07367E864131E9133EEA07BFBA9FE35F96EB1B58F70DE2F405FD` | `B7EC49DCA44F07367E864131E9133EEA07BFBA9FE35F96EB1B58F70DE2F405FD`（原样） |
| `src/env.d.ts` | 276 | `6CFFE84A6B162CF97D3A80DD4CC1999D2899F10E194FA052C743A704C63F9CD8` | `6CFFE84A6B162CF97D3A80DD4CC1999D2899F10E194FA052C743A704C63F9CD8`（原样） |
| `src/main.ts` | 163 | `0CA64F05900C7B37AC760947AF76B72D93FBF85B4C044724562A8A7D83D9620B` | `0CA64F05900C7B37AC760947AF76B72D93FBF85B4C044724562A8A7D83D9620B`（原样） |
| `src/manifest.json` | 2709 | `3A33D03C88DD8A8730D72C79869E4DD795853BF4C3B8A815DD4CB58BAC0B5E44` | `8C3D2034B8FFBA01E200C5D48E8444A9F5E3751E41A97C4F24304937D96EDC8E`（适配） |
| `src/pages.json` | 408 | `E4D9E8D2E07484A5724BAC420FD3B6B42F2DDFE03782680125D67E27381DE7EA` | `D19E67C324D6C0376D4679A2D19003DB0E9164E4F03A740FC29AEC4DDB6208FE`（适配） |
| `src/pages/index/index.vue` | 693 | `0147E68F0F4D8838C5F967A98615ECBD2028F85131AAAAD699953B670655DD01` | `33BDDBC7D02E74310537A1EA2D0AB8E531B8C2866EC067589806FEB91D9DE22B`（适配） |
| `src/shime-uni.d.ts` | 139 | `762F1710FF5F9351E4840D0E609277D603CA3CA620B49161D793F73EE0C46C46` | `762F1710FF5F9351E4840D0E609277D603CA3CA620B49161D793F73EE0C46C46`（原样） |
| `src/static/checkin-active.png` | 186 | `ACB7011F23C4CC5B9F4779006AEBAEC39A6A44156FCED972FBEC4D0D1945B528` | 排除：未引用的旧业务图标 |
| `src/static/checkin.png` | 187 | `80D96725B941578D89149AE84A61A1BC6463A4CB281BB9034096EDC6EFB2F28C` | 排除：未引用的旧业务图标 |
| `src/static/goals-active.png` | 186 | `ACB7011F23C4CC5B9F4779006AEBAEC39A6A44156FCED972FBEC4D0D1945B528` | 排除：未引用的旧业务图标 |
| `src/static/goals.png` | 187 | `80D96725B941578D89149AE84A61A1BC6463A4CB281BB9034096EDC6EFB2F28C` | 排除：未引用的旧业务图标 |
| `src/static/logo.png` | 4023 | `46719607502EBE256ABFF3EE000121C761708258187FB2BD6DAC8443845EF32E` | `46719607502EBE256ABFF3EE000121C761708258187FB2BD6DAC8443845EF32E`（原样） |
| `src/static/settings-active.png` | 186 | `ACB7011F23C4CC5B9F4779006AEBAEC39A6A44156FCED972FBEC4D0D1945B528` | 排除：未引用的旧业务图标 |
| `src/static/settings.png` | 187 | `80D96725B941578D89149AE84A61A1BC6463A4CB281BB9034096EDC6EFB2F28C` | 排除：未引用的旧业务图标 |
| `src/static/statistics-active.png` | 186 | `ACB7011F23C4CC5B9F4779006AEBAEC39A6A44156FCED972FBEC4D0D1945B528` | 排除：未引用的旧业务图标 |
| `src/static/statistics.png` | 187 | `80D96725B941578D89149AE84A61A1BC6463A4CB281BB9034096EDC6EFB2F28C` | 排除：未引用的旧业务图标 |
| `src/uni.scss` | 2311 | `E55F937F6F6ECFDFEA81F4F7676DB80D8ACE35AE20B7D12004E5469EC59FE867` | `E55F937F6F6ECFDFEA81F4F7676DB80D8ACE35AE20B7D12004E5469EC59FE867`（原样） |
| `tsconfig.json` | 307 | `45C19D945EBB6BE37FF4CC3F9A0C7771F3FD1AB9FB7BA4434A754F96DE46017A` | `45C19D945EBB6BE37FF4CC3F9A0C7771F3FD1AB9FB7BA4434A754F96DE46017A`（原样） |
| `vite.config.ts` | 167 | `32A9C7D9F5D0E4F9E26A271E68D36B36FB0FE3CC1987E6E0C8091C7F5446B58C` | `32A9C7D9F5D0E4F9E26A271E68D36B36FB0FE3CC1987E6E0C8091C7F5446B58C`（原样） |

## 5. 已执行检查与未知事项

- 已执行：源23文件完整清单及前后SHA256一致、0链接、15导入文件匹配白名单、9原样/6适配、8图标排除、原LICENSE及产品规格哈希不变。
- 已执行：用保留字符串内容的词法去注释方式读取JSONC，校验`package.json`、`tsconfig.json`、`src/manifest.json`、`src/pages.json`，未用严格JSON解析器直接误判含注释配置。
- 已执行：页面路由指向实际Vue文件，HTML入口与首页logo引用可解析；名称、空AppID、显式权限及关闭统计符合适配记录。
- 已执行交付自审：18文件的有意变更范围（15工程文件及3文档）、敏感/产物排除、3文档7个本地链接、18任务覆盖/类型命名及未执行状态；暂存后执行`git diff --cached --check`。首次发现源manifest一处行尾空白，在目标清理后复查；最终结果随交接报告。本记录不将静态检查写成自动化游戏测试。
- 未执行：依赖安装/解析/锁定、vue-tsc、H5/App构建、UTS编译、签名/安装APK、WebGL2/桥接/存储/恢复、真机性能、儿童观察。依赖解析、声明文件兼容性、Sass是否需额外构建依赖等均在工具链取证任务确认。

后续按[架构](2026-12-07-3d-blocks-architecture.md)及[实施计划](../superpowers/plans/2026-12-07-3d-blocks-implementation-plan.md)推进。模板选择已确认；工具链、Three.js/UTS和最终框架仍待验证，完整内容阶段仍需后续授权。
