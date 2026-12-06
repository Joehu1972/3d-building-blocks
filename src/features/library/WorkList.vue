<template>
  <view class="work-list">
    <view class="work-list__head">
      <text class="work-list__title">我的作品</text>
      <button class="target-button primary" @click="emit('create')">新建作品</button>
    </view>

    <view v-if="entries.length === 0" class="work-list__empty">
      <text>还没有作品。点“新建作品”搭第一座小岛。</text>
    </view>

    <view v-for="entry in entries" :key="entry.workId" class="work-card">
      <view class="work-card__body">
        <view class="work-card__title-row">
          <text class="work-card__name">{{ entry.name }}</text>
          <text v-if="statusLabel(entry.status)" class="work-card__badge">
            {{ statusLabel(entry.status) }}
          </text>
        </view>
        <text class="work-card__meta">{{ readable(entry.status) ? '可以继续搭建' : '异常占位：可重建或删除' }}</text>
      </view>

      <view class="work-card__actions">
        <button
          class="target-button"
         
          :disabled="!readable(entry.status)"
          @click="emit('open', entry.workId)"
        >
          继续
        </button>
        <button class="target-button danger" @click="requestDelete(entry.workId)">
          删除
        </button>
      </view>

      <view v-if="pendingDelete === entry.workId" class="work-card__confirm">
        <text>删除后不能恢复，确认删除这个作品？</text>
        <view class="work-card__confirm-actions">
          <button class="target-button danger" @click="confirmDelete">
            确认删除
          </button>
          <button class="target-button" @click="cancelDelete">取消</button>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import type { LibraryEntry } from '../../application/library.js';
import type { LoadStatus } from '../../ports/repository.js';

/**
 * 作品列表只发五种语义事件：Create/Open/RequestDelete/ConfirmDelete/CancelDelete。
 * 卡片只在父级收到 Repository 删除成功后从 entries 移除；本组件不自行删除数据。
 */
const props = defineProps<{ entries: readonly LibraryEntry[] }>();

const emit = defineEmits<{
  (event: 'create'): void;
  (event: 'open', workId: string): void;
  (event: 'request-delete', workId: string): void;
  (event: 'confirm-delete', workId: string): void;
  (event: 'cancel-delete'): void;
}>();

const pendingDelete = ref<string | null>(null);

function readable(status: LoadStatus): boolean {
  return status === 'ok' || status === 'fallback';
}

function statusLabel(status: LoadStatus): string {
  switch (status) {
    case 'fallback':
      return '备用代恢复';
    case 'newer':
      return '更新版本';
    case 'corrupt':
      return '损坏';
    case 'delete-marker-error':
      return '删除标记异常';
    case 'deleted':
      return '已删除';
    case 'missing':
      return '缺失';
    default:
      return '';
  }
}

function requestDelete(workId: string): void {
  pendingDelete.value = workId;
  emit('request-delete', workId);
}

function confirmDelete(): void {
  const workId = pendingDelete.value;
  pendingDelete.value = null;
  if (workId) emit('confirm-delete', workId);
}

function cancelDelete(): void {
  pendingDelete.value = null;
  emit('cancel-delete');
}

defineExpose({ pendingDelete, requestDelete, confirmDelete, cancelDelete });
</script>

<style scoped>
.work-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
  height: 100%;
  box-sizing: border-box;
  padding: 16px;
  overflow-y: auto;
}
.work-list__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.work-list__title {
  font-size: 22px;
  font-weight: 600;
  color: #3d3328;
}
.work-list__empty {
  padding: 32px 16px;
  border-radius: 16px;
  background: rgba(255, 255, 255, 0.72);
  color: #6d6156;
}
.work-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  border-radius: 16px;
  background: #fffdf8;
  box-shadow: 0 2px 8px rgba(80, 60, 30, 0.08);
}
.work-card__body {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.work-card__title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.work-card__name {
  font-size: 18px;
  color: #3d3328;
}
.work-card__badge {
  padding: 2px 8px;
  border-radius: 10px;
  background: #ffe3c2;
  color: #8a4b12;
  font-size: 12px;
}
.work-card__meta {
  font-size: 13px;
  color: #8a7d70;
}
.work-card__actions,
.work-card__confirm-actions {
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
}
.work-card__confirm {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  border-radius: 12px;
  background: #fff1ef;
  color: #8c2f25;
}
.target-button {
  min-width: 48px;
  min-height: 48px;
  padding: 0 16px;
  border-radius: 12px;
  font-size: 15px;
  line-height: 48px;
  background: #f3e8d6;
  color: #4a3b2a;
  border: none;
}
.target-button.primary {
  background: #f4b860;
  color: #3d2a10;
}
.target-button.danger {
  background: #f6d5cf;
  color: #8c2f25;
}
</style>
