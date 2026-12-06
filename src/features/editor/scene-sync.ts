import type { BlockRecord } from '../../domain/types.js';
import type { UiMode, UiState } from './ui-state.js';
import { applySceneMode, applySceneSelection } from './ui-state.js';

/**
 * 场景 → 逻辑侧 UI 状态回送。
 *
 * 场景（renderjs）在选中块或输入模式变化时，经既有 bridge 信封上报；
 * 这里只核对 session/authority/view/work（modeEpoch 由场景自身推进，不能反过来
 * 用 UI 的旧值拒绝场景的模式变化），匹配后只改 `UiState`。
 *
 * 边界：本模块不调用 Works、不构造 commands、不产生 workRev/history；
 * 编辑仍须由视图发 EditRequest 经 Works 裁决。
 */

export type SceneUiEnvelope = Readonly<{
  protocolVersion?: number;
  processSessionId?: string;
  authorityEpoch?: number;
  viewEpoch?: number;
  workId?: string;
  requestId?: string;
  modeEpoch?: number;
  messageSeq?: number;
}>;

export type SceneUiMessage = Readonly<{
  kind: string;
  envelope?: SceneUiEnvelope | null;
  blockId?: string;
  mode?: string;
  reason?: string;
}>;

export type SceneUiExpectation = Readonly<{
  processSessionId: string;
  authorityEpoch: number;
  viewEpoch: number;
  workId: string;
}>;

export type SceneUiReason =
  | 'stale-session'
  | 'stale-view'
  | 'stale-work'
  | 'unsupported-message'
  | 'unknown-block'
  | 'unsupported-mode';

export type SceneUiResult = Readonly<{
  state: UiState;
  applied: boolean;
  reason: SceneUiReason | null;
}>;

export type SceneInputMode = Readonly<{ mode: UiMode; moving: boolean }>;

/**
 * 输入状态机模式 → UI 模式。WaitAllPointersUp 是瞬态，不能据此改写 UI。
 * MoveReady/MovePreview 保留“拿起”提示；Selected/EditIdle 对应改积木待机。
 */
export function mapSceneInputMode(mode: string): SceneInputMode | null {
  switch (mode) {
    case 'MaterialReady':
    case 'PointPreview':
    case 'TrayPending':
    case 'TrayScroll':
    case 'MaterialDrag':
      return { mode: 'place', moving: false };
    case 'EditIdle':
    case 'Selected':
      return { mode: 'edit', moving: false };
    case 'MoveReady':
    case 'MovePreview':
      return { mode: 'edit', moving: true };
    case 'PendingCommit':
      return { mode: 'edit', moving: false };
    case 'Observe':
      return { mode: 'observe', moving: false };
    default:
      return null;
  }
}

function checkOrigin(
  envelope: SceneUiEnvelope | null | undefined,
  expected: SceneUiExpectation
): SceneUiReason | null {
  if (!envelope) return 'stale-session';
  if (envelope.protocolVersion !== undefined && envelope.protocolVersion !== 1) {
    return 'stale-session';
  }
  if (
    envelope.processSessionId !== expected.processSessionId ||
    envelope.authorityEpoch !== expected.authorityEpoch
  ) {
    return 'stale-session';
  }
  if (envelope.viewEpoch !== expected.viewEpoch) return 'stale-view';
  if (envelope.workId !== expected.workId) return 'stale-work';
  return null;
}

/**
 * 纯函数：场景回送只更新 UI。`resolveBlock` 由调用方从 Works 只读快照解析，
 * 未知块直接忽略，避免 UI 出现 Works 里不存在的选择。
 */
export function applySceneUiMessage(
  state: UiState,
  message: SceneUiMessage,
  expected: SceneUiExpectation,
  resolveBlock: (blockId: string) => BlockRecord | null
): SceneUiResult {
  const originProblem = checkOrigin(message.envelope, expected);
  if (originProblem) return { state, applied: false, reason: originProblem };

  if (message.kind === 'block-selected') {
    const blockId = typeof message.blockId === 'string' ? message.blockId : '';
    const block = blockId.length > 0 ? resolveBlock(blockId) : null;
    if (!block) return { state, applied: false, reason: 'unknown-block' };
    return { state: applySceneSelection(state, block), applied: true, reason: null };
  }

  if (message.kind === 'input-mode') {
    const mapped = mapSceneInputMode(typeof message.mode === 'string' ? message.mode : '');
    if (!mapped) return { state, applied: false, reason: 'unsupported-mode' };
    return {
      state: applySceneMode(state, mapped.mode, mapped.moving),
      applied: true,
      reason: null,
    };
  }

  return { state, applied: false, reason: 'unsupported-message' };
}
