import { createSSRApp } from "vue";
import App from "./App.vue";
import { appLifecycle } from "./application/lifecycle";
import { appSettings } from "./features/feedback/feedback";
import { shellRuntime } from "./features/runtime";
import { viewOutbox } from "./adapters/uni/bridge";

/**
 * 应用装配：视图代次状态、声音/减弱动效设置与逻辑侧 → 视图出站通道。
 * 原生 Session（block-runtime UTS）不在这里直接 import，避免 H5/type-check
 * 在未编译 UTS 时失败；原生运行时经 installShellRuntime 注入，未安装时
 * 根页面如实显示不可用。逻辑侧唯一权威仍由 Works 承担。
 */
export function createApp() {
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
