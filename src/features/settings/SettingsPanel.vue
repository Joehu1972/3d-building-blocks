<template>
  <view class="settings-mask" @click="emit('close')">
    <view class="settings-panel" @click.stop>
      <text class="settings-panel__title">设置</text>

      <button class="target-row" @click="toggle('sound')">
        <text>声音</text>
        <text>{{ settings.sound ? '开' : '关（保留视觉反馈）' }}</text>
      </button>

      <button class="target-row" @click="toggle('reduceMotion')">
        <text>减弱动效</text>
        <text>{{ settings.reduceMotion ? '开（保留结果）' : '关' }}</text>
      </button>

      <button class="target-row" @click="toggleQuality">
        <text>画面质量</text>
        <text>{{ settings.quality === 'low' ? '低（只减装饰/阴影/分辨率）' : '高' }}</text>
      </button>

      <text class="settings-panel__note">
        默认不震动。落位与伙伴音效均为包内自制短音，静音只去声音、保留完整视觉；低质量不减触点、规则精度和轮廓。
      </text>

      <button class="target-row primary" @click="emit('close')">完成</button>
    </view>
  </view>
</template>

<script setup lang="ts">
import type { AppSettings } from '../feedback/feedback.js';

/** 设置只改声音/减弱动效，不影响作品、历史或保存水位。 */
const props = defineProps<{ settings: AppSettings }>();

const emit = defineEmits<{
  (event: 'change', patch: Partial<AppSettings>): void;
  (event: 'close'): void;
}>();

function toggle(key: 'sound' | 'reduceMotion'): void {
  emit('change', { [key]: !props.settings[key] });
}

function toggleQuality(): void {
  emit('change', { quality: props.settings.quality === 'low' ? 'high' : 'low' });
}

defineExpose({ toggle, toggleQuality });
</script>

<style scoped>
.settings-mask {
  position: fixed;
  inset: 0;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  box-sizing: border-box;
  background: rgba(40, 30, 20, 0.36);
}
.settings-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: min(420px, 100%);
  max-height: 100%;
  overflow: auto;
  padding: 20px;
  box-sizing: border-box;
  border-radius: 18px;
  background: #fffdf8;
}
.settings-panel__title {
  font-size: 20px;
  font-weight: 600;
  color: #3d3328;
}
.settings-panel__note {
  font-size: 12px;
  color: #8a7d70;
  line-height: 1.5;
}
.target-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 48px;
  padding: 0 14px;
  border-radius: 12px;
  border: none;
  background: #f3e8d6;
  color: #4a3b2a;
  font-size: 15px;
}
.target-row.primary {
  background: #f4b860;
  color: #3d2a10;
}
</style>
