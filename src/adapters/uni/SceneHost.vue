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

/**
 * renderjs 场景宿主：普通页面保持 <script setup>，本组件单独使用 Options API，
 * 以便 renderjs 通过 ownerInstance.callMethod('onViewMessage', envelope) 进入逻辑侧。
 * 视图只消费快照、上报语义消息，不持有作品权威，也不直接写 blocks。
 */
export default defineComponent({
  name: 'SceneHost',
  props: {
    /** 逻辑侧受观察信封；每次递增 messageSeq，不依赖相同对象赋值触发通知。 */
    packet: { type: Object, default: null },
  },
  emits: ['view-message', 'render-error'],
  data() {
    return { renderError: '' };
  },
  methods: {
    onViewMessage(envelope: unknown): void {
      this.$emit('view-message', envelope);
    },
    onRenderError(reason: string): void {
      this.renderError = reason;
      this.$emit('render-error', reason);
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
      const canvas = document.createElement('canvas');
      canvas.className = 'scene-canvas';
      root.appendChild(canvas);
      this.canvas = canvas;
      Promise.resolve(this.api.prepare(canvas))
        .then(() => {
          this.bindInput();
          this.emit({ kind: 'view-ready', viewEpoch: this.viewEpoch });
        })
        .catch((error) => this.fail(String(error && error.message ? error.message : error)));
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
        this.emit({ kind: 'gesture-cancelled', reason: effect.reason });
        return;
      }
      if (effect.kind === 'Submit') {
        this.emitEditRequest(effect);
        return;
      }
      if (effect.kind === 'Select') {
        this.emit({ kind: 'block-selected', blockId: effect.blockId });
        return;
      }
      if (effect.kind === 'Camera') {
        const pose = this.api.cameraCommand(effect.action, effect.delta);
        if (pose) this.emit({ kind: 'prefs-changed', patch: { camera: pose } });
        return;
      }
      if (effect.kind === 'Mode') {
        this.emit({ kind: 'input-mode', mode: effect.mode });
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
    initInput(prefs, envelope) {
      if (!this.api) return;
      this.material = prefs && prefs.material ? prefs.material : null;
      this.api.setMaterial(this.material);
      const mode = BUILD_MODES[prefs && prefs.mode ? prefs.mode : 'place'] || 'MaterialReady';
      this.inputState = this.api.createInputState(mode, {
        workId: envelope && envelope.workId ? envelope.workId : '',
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
          this.initInput(prefs, packet.envelope);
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
        this.api.clearPresented();
        this.api.setMoveSource(null);
        this.dispatch({ kind: 'CommitResult', status: packet.status });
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
.scene-canvas {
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
