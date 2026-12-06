import { createSSRApp } from "vue";
import App from "./App.vue";
import { appLifecycle } from "./application/lifecycle";
import { viewOutbox } from "./adapters/uni/bridge";

/**
 * 应用装配：视图代次状态与逻辑侧 → 视图出站通道。
 * 原生 Session（block-runtime UTS）在 T10 存储适配落地前不直接 import，
 * 避免 H5/type-check 在未编译 UTS 时失败；逻辑侧唯一权威仍由 Works 承担。
 */
export function createApp() {
  const app = createSSRApp(App);
  app.config.globalProperties.$blockIsland = {
    lifecycle: appLifecycle,
    outbox: viewOutbox,
  };
  return {
    app,
  };
}
