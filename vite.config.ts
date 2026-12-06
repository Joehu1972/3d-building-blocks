import { defineConfig } from "vite";
import type { Plugin } from "vite";
import uni from "@dcloudio/vite-plugin-uni";
import { inlineRemoteCssAssets } from "./src/config/offline-css";

/**
 * 构建产物离线守卫：uni-app H5 编译器会把框架阴影图写成 cdn.dcloud.net.cn 远端 URL。
 * 正式包不允许运行时远端依赖，因此构建后统一内联；仍有远端 url() 时直接让构建失败。
 * 实现见 src/config/offline-css.ts，纯测试见 tests/contracts/assets.test.mjs。
 */
function offlineCssPlugin(): Plugin {
  return {
    name: "block-island-offline-css",
    apply: "build",
    generateBundle(_options, bundle) {
      for (const entry of Object.values(bundle)) {
        if (entry.type !== "asset" || !entry.fileName.endsWith(".css")) continue;
        const source =
          typeof entry.source === "string"
            ? entry.source
            : new TextDecoder().decode(entry.source);
        const result = inlineRemoteCssAssets(source);
        if (result.remainingRemote.length > 0) {
          this.error(
            `offline-css: remote runtime assets remain in ${entry.fileName}: ${result.remainingRemote.join(", ")}`
          );
        }
        if (result.replaced > 0) {
          entry.source = result.css;
        }
      }
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [uni(), offlineCssPlugin()],
});
