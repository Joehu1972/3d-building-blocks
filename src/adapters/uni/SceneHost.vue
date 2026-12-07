<template>
  <view class="scene-host">
    <!-- @vue-ignore renderjs 模块方法在视图层注入，逻辑侧 TS 不声明该标识符 -->
    <view
      id="block-scene-root"
      class="scene-surface"
      :prop="packet"
      :change:prop="render.onHostPacket"
    />
    <text v-if="renderError" class="scene-error">{{ renderError }}</text>
  </view>
</template>

<script lang="ts">
import { defineComponent } from 'vue';
import { blockedProbeReport, runProbeSequence } from './probe.js';
import type { ProbeEnvironment } from './probe.js';
import type { ProbePort } from '../../ports/probe.js';

/**
 * renderjs 场景宿主：普通页面保持 <script setup>，本组件单独使用 Options API，
 * 以便 renderjs 通过 ownerInstance.callMethod('onViewMessage', envelope) 进入逻辑侧。
 * 视图只消费快照、上报语义消息，不持有作品权威，也不直接写 blocks。
 *
 * T02 原生探针装配：逻辑侧解析 block-runtime 并执行固定七步探针；
 * 视图侧只提供真实 getContext('webgl2') 能力。本机无 HBuilderX/JDK/设备，
 * 探针的“已通过”永远不来自本文件的静态存在，见 docs/validation/native-spike.md。
 */
export default defineComponent({
  name: 'SceneHost',
  props: {
    /** 逻辑侧受观察信封；每次递增 messageSeq，不依赖相同对象赋值触发通知。 */
    packet: { type: Object, default: null },
  },
  emits: ['view-message', 'render-error', 'probe-result'],
  data() {
    return {
      renderError: '',
      viewCapabilities: { webgl2: null as boolean | null },
    };
  },
  methods: {
    onViewMessage(envelope: unknown): void {
      const message = (envelope ?? {}) as {
        kind?: string;
        capabilities?: { webgl2?: boolean };
      };
      if (message.kind === 'native-probe-requested') {
        void this.runNativeProbe();
        return;
      }
      if (message.kind === 'view-ready' && message.capabilities) {
        this.viewCapabilities = {
          webgl2:
            typeof message.capabilities.webgl2 === 'boolean' ? message.capabilities.webgl2 : null,
        };
      }
      this.$emit('view-message', envelope);
    },
    onRenderError(reason: string): void {
      this.renderError = reason;
      this.$emit('render-error', reason);
    },
    /** 逻辑侧探针端口：把 UTS 同步函数包成 Promise；插件不可用时返回 null。 */
    nativeProbePort(): ProbePort | null {
      try {
        const bridge = uni as unknown as {
          requireNativePlugin?: (name: string) => Record<string, (...args: any[]) => any> | null;
        };
        const native = bridge.requireNativePlugin ? bridge.requireNativePlugin('block-runtime') : null;
        if (!native) return null;
        return {
          acquireProbe: async () => native.acquireProbe(),
          putMemoryProbe: async (key: string, value: string) => {
            native.putMemoryProbe(key, value);
          },
          getMemoryProbe: async (key: string) => native.getMemoryProbe(key),
          writeReadProbe: async (payload: string) => native.writeReadProbe(payload),
        };
      } catch {
        return null;
      }
    },
    /**
     * 执行固定七步探针并上报。组件本身无法证明“同进程逻辑重建”和“强杀宿主”，
     * 因此这两步在这里只能是 blocked；真机须由原生测试入口补充证据。
     */
    async runNativeProbe(): Promise<unknown> {
      const port = this.nativeProbePort();
      const environment: ProbeEnvironment = { webgl2: this.viewCapabilities.webgl2 };
      const report = port
        ? await runProbeSequence(port, environment)
        : blockedProbeReport('plugin-unavailable: block-runtime');
      this.$emit('probe-result', report);
      return report;
    },
  },
});
</script>

<script module="render" lang="renderjs">
/**
 * 视图层适配器（JS）：装载包内 IIFE，转发显式资源寿命消息，
 * 并把指针事件送入纯输入状态机（BlockRender.reduceInput）。
 * 只在视图侧计算预览/候选；提交经 ownerInstance.callMethod 以普通可序列化信封上报。
 * 具体 static/render URL 与 renderjs 事件/method 通道必须在真实 APK 中验证。
 */
const CANCEL_REASONS = [
  'SecondPointer',
  'PointerCancel',
  'LostCapture',
  'Tool',
  'Material',
  'Mode',
  'Work',
  'Back',
  'Background',
  'Layout',
  'Camera',
];

const BUILD_MODES = { place: 'MaterialReady', edit: 'EditIdle', observe: 'Observe' };

export default {
  data() {
    return {
      api: null,
      loading: false,
      failed: false,
      viewEpoch: 0,
      envelope: null,
      inputState: null,
      material: null,
      boundCanvas: null,
      handlers: null,
      webgl2: null,
    };
  },
  mounted() {
    this.loadLocalRender();
  },
  beforeUnmount() {
    this.disposeRender();
  },
  methods: {
    loadLocalRender() {
      if (this.loading || this.api) return;
      this.loading = true;
      const script = document.createElement('script');
      script.src = '/static/render/block-render.js';
      script.onload = () => {
        this.loading = false;
        this.api = window.BlockRender;
        if (!this.api || typeof this.api.prepare !== 'function') {
          this.fail('render-api-missing');
          return;
        }
        this.checkManifest()
          .then(() => this.mountCanvas())
          .catch((error) => this.fail(String(error && error.message ? error.message : error)));
      };
      script.onerror = () => {
        this.loading = false;
        this.fail('render-load-failed');
      };
      document.head.appendChild(script);
    },
    checkManifest() {
      if (typeof this.api.assertManifestCompatible !== 'function') {
        return Promise.reject(new Error('render-manifest-check-missing'));
      }
      if (typeof fetch !== 'function') {
        return Promise.reject(new Error('render-manifest-fetch-missing'));
      }
      return fetch('/static/render/manifest.json')
        .then((response) => {
          if (!response.ok) throw new Error('render-manifest-unavailable');
          return response.json();
        })
        .then((manifest) => {
          this.api.assertManifestCompatible(manifest);
        });
    },
    mountCanvas() {
      const root = document.getElementById('block-scene-root');
      if (!root) {
        this.fail('render-root-missing');
        return;
      }
      // T02 离线 WebGL2 探针：只认真实 getContext('webgl2')，失败明确报不支持，不暗退 WebGL1。
      this.webgl2 = this.detectWebgl2();
      if (this.webgl2 !== true) {
        this.fail('webgl2-unsupported');
        return;
      }
      const canvas = document.createElement('canvas');
      canvas.className = 'scene-canvas';
      root.appendChild(canvas);
      this.canvas = canvas;
      Promise.resolve(this.api.prepare(canvas))
        .then(() => {
          this.bindInput();
          this.emit({
            kind: 'view-ready',
            viewEpoch: this.viewEpoch,
            capabilities: { webgl2: this.webgl2 === true },
          });
        })
        .catch((error) => this.fail(String(error && error.message ? error.message : error)));
    },
    detectWebgl2() {
      try {
        const probe = document.createElement('canvas');
        const context = probe.getContext('webgl2');
        return context !== null;
      } catch (error) {
        return false;
      }
    },
    bindInput() {
      if (!this.canvas || this.boundCanvas === this.canvas) return;
      const canvas = this.canvas;
      canvas.style.touchAction = 'none';
      this.handlers = {
        down: (event) => this.onPointerDown(event),
        move: (event) => this.onPointerMove(event),
        up: (event) => this.onPointerUp(event),
        cancel: (event) => this.onPointerCancel(event),
        lost: (event) => this.onLostCapture(event),
      };
      canvas.addEventListener('pointerdown', this.handlers.down);
      canvas.addEventListener('pointermove', this.handlers.move);
      canvas.addEventListener('pointerup', this.handlers.up);
      canvas.addEventListener('pointercancel', this.handlers.cancel);
      canvas.addEventListener('lostpointercapture', this.handlers.lost);
      this.boundCanvas = canvas;
    },
    unbindInput() {
      if (!this.boundCanvas || !this.handlers) return;
      const canvas = this.boundCanvas;
      canvas.removeEventListener('pointerdown', this.handlers.down);
      canvas.removeEventListener('pointermove', this.handlers.move);
      canvas.removeEventListener('pointerup', this.handlers.up);
      canvas.removeEventListener('pointercancel', this.handlers.cancel);
      canvas.removeEventListener('lostpointercapture', this.handlers.lost);
      this.boundCanvas = null;
      this.handlers = null;
    },
    logicalPoint(event) {
      const rect = this.canvas.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    },
    pointerData(event) {
      return {
        pointerId: event.pointerId,
        p: this.logicalPoint(event),
        inScene: true,
        inTray: false,
        time: event.timeStamp || Date.now(),
      };
    },
    dispatch(event) {
      if (!this.api || !this.inputState) return;
      const out = this.api.reduceInput(this.inputState, event);
      this.inputState = out.state;
      for (let index = 0; index < out.effects.length; index += 1) {
        this.applyEffect(out.effects[index]);
      }
    },
    applyEffect(effect) {
      if (effect.kind === 'Preview') {
        this.updatePreview(effect);
        return;
      }
      if (effect.kind === 'Cancel') {
        this.api.clearPresented();
        this.api.setMoveSource(null);
        this.emit({ kind: 'gesture-cancelled', envelope: this.envelope, reason: effect.reason });
        return;
      }
      if (effect.kind === 'Submit') {
        this.emitEditRequest(effect);
        return;
      }
      if (effect.kind === 'Select') {
        // 回送完整信封，逻辑侧据此拒绝旧 view/work/authority 的迟到选择。
        this.emit({
          kind: 'block-selected',
          envelope: this.envelope,
          blockId: effect.blockId,
          block: this.inputState ? this.inputState.selectedBlock : null,
        });
        return;
      }
      if (effect.kind === 'Camera') {
        const pose = this.api.cameraCommand(effect.action, effect.delta);
        if (pose) this.emit({ kind: 'prefs-changed', patch: { camera: pose } });
        return;
      }
      if (effect.kind === 'Mode') {
        this.emit({ kind: 'input-mode', envelope: this.envelope, mode: effect.mode });
      }
    },
    updatePreview(effect) {
      if (!effect.at) {
        this.api.clearPresented();
        this.api.setMoveSource(null);
        return;
      }
      const gesture = this.inputState ? this.inputState.gesture : null;
      const moving = gesture !== null && gesture.kind === 'move';
      this.api.setMaterial(this.material);
      this.api.setMoveSource(moving ? gesture.originalBlock : null);
      this.api.resolvePreview(effect.at, {
        excludeBlockId: moving ? gesture.blockId : null,
        newBlockId: gesture !== null && gesture.kind === 'add' ? gesture.blockId : null,
        operationId: gesture !== null ? gesture.operationId : undefined,
      });
      // 呈现门控工程近似：真实渲染一帧后，才把该帧候选登记为 Presented。
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
          if (!this.api) return;
          const presented = this.api.lastPresentedToken();
          if (presented) this.dispatch({ kind: 'Presented', token: presented });
        });
      }
    },
    terminalCandidate(point) {
      const gesture = this.inputState ? this.inputState.gesture : null;
      const moving = gesture !== null && gesture.kind === 'move';
      return this.api.resolvePreview(point, {
        excludeBlockId: moving ? gesture.blockId : null,
        newBlockId: gesture !== null && gesture.kind === 'add' ? gesture.blockId : null,
        operationId: gesture !== null ? gesture.operationId : undefined,
      });
    },
    onPointerDown(event) {
      if (!this.api || !this.inputState) return;
      event.preventDefault();
      if (this.canvas && this.canvas.setPointerCapture) {
        try {
          this.canvas.setPointerCapture(event.pointerId);
        } catch (error) {
          // 不支持捕获时仍按普通 pointer 事件工作；lost capture 不会触发。
        }
      }
      this.dispatch({ kind: 'Down', pointer: this.pointerData(event) });
    },
    onPointerMove(event) {
      if (!this.api || !this.inputState) return;
      event.preventDefault();
      this.dispatch({ kind: 'Move', pointer: this.pointerData(event) });
    },
    onPointerUp(event) {
      if (!this.api || !this.inputState) return;
      event.preventDefault();
      const pointer = this.pointerData(event);
      // 松手时立即按终点重算候选；只有与最后呈现 token 完全一致才提交。
      const candidate = this.terminalCandidate(pointer.p);
      this.dispatch({ kind: 'Up', pointer, candidate, qInScene: pointer.inScene });
    },
    onPointerCancel(event) {
      this.dispatch({ kind: 'Cancel', reason: 'PointerCancel' });
    },
    onLostCapture(event) {
      this.dispatch({ kind: 'Cancel', reason: 'LostCapture' });
    },
    emitEditRequest(effect) {
      const token = effect.candidate;
      const envelope = this.envelope || {};
      this.emit({
        kind: 'edit-request',
        protocolVersion: 1,
        processSessionId: envelope.processSessionId || '',
        authorityEpoch: envelope.authorityEpoch || 0,
        viewEpoch: token.viewEpoch,
        workId: token.workId,
        requestId: `${effect.operationId}:${token.workRev}`,
        modeEpoch: token.modeEpoch,
        messageSeq: envelope.messageSeq || 0,
        operationId: effect.operationId,
        operationSeq: this.inputState ? this.inputState.sequence : 0,
        expectedWorkRev: token.workRev,
        intent: effect.intent,
        candidateId: token.candidateId,
        presented: {
          candidateId: token.candidateId,
          workId: token.workId,
          workRev: token.workRev,
          viewEpoch: token.viewEpoch,
          modeEpoch: token.modeEpoch,
          cameraEpoch: token.cameraEpoch,
          layoutEpoch: token.layoutEpoch,
          surfaceId: token.surfaceId,
          level: token.level,
          after: token.after,
          contacts: token.contacts,
          status: token.status,
        },
      });
    },
    initInput(prefs, envelope, document) {
      if (!this.api) return;
      this.material = prefs && prefs.material ? prefs.material : null;
      this.api.setMaterial(this.material);
      // 继续位置里的选中块也随快照进入场景输入状态，避免重开作品后 UI/场景不一致。
      let selectedBlock = null;
      if (
        prefs &&
        typeof prefs.selectedBlockId === 'string' &&
        document &&
        Array.isArray(document.blocks)
      ) {
        selectedBlock = document.blocks.find((block) => block.blockId === prefs.selectedBlockId) || null;
      }
      const prefMode = prefs && prefs.mode ? prefs.mode : 'place';
      const mode = selectedBlock && prefMode === 'edit' ? 'Selected' : BUILD_MODES[prefMode] || 'MaterialReady';
      this.inputState = this.api.createInputState(mode, {
        workId: envelope && envelope.workId ? envelope.workId : '',
        selectedBlock,
        material: this.material,
      });
    },
    onHostPacket(packet) {
      if (!packet || !this.api) return;
      if (packet.envelope) this.envelope = packet.envelope;
      this.viewEpoch = packet.envelope ? packet.envelope.viewEpoch : this.viewEpoch;
      const kind = packet.kind;
      if (kind === 'open-snapshot' || kind === 'activate') {
        const document = packet.document;
        const prefs = packet.resumePrefs;
        if (document && prefs) {
          this.api.activate(document, prefs);
          this.api.setQuality(packet.quality === 'low' ? 'low' : 'high');
          this.initInput(prefs, packet.envelope, document);
        }
        return;
      }
      if (kind === 'replace' && packet.document) {
        this.api.replace(packet.document);
        if (this.inputState) this.dispatch({ kind: 'Cancel', reason: 'Mode' });
        return;
      }
      if (kind === 'suspend') {
        this.api.suspend();
        return;
      }
      if (kind === 'dispose') {
        this.disposeRender();
        return;
      }
      if (kind === 'cancel-gesture') {
        const reason = CANCEL_REASONS.indexOf(packet.reason) >= 0 ? packet.reason : 'Tool';
        this.dispatch({ kind: 'Cancel', reason });
        return;
      }
      if (kind === 'camera-command') {
        this.dispatch({ kind: 'CameraCommand', action: packet.action });
        return;
      }
      if (kind === 'tool') {
        this.dispatch({ kind: 'Tool', tool: packet.tool });
        return;
      }
      if (kind === 'pick-material' && packet.material) {
        this.material = packet.material;
        this.api.setMaterial(this.material);
        this.dispatch({ kind: 'PickMaterial', material: packet.material });
        return;
      }
      if (kind === 'enter-observe') {
        this.dispatch({ kind: 'EnterObserve' });
        return;
      }
      if (kind === 'enter-edit') {
        this.dispatch({ kind: 'EnterEdit' });
        return;
      }
      if (kind === 'return-build') {
        this.dispatch({ kind: 'ReturnBuild' });
        return;
      }
      if (kind === 'select' && packet.block) {
        this.dispatch({ kind: 'Select', block: packet.block });
        return;
      }
      if (kind === 'move-selected') {
        this.dispatch({ kind: 'MoveSelected' });
        return;
      }
      if (kind === 'layout') {
        this.dispatch({ kind: 'Layout' });
        return;
      }
      if (kind === 'background') {
        this.dispatch({ kind: 'Background' });
        return;
      }
      if (kind === 'back') {
        this.dispatch({ kind: 'Back' });
        return;
      }
      if (kind === 'switch-work') {
        this.dispatch({ kind: 'SwitchWork', workId: packet.workId });
        return;
      }
      if (kind === 'commit-result') {
        if (packet.document) this.api.replace(packet.document);
        this.api.clearPresented();
        this.api.setMoveSource(null);
        this.dispatch({ kind: 'CommitResult', status: packet.status });
        return;
      }
      if (kind === 'quality') {
        if (this.api && typeof this.api.setQuality === 'function') {
          this.api.setQuality(packet.quality === 'low' ? 'low' : 'high');
        }
        return;
      }
      if (kind === 'native-probe') {
        // 逻辑侧执行原生探针；视图只报告真实 WebGL2 能力。
        this.emit({ kind: 'native-probe-requested' });
        return;
      }
    },
    disposeRender() {
      this.unbindInput();
      if (this.api && typeof this.api.dispose === 'function') this.api.dispose();
      this.api = null;
      this.inputState = null;
      if (this.canvas && this.canvas.parentNode) this.canvas.parentNode.removeChild(this.canvas);
      this.canvas = null;
    },
    fail(reason) {
      this.failed = true;
      this.emit({ kind: 'render-error', reason: reason });
    },
    emit(payload) {
      this.$ownerInstance.callMethod('onViewMessage', payload);
    },
  },
};
</script>

<style scoped>
.scene-host {
  position: absolute;
  inset: 0;
}
.scene-surface {
  width: 100%;
  height: 100%;
}
/* renderjs 动态插入的 canvas 没有 Vue scope 属性，须由宿主穿透匹配。 */
.scene-surface :deep(.scene-canvas) {
  display: block;
  width: 100%;
  height: 100%;
  touch-action: none;
}
.scene-error {
  position: absolute;
  left: 16rpx;
  bottom: 16rpx;
  color: #b00020;
  font-size: 24rpx;
}
</style>
