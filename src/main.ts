import { createSSRApp } from "vue";
import App from "./App.vue";
import { appLifecycle } from "./application/lifecycle";
import { appSettings } from "./features/feedback/feedback";
import { shellRuntime } from "./features/runtime";
import { viewOutbox } from "./adapters/uni/bridge";
import { bootShellRuntime } from "./adapters/uni/runtime-boot";

/**
 * 应用装配：视图代次状态、声音/减弱动效设置与逻辑侧 → 视图出站通道。
 * 启动时由 runtime-boot 解析平台能力并把 Session（原生 UTS 适配或内存降级）
 * 接入 Works/Autosave/Library；H5/type-check 不直接 import UTS。
 * 逻辑侧唯一权威仍由 Works 承担，页面只消费 ShellRuntime。
 */
export function createApp() {
  bootShellRuntime();
  const app = createSSRApp(App);
  app.config.globalProperties.$blockIsland = {
    lifecycle: appLifecycle,
    outbox: viewOutbox,
    settings: appSettings,
    runtime: shellRuntime,
  };
  return {
    app,
  };
}
