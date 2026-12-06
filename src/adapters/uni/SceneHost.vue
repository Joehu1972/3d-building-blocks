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
 * 视图层适配器（JS）：装载包内 IIFE，转发显式资源寿命消息。
 * 具体 static/render URL 必须在真实 APK 中验证；装载失败显示错误，不退回远端。
 */
export default {
  data() {
    return { api: null, loading: false, failed: false, viewEpoch: 0 };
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
        .then(() => this.emit({ kind: 'view-ready', viewEpoch: this.viewEpoch }))
        .catch((error) => this.fail(String(error && error.message ? error.message : error)));
    },
    onHostPacket(packet) {
      if (!packet || !this.api) return;
      this.viewEpoch = packet.envelope ? packet.envelope.viewEpoch : this.viewEpoch;
      const kind = packet.kind;
      if (kind === 'open-snapshot' || kind === 'activate') {
        const document = packet.document;
        const prefs = packet.resumePrefs;
        if (document && prefs) this.api.activate(document, prefs);
        return;
      }
      if (kind === 'replace' && packet.document) {
        this.api.replace(packet.document);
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
        this.emit({ kind: 'gesture-cancelled', reason: packet.reason || 'CancelGesture' });
      }
    },
    disposeRender() {
      if (this.api && typeof this.api.dispose === 'function') this.api.dispose();
      this.api = null;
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
.scene-error {
  position: absolute;
  left: 16rpx;
  bottom: 16rpx;
  color: #b00020;
  font-size: 24rpx;
}
</style>
