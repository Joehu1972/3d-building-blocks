<script setup lang="ts">
import { onLaunch, onShow, onHide } from "@dcloudio/uni-app";
import { appLifecycle } from "./application/lifecycle";
import { appSettings } from "./features/feedback/feedback";
import { viewOutbox } from "./adapters/uni/bridge";

/**
 * 生命周期只提升/记录视图代次并发出普通可序列化消息：
 * - 同进程前后台不清历史；
 * - 视图重建/context 丢失只提升 viewEpoch，历史仍在逻辑侧；
 * - 声音/减弱动效设置随 launch 广播当前值，页面不各自维护第二份权威。
 * 原生检查点恢复（同进程 vs 进程重启）由 RecoveryCoordinator 在取得 Session 后接入。
 */
onLaunch(() => {
  appLifecycle.reset();
  viewOutbox.send("lifecycle", { phase: "launch", viewEpoch: appLifecycle.viewEpoch });
  viewOutbox.send("settings", appSettings.get());
});
onShow(() => {
  viewOutbox.send("lifecycle", { phase: "foreground", viewEpoch: appLifecycle.viewEpoch });
});
onHide(() => {
  viewOutbox.send("lifecycle", { phase: "background", viewEpoch: appLifecycle.viewEpoch });
});
</script>
<style></style>
