<template>
  <view class="editor-panel">
    <view class="toolbar" :style="toolbarStyle">
      <view class="mode-row">
        <button
          class="target-button"
          :class="{ active: state.mode === 'place' }"
         
          @click="armPlace"
        >
          {{ MODE_LABELS.place }}
        </button>
        <button
          class="target-button"
          :class="{ active: state.mode === 'edit' }"
         
          @click="emitIntent({ kind: 'EnterEdit' })"
        >
          {{ MODE_LABELS.edit }}
        </button>
        <button
          class="target-button"
          :class="{ active: state.mode === 'observe' }"
         
          @click="emitIntent({ kind: 'EnterObserve' })"
        >
          {{ MODE_LABELS.observe }}
        </button>
        <button
          v-if="state.mode === 'observe'"
          class="target-button"
         
          @click="emitIntent({ kind: 'ReturnBuild' })"
        >
          回到搭建
        </button>
        <button class="target-button" @click="emit('leave')">作品</button>
      </view>

      <view class="status-row">
        <text class="save-status">{{ saveLabel }}</text>
        <text class="material-label">
          材料 {{ state.material.typeId }} · {{ state.material.colorId }} ·
          {{ state.material.rotationQuarterTurns }}×90°
        </text>
        <button class="target-button compact" :disabled="!state.tools.Undo" @click="emitIntent({ kind: 'Undo' })">
          {{ TOOL_LABELS.Undo }}
        </button>
        <button class="target-button compact" :disabled="!state.tools.Redo" @click="emitIntent({ kind: 'Redo' })">
          {{ TOOL_LABELS.Redo }}
        </button>
      </view>

      <view v-if="state.mode === 'edit'" class="tool-row">
        <text class="hint">{{ state.selected ? '已选中 ' + state.selected.blockId : '点一块积木开始修改' }}</text>
        <button class="target-button compact" :disabled="!state.tools.Rotate" @click="emitIntent({ kind: 'RotateSelected' })">
          {{ TOOL_LABELS.Rotate }}
        </button>
        <button class="target-button compact" :disabled="!state.tools.Move" @click="emitIntent({ kind: 'MoveSelected' })">
          {{ TOOL_LABELS.Move }}
        </button>
        <button class="target-button compact" :disabled="!state.tools.Remove" @click="emitIntent({ kind: 'RemoveSelected' })">
          {{ TOOL_LABELS.Remove }}
        </button>
        <button class="target-button compact" @click="emitIntent({ kind: 'Cancel' })">
          {{ state.moving ? '取消移动' : '取消' }}
        </button>
      </view>

      <view class="color-row">
        <button
          v-for="color in COLORS"
          :key="color.colorId"
          class="color-chip"
         
          :aria-label="'颜色 ' + color.colorId"
          :style="{ backgroundColor: color.srgb }"
          @click="pickColor(color.colorId)"
        />
      </view>
    </view>

    <view class="tray" :style="trayStyle">
      <view class="tray__head">
        <text class="tray__title">材料</text>
        <button class="target-button compact" @click="rotateMaterial">转材料</button>
      </view>
      <view class="tray__grid">
        <button
          v-for="shape in visibleShapes"
          :key="shape.typeId"
          class="shape-button"
         
          :class="{ active: state.material.typeId === shape.typeId }"
          :disabled="state.mode === 'observe'"
          @click="pickShape(shape.typeId)"
        >
          {{ shortName(shape.typeId) }}
        </button>
      </view>
      <view class="tray__pager">
        <button class="target-button compact" :disabled="safePage <= 0" @click="changePage(-1)">
          上一页
        </button>
        <text class="page-label">{{ safePage + 1 }}/{{ pageCount }}</text>
        <button
          class="target-button compact"
         
          :disabled="safePage >= pageCount - 1"
          @click="changePage(1)"
        >
          下一页
        </button>
      </view>
    </view>

    <view v-if="pulse > 0" :key="pulse" class="pulse" :class="{ soft: reduceMotion }">完成</view>
  </view>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { CATALOG, COLORS } from '../../domain/catalog.js';
import type { Quarter } from '../../domain/types.js';
import type { LayoutPlan } from './layout.js';
import { MODE_LABELS, TOOL_LABELS } from './ui-state.js';
import type { UiIntent, UiState } from './ui-state.js';

/**
 * 编辑器面板只发 UiIntent，不持有 blocks/历史/存储。
 * 触点最小 48×48；布局矩形来自 layout.ts（已扣安全区），不在此处按物理像素重算。
 */
const props = defineProps<{
  state: UiState;
  layout: LayoutPlan;
  saveStatus: 'saving' | 'saved' | 'unsaved';
  page: number;
  pulse: number;
  reduceMotion: boolean;
}>();

const emit = defineEmits<{
  (event: 'intent', intent: UiIntent): void;
  (event: 'page-change', page: number): void;
  (event: 'leave'): void;
}>();

const saveLabel = computed(() => {
  switch (props.saveStatus) {
    case 'saving':
      return '保存中';
    case 'saved':
      return '已保存';
    default:
      return '暂未保存';
  }
});

const itemsPerPage = computed(() => Math.max(props.layout.itemsPerPage, 1));
const pageCount = computed(() => Math.max(1, Math.ceil(CATALOG.length / itemsPerPage.value)));
const safePage = computed(() => Math.min(Math.max(props.page, 0), pageCount.value - 1));
const visibleShapes = computed(() => {
  const start = safePage.value * itemsPerPage.value;
  return CATALOG.slice(start, start + itemsPerPage.value);
});

const toolbarStyle = computed(() => ({
  left: `${props.layout.safeArea.x}px`,
  top: `${props.layout.safeArea.y}px`,
  width: `${props.layout.safeArea.width}px`,
}));

const trayStyle = computed(() => ({
  left: `${props.layout.trayRect.x}px`,
  top: `${props.layout.trayRect.y}px`,
  width: `${props.layout.trayRect.width}px`,
  height: `${props.layout.trayRect.height}px`,
}));

function emitIntent(intent: UiIntent): void {
  emit('intent', intent);
}

function armPlace(): void {
  emitIntent({ kind: 'PickMaterial', ...props.state.material });
}

function pickShape(typeId: string): void {
  emitIntent({
    kind: 'PickMaterial',
    typeId,
    colorId: props.state.material.colorId,
    rotationQuarterTurns: props.state.material.rotationQuarterTurns,
  });
}

function pickColor(colorId: string): void {
  emitIntent({
    kind: 'PickMaterial',
    typeId: props.state.material.typeId,
    colorId,
    rotationQuarterTurns: props.state.material.rotationQuarterTurns,
  });
}

function rotateMaterial(): void {
  const next = ((props.state.material.rotationQuarterTurns + 1) % 4) as Quarter;
  emitIntent({
    kind: 'PickMaterial',
    typeId: props.state.material.typeId,
    colorId: props.state.material.colorId,
    rotationQuarterTurns: next,
  });
}

function changePage(delta: number): void {
  const next = Math.min(Math.max(safePage.value + delta, 0), pageCount.value - 1);
  if (next !== safePage.value) emit('page-change', next);
}

function shortName(typeId: string): string {
  return typeId.replace('brick-', '砖').replace('tall-', '高砖').replace('roof-', '屋顶');
}

defineExpose({ armPlace, pickShape, pickColor, rotateMaterial, changePage });
</script>

<style scoped>
.editor-panel {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.toolbar,
.tray {
  position: absolute;
  box-sizing: border-box;
  pointer-events: auto;
  background: rgba(255, 252, 245, 0.94);
  border-radius: 14px;
  box-shadow: 0 2px 10px rgba(70, 50, 20, 0.12);
  padding: 8px;
  overflow: auto;
}
.toolbar {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.mode-row,
.status-row,
.tool-row,
.color-row,
.tray__head,
.tray__pager {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.save-status {
  min-width: 72px;
  font-size: 13px;
  color: #6b5a45;
}
.material-label {
  flex: 1;
  min-width: 160px;
  font-size: 13px;
  color: #8a7d70;
}
.hint {
  flex: 1;
  min-width: 120px;
  font-size: 13px;
  color: #8a7d70;
}
.target-button {
  min-width: 48px;
  min-height: 48px;
  padding: 0 12px;
  border-radius: 10px;
  border: none;
  background: #f2e6d2;
  color: #4a3b2a;
  font-size: 15px;
  line-height: 48px;
}
.target-button.active {
  background: #f4b860;
  color: #3d2a10;
}
.color-chip {
  min-width: 48px;
  min-height: 48px;
  padding: 0;
  border-radius: 50%;
  border: 2px solid rgba(90, 70, 40, 0.18);
}
.tray {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.tray__title {
  font-size: 14px;
  color: #4a3b2a;
}
.tray__grid {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  overflow: auto;
  flex: 1;
}
.shape-button {
  min-width: 48px;
  min-height: 48px;
  padding: 0 6px;
  border-radius: 10px;
  border: none;
  background: #fffdf8;
  color: #4a3b2a;
  font-size: 12px;
  box-shadow: inset 0 0 0 1px rgba(120, 95, 60, 0.18);
}
.shape-button.active {
  background: #ffe3b8;
}
.page-label {
  font-size: 13px;
  color: #6b5a45;
}
.pulse {
  position: absolute;
  left: 50%;
  top: 40%;
  transform: translate(-50%, -50%);
  padding: 12px 20px;
  border-radius: 999px;
  background: rgba(255, 214, 140, 0.95);
  color: #4a2f0c;
  font-size: 16px;
  pointer-events: none;
  animation: pulse-in 180ms ease-out;
}
.pulse.soft {
  animation: none;
}
@keyframes pulse-in {
  from {
    opacity: 0;
    transform: translate(-50%, -50%) scale(0.9);
  }
  to {
    opacity: 1;
    transform: translate(-50%, -50%) scale(1);
  }
}
</style>
