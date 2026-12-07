<template>
  <view class="shell">
    <view v-if="!runtimeReady" class="runtime-notice">
      <text class="runtime-notice__title">积木小岛</text>
      <text class="runtime-notice__text">
        本机运行时尚未连接：作品列表、保存与场景需要 Android 原生会话（block-runtime）接入后才会启用。
        这里不会显示伪造作品或编辑结果。
      </text>
    </view>

    <view v-if="view === 'library'" class="library-view" :style="libraryStyle">
      <view class="library-bar">
        <image class="app-logo" src="/static/logo.png" mode="aspectFit" />
        <text class="app-title">积木小岛</text>
        <button class="target-button" @click="showSettings = true">设置</button>
      </view>
      <text v-if="notice" class="notice">{{ notice }}</text>
      <WorkList
        :entries="entries"
        class="work-list-host"
        @create="onCreate"
        @open="onOpen"
        @request-delete="onRequestDelete"
        @confirm-delete="onConfirmDelete"
        @cancel-delete="onCancelDelete"
      />
    </view>

    <view v-else class="editor-view">
      <view class="scene-frame" :style="sceneStyle">
        <SceneHost :packet="scenePacket" @view-message="onSceneMessage" @render-error="onRenderError" />
      </view>
      <EditorPanel
        :state="ui"
        :layout="layout"
        :save-status="saveStatus"
        :page="page"
        :pulse="pulse"
        :reduce-motion="settings.reduceMotion"
        :companion="companion"
        :quality="settings.quality"
        @intent="onIntent"
        @page-change="onPageChange"
        @leave="leaveEditor"
      />
      <text v-if="notice" class="notice editor-notice">{{ notice }}</text>
    </view>

    <SettingsPanel
      v-if="showSettings"
      :settings="settings"
      @change="onSettingsChange"
      @close="showSettings = false"
    />
    <text v-if="runtimeBadge" class="runtime-badge">{{ runtimeBadge }}</text>
  </view>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue';
import { onLoad, onShow, onUnload } from '@dcloudio/uni-app';
import { History } from '../../domain/history.js';
import type { ResumePrefs, WorkDocument } from '../../domain/types.js';
import type { Envelope, EditRequest, EditResult } from '../../ports/protocol.js';
import type { SaveStatus } from '../../application/autosave.js';
import type { LibraryEntry } from '../../application/library.js';
import type { OpenWorkState } from '../../ports/session.js';
import type { Insets } from '../../features/editor/layout.js';
import { chooseLayout } from '../../features/editor/layout.js';
import { createUiState, reduceUi } from '../../features/editor/ui-state.js';
import type { UiIntent, UiState } from '../../features/editor/ui-state.js';
import { applySceneUiMessage } from '../../features/editor/scene-sync.js';
import type { SceneUiExpectation, SceneUiMessage } from '../../features/editor/scene-sync.js';
import { Feedback, appSettings } from '../../features/feedback/feedback.js';
import type { AppSettings, FeedbackEvent } from '../../features/feedback/feedback.js';
import { shellRuntime } from '../../features/runtime.js';
import type { ShellEditAction, ShellRuntime } from '../../features/runtime.js';
import { viewOutbox } from '../../adapters/uni/bridge.js';
import { createLocalAudioSink } from '../../features/feedback/audio.js';
import WorkList from '../../features/library/WorkList.vue';
import EditorPanel from '../../features/editor/EditorPanel.vue';
import SettingsPanel from '../../features/settings/SettingsPanel.vue';
import SceneHost from '../../adapters/uni/SceneHost.vue';

/**
 * 根页面壳：
 * - 列表/编辑两视图；场景组件只经显式 activate/suspend 消息准备与释放，历史由 Works 持有；
 * - WorkList 只发 Create/Open/RequestDelete/ConfirmDelete/CancelDelete；
 * - Settings 只改声音/减弱动效；feedback 只订阅新的 accepted operationId；
 * - 原生会话未安装时如实显示不可用，不伪造作品。
 */
const runtimeRef = ref<ShellRuntime | null>(shellRuntime());
const runtimeReady = ref(runtimeRef.value !== null);
const view = ref<'library' | 'editor'>('library');
const entries = ref<LibraryEntry[]>([]);
const ui = ref<UiState>(createUiState());
const layout = ref(chooseLayout(390, 844, { top: 0, right: 0, bottom: 0, left: 0 }));
const currentWorkId = ref<string | null>(null);
const saveStatus = ref<SaveStatus>('saved');
const page = ref(0);
const showSettings = ref(false);
const settings = ref<AppSettings>(appSettings.get());
const scenePacket = ref<Record<string, any> | undefined>(undefined);
const pulse = ref(0);
const companion = ref<'idle' | 'happy'>('idle');
const notice = ref('');
const runtimeSettled = ref(false);
const runtimeError = ref('');
let sequence = 0;
const unsubscribers: Array<() => void> = [];
const audio = createLocalAudioSink();
let companionTimer: ReturnType<typeof setTimeout> | null = null;
let companionSoundTimer: ReturnType<typeof setTimeout> | null = null;

const feedback = new Feedback({
  sink: {
    visual: (event: FeedbackEvent) => {
      pulse.value += 1;
      if (!event.companion) return;
      // 伙伴反应 <1s：立即切换表情，900ms 后回到待机；reduceMotion 只去掉弹跳。
      companion.value = 'happy';
      if (companionTimer) clearTimeout(companionTimer);
      companionTimer = setTimeout(() => {
        companion.value = 'idle';
        companionTimer = null;
      }, 900);
    },
    // 仅新的 accepted 编辑播放本地自制短音；静音由 Feedback 计划层拦截。
    sound: (_operationId: string, plan) => {
      audio.playPlace();
      if (!plan.companion) return;
      if (companionSoundTimer) clearTimeout(companionSoundTimer);
      companionSoundTimer = setTimeout(() => {
        audio.playCompanion();
        companionSoundTimer = null;
      }, plan.companionDelayMs);
    },
  },
  settings: settings.value,
});

const libraryStyle = computed(() => ({
  paddingTop: `${layout.value.safeArea.y}px`,
  paddingBottom: '8px',
  boxSizing: 'border-box' as const,
}));

const sceneStyle = computed(() => ({
  position: 'absolute' as const,
  left: `${layout.value.sceneRect.x}px`,
  top: `${layout.value.sceneRect.y}px`,
  width: `${layout.value.sceneRect.width}px`,
  height: `${layout.value.sceneRect.height}px`,
}));

/**
 * 状态区分：内存 Session（H5/无插件）必须显式标注为降级，不能显示成原生通过；
 * 原生 Session 的存储状态也按 `storageLabel` 显示“原生双代文件”或“内存（降级，非原生 G0）”。
 * 原生双代路径尚未在真机 APK 验证，徽标只描述装配选择，不是 G0 证据。
 */
const runtimeBadge = computed(() => {
  const status = runtimeRef.value?.describe();
  if (!status) return '';
  if (!runtimeSettled.value) return '运行时准备中…';
  if (runtimeError.value) return `运行时未就绪：${runtimeError.value}`;
  if (status.session.kind === 'in-memory') {
    return '内存检查点（降级，非原生 G0）';
  }
  return `原生检查点 · ${status.storageLabel}`;
});

function measureLayout(): void {
  try {
    const info = uni.getSystemInfoSync();
    const insets: Insets = {
      top: info.safeAreaInsets?.top ?? info.statusBarHeight ?? 0,
      right: info.safeAreaInsets?.right ?? 0,
      bottom: info.safeAreaInsets?.bottom ?? 0,
      left: info.safeAreaInsets?.left ?? 0,
    };
    layout.value = chooseLayout(info.windowWidth ?? 390, info.windowHeight ?? 844, insets);
  } catch {
    layout.value = chooseLayout(390, 844, { top: 0, right: 0, bottom: 0, left: 0 });
  }
}

function envelopeFor(workId: string): Envelope {
  const runtime = runtimeRef.value;
  const lease = runtime ? runtime.lease() : { processSessionId: 'unavailable', authorityEpoch: 0 };
  sequence += 1;
  return {
    protocolVersion: 1,
    processSessionId: lease.processSessionId,
    authorityEpoch: lease.authorityEpoch,
    viewEpoch: runtime ? runtime.viewEpoch() : 1,
    workId,
    requestId: `ui-${sequence}`,
    modeEpoch: runtime ? runtime.modeEpoch(workId) : 1,
    messageSeq: sequence,
  };
}

function sendScene(kind: string, extra: Record<string, unknown> = {}): void {
  const workId = currentWorkId.value;
  if (!workId) return;
  scenePacket.value = { kind, envelope: envelopeFor(workId), ...extra };
}

function prepareScene(document: WorkDocument, resumePrefs: ResumePrefs): void {
  sendScene('activate', { document, resumePrefs, quality: settings.value.quality });
}

function resendSnapshot(): void {
  const runtime = runtimeRef.value;
  const workId = currentWorkId.value;
  if (!runtime || !workId) return;
  try {
    const state = runtime.state(workId);
    prepareScene(state.document, state.resumePrefs);
  } catch {
    // 作品已关闭时忽略迟到重建请求。
  }
}

async function refreshList(): Promise<void> {
  const runtime = runtimeRef.value;
  if (!runtime) {
    entries.value = [];
    return;
  }
  try {
    entries.value = [...(await runtime.list())];
  } catch {
    notice.value = '作品列表读取失败，可稍后重建索引。';
  }
}

function bindRuntime(runtime: ShellRuntime): void {
  unsubscribers.push(
    runtime.subscribe((event) => {
      // 只把新的 accepted operationId 交给反馈层；prefs 不产生成功反馈。
      if (event.kind === 'accepted' && event.result.status === 'accepted') {
        feedback.handle({ kind: 'accepted', operationId: event.operationId, result: event.result });
      } else if (event.kind !== 'accepted') {
        feedback.handle(event);
      }
    })
  );
  unsubscribers.push(
    runtime.subscribeSave((workId, status) => {
      if (workId === currentWorkId.value) saveStatus.value = status;
    })
  );
}

function bindLifecycle(): void {
  unsubscribers.push(
    viewOutbox.subscribe((message) => {
      if (message.kind !== 'lifecycle') return;
      const payload = message.payload as { phase?: string };
      if (payload.phase === 'background') void onAppBackground();
      if (payload.phase === 'foreground') onAppForeground();
    })
  );
}

function onAppBackground(): void {
  if (view.value !== 'editor') return;
  sendScene('background');
  sendScene('suspend');
  const runtime = runtimeRef.value;
  const workId = currentWorkId.value;
  if (runtime && workId) {
    void runtime.leave(workId).catch(() => {
      saveStatus.value = 'unsaved';
    });
  }
}

function onAppForeground(): void {
  void refreshList();
  if (view.value === 'editor') resendSnapshot();
}

function enterEditor(state: OpenWorkState): void {
  currentWorkId.value = state.document.workId;
  const selected =
    state.resumePrefs.selectedBlockId !== null
      ? state.document.blocks.find((block) => block.blockId === state.resumePrefs.selectedBlockId) ?? null
      : null;
  ui.value = createUiState({
    mode: state.resumePrefs.mode,
    material: state.resumePrefs.material,
    selected,
    canUndo: History.canUndo(state.history),
    canRedo: History.canRedo(state.history),
  });
  ui.value = reduceUi(ui.value, {
    kind: 'Decision',
    status: 'accepted',
    workRev: state.document.workRev,
    canUndo: ui.value.canUndo,
    canRedo: ui.value.canRedo,
  }).state;
  page.value = 0;
  saveStatus.value = 'saved';
  notice.value = '';
  view.value = 'editor';
  showSettings.value = false;
  prepareScene(state.document, state.resumePrefs);
}

async function onCreate(): Promise<void> {
  const runtime = runtimeRef.value;
  if (!runtime) {
    notice.value = '本机运行时未连接，无法新建作品。';
    return;
  }
  const outcome = await runtime.create();
  if (outcome.status === 'created') {
    await refreshList();
    enterEditor(outcome.state);
  } else {
    notice.value = `新建失败：${outcome.reason}`;
  }
}

async function onOpen(workId: string): Promise<void> {
  const runtime = runtimeRef.value;
  if (!runtime) return;
  const outcome = await runtime.open(workId);
  if (outcome.status === 'ok' || outcome.status === 'fallback') {
    enterEditor(outcome.state);
    return;
  }
  notice.value = `无法打开作品：${outcome.status}（保留异常占位，不自动清空）`;
  await refreshList();
}

function onRequestDelete(_workId: string): void {
  // 先只显示确认，不改卡片；真正提交在 ConfirmDelete。
}

function onCancelDelete(): void {
  // 取消不发删除请求，卡片与历史保持原样。
}

async function onConfirmDelete(workId: string): Promise<void> {
  const runtime = runtimeRef.value;
  if (!runtime) return;
  const requestId = `delete-${workId}-${Date.now()}`;
  const outcome = await runtime.deleteConfirmed(workId, requestId);
  if (outcome.status === 'deleted') {
    entries.value = entries.value.filter((entry) => entry.workId !== workId);
  } else {
    notice.value = '删除失败：作品、历史与保存状态保持不变，可重试。';
  }
}

async function leaveEditor(): Promise<void> {
  const workId = currentWorkId.value;
  sendScene('suspend');
  const runtime = runtimeRef.value;
  if (runtime && workId) {
    try {
      await runtime.leave(workId);
    } catch {
      saveStatus.value = 'unsaved';
    }
  }
  currentWorkId.value = null;
  scenePacket.value = undefined;
  ui.value = createUiState();
  view.value = 'library';
  await refreshList();
}

function persistPrefs(): void {
  const runtime = runtimeRef.value;
  const workId = currentWorkId.value;
  if (!runtime || !workId) return;
  void runtime
    .updatePrefs(workId, {
      mode: ui.value.mode,
      selectedBlockId: ui.value.selectedBlockId,
      material: ui.value.material,
    })
    .catch(() => {
      // 偏好保存失败只影响继续位置，不影响作品内容与历史。
    });
}

async function runRuntimeEdit(action: ShellEditAction): Promise<void> {
  const runtime = runtimeRef.value;
  const workId = currentWorkId.value;
  if (!runtime || !workId) return;
  try {
    const result = await runtime.edit(workId, action);
    applyEditResult(result);
  } catch {
    saveStatus.value = 'unsaved';
  }
}

function applyEditResult(result: EditResult): void {
  if (result.status === 'accepted') {
    const stillThere =
      ui.value.selectedBlockId === null ||
      result.document.blocks.some((block) => block.blockId === ui.value.selectedBlockId);
    const removedBlockId =
      !stillThere && ui.value.selectedBlockId !== null ? ui.value.selectedBlockId : undefined;
    ui.value = reduceUi(ui.value, {
      kind: 'Decision',
      status: 'accepted',
      workRev: result.workRev,
      canUndo: result.canUndo,
      canRedo: result.canRedo,
      removedBlockId,
    }).state;
  }
  // 同一轮 Vue 更新只会传递最后一次 prop 赋值，结果与快照必须一起发送。
  sendScene('commit-result', {
    status: result.status,
    ...(result.status === 'accepted' ? { document: result.document } : {}),
  });
}

async function onIntent(intent: UiIntent): Promise<void> {
  switch (intent.kind) {
    case 'PickMaterial':
      sendScene('pick-material', {
        material: {
          typeId: intent.typeId,
          colorId: intent.colorId,
          rotationQuarterTurns: intent.rotationQuarterTurns,
        },
      });
      break;
    case 'EnterEdit':
      sendScene('enter-edit');
      break;
    case 'EnterObserve':
      sendScene('enter-observe');
      break;
    case 'ReturnBuild':
      sendScene('return-build');
      break;
    case 'MoveSelected':
      sendScene('move-selected');
      break;
    case 'Cancel':
      sendScene('cancel-gesture', { reason: 'Tool' });
      break;
    case 'Undo':
      await runRuntimeEdit({ kind: 'Undo' });
      break;
    case 'Redo':
      await runRuntimeEdit({ kind: 'Redo' });
      break;
    case 'RecolorSelected':
      await runRuntimeEdit({
        kind: 'Recolor',
        blockId: ui.value.selectedBlockId ?? undefined,
        colorId: intent.colorId,
      });
      break;
    case 'RotateSelected':
      await runRuntimeEdit({ kind: 'Rotate', blockId: ui.value.selectedBlockId ?? undefined });
      break;
    case 'RemoveSelected':
      await runRuntimeEdit({ kind: 'Remove', blockId: ui.value.selectedBlockId ?? undefined });
      break;
    case 'Select': {
      // 预恢复继续位置时，把逻辑侧已选块同步给场景输入状态；不产生编辑。
      const runtime = runtimeRef.value;
      const workId = currentWorkId.value;
      if (runtime && workId) {
        try {
          const block = runtime
            .state(workId)
            .document.blocks.find((candidate) => candidate.blockId === intent.blockId);
          if (block) sendScene('select', { block });
        } catch {
          // 作品已关闭时忽略迟到选择。
        }
      }
      break;
    }
    default:
      break;
  }

  const out = reduceUi(ui.value, intent);
  ui.value = out.state;
  persistPrefs();
}

function onPageChange(next: number): void {
  page.value = next;
}

/**
 * 场景选中/模式回送：先核对 session/authority/view/work，再只改 UI 状态。
 * 不调用 Works、不写 blocks；Works 仍是唯一编辑权威。
 */
function applySceneUi(message: SceneUiMessage): void {
  const runtime = runtimeRef.value;
  const workId = currentWorkId.value;
  if (!runtime || !workId) return;
  const lease = runtime.lease();
  const expectation: SceneUiExpectation = {
    processSessionId: lease.processSessionId,
    authorityEpoch: lease.authorityEpoch,
    viewEpoch: runtime.viewEpoch(),
    workId,
  };
  const result = applySceneUiMessage(ui.value, message, expectation, (blockId) => {
    try {
      return runtime.state(workId).document.blocks.find((block) => block.blockId === blockId) ?? null;
    } catch {
      return null;
    }
  });
  if (!result.applied) return;
  ui.value = result.state;
  // 选择/模式属于继续偏好，不是作品编辑：只推进 prefsSeq，不改 workRev/历史。
  persistPrefs();
}

function onSceneMessage(payload: unknown): void {
  const message = payload as {
    kind?: string;
    reason?: string;
    patch?: Partial<ResumePrefs>;
  };
  switch (message.kind) {
    case 'edit-request':
      void submitSceneRequest(payload as unknown as EditRequest);
      break;
    case 'prefs-changed':
      if (message.patch) {
        const runtime = runtimeRef.value;
        const workId = currentWorkId.value;
        if (runtime && workId) void runtime.updatePrefs(workId, message.patch).catch(() => undefined);
      }
      break;
    case 'block-selected':
    case 'input-mode':
      applySceneUi(payload as SceneUiMessage);
      break;
    case 'view-ready':
      resendSnapshot();
      break;
    case 'render-error':
      notice.value = '场景渲染不可用：' + (message.reason ?? 'unknown');
      break;
    default:
      break;
  }
}

async function submitSceneRequest(request: EditRequest): Promise<void> {
  const runtime = runtimeRef.value;
  const workId = currentWorkId.value;
  if (!runtime || !workId) return;
  try {
    const result = await runtime.submitSceneRequest(workId, request);
    applyEditResult(result);
  } catch {
    saveStatus.value = 'unsaved';
  }
}

function onRenderError(reason: string): void {
  notice.value = '场景渲染不可用：' + reason;
}

function onSettingsChange(patch: Partial<AppSettings>): void {
  settings.value = appSettings.set(patch);
  feedback.setSettings(settings.value);
  if (view.value === 'editor') sendScene('quality', { quality: settings.value.quality });
}

function onLayoutChanged(): void {
  measureLayout();
  // 重排只更新投影/布局代次；先取消旧触点由场景侧 layout 消息完成。
  ui.value = reduceUi(ui.value, { kind: 'LayoutChanged' }).state;
  sendScene('layout');
}

const resizeHandler = (): void => onLayoutChanged();

function teardown(): void {
  for (const unsubscribe of unsubscribers) {
    try {
      unsubscribe();
    } catch {
      // 清理失败不影响退出。
    }
  }
  unsubscribers.length = 0;
  if (companionTimer) {
    clearTimeout(companionTimer);
    companionTimer = null;
  }
  if (companionSoundTimer) {
    clearTimeout(companionSoundTimer);
    companionSoundTimer = null;
  }
  audio.dispose();
  companion.value = 'idle';
  try {
    uni.offWindowResize(resizeHandler);
  } catch {
    // H5/旧宿主可能不支持，忽略。
  }
}

function syncRuntime(): void {
  runtimeRef.value = shellRuntime();
  runtimeReady.value = runtimeRef.value !== null;
  if (!runtimeRef.value) return;
  void runtimeRef.value
    .whenReady()
    .then(() => {
      runtimeSettled.value = true;
    })
    .catch((error: unknown) => {
      runtimeError.value = error instanceof Error ? error.message : String(error);
      runtimeSettled.value = true;
      notice.value = `本机运行时初始化失败：${runtimeError.value}`;
    });
}

onLoad(() => {
  syncRuntime();
  measureLayout();
  if (runtimeRef.value) bindRuntime(runtimeRef.value);
  bindLifecycle();
  try {
    uni.onWindowResize(resizeHandler);
  } catch {
    // 无 resize 通道时仍使用启动时尺寸。
  }
  void refreshList();
});

onShow(() => {
  syncRuntime();
  void refreshList();
});

onUnload(teardown);
onUnmounted(teardown);

defineExpose({ onIntent, onCreate, onOpen, leaveEditor, onLayoutChanged });
</script>

<style scoped>
.shell {
  position: fixed;
  inset: 0;
  background: #f6efe3;
  color: #3d3328;
}
.runtime-notice {
  position: absolute;
  left: 16px;
  right: 16px;
  top: 16px;
  z-index: 30;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px 16px;
  border-radius: 12px;
  background: #fff3d6;
  color: #6b4a10;
}
.runtime-notice__title {
  font-size: 18px;
  font-weight: 600;
}
.runtime-notice__text {
  font-size: 13px;
  line-height: 1.5;
}
.library-view {
  display: flex;
  flex-direction: column;
  height: 100%;
  box-sizing: border-box;
}
.library-bar {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 16px 0;
}
.app-logo {
  width: 40px;
  height: 40px;
  border-radius: 10px;
  flex: none;
}
.app-title {
  flex: 1;
  font-size: 24px;
  font-weight: 700;
  color: #3d3328;
}
.work-list-host {
  flex: 1;
  min-height: 0;
}
.notice {
  margin: 8px 16px 0;
  padding: 10px 12px;
  border-radius: 10px;
  background: #fff3d6;
  color: #6b4a10;
  font-size: 13px;
}
.editor-view {
  position: absolute;
  inset: 0;
  overflow: hidden;
}
.scene-frame {
  overflow: hidden;
  background: #dceef7;
  border-radius: 12px;
}
.editor-notice {
  position: absolute;
  left: 16px;
  bottom: 16px;
  right: 16px;
  z-index: 15;
}
.target-button {
  min-width: 48px;
  min-height: 48px;
  padding: 0 14px;
  border-radius: 12px;
  border: none;
  background: #f3e8d6;
  color: #4a3b2a;
  font-size: 15px;
  line-height: 48px;
}
.runtime-badge {
  position: absolute;
  left: 8px;
  bottom: 8px;
  z-index: 40;
  max-width: 60%;
  padding: 3px 8px;
  border-radius: 8px;
  background: rgba(61, 51, 40, 0.72);
  color: #fff8ea;
  font-size: 11px;
  line-height: 1.4;
  pointer-events: none;
}
</style>
