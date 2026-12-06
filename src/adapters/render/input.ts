import type { BlockRecord } from '../../domain/types.js';
import type { RuleIntent } from '../../domain/rules.js';
import { canRelease } from './candidates.js';
import type {
  CandidateEpochs,
  CandidateToken,
  PlacementMaterial,
  ScreenPoint,
} from './candidates.js';

/**
 * 视图侧输入状态机（纯模块）：reduceInput(state,event) 只做确定转换并返回效果，
 * 不导入 Three/DOM、不写作品/历史、不宣布编辑成功。
 * - 默认点放：down 只预览，up 仅经 canRelease 发出一次 Submit；
 * - 显式移动：Selected → MoveReady 只能经“拿起/移动”，引用原块且不删权威块；
 * - 统一取消：先清 gesture/candidate/资格，再进入 WaitAllPointersUp，残留触点抬起前忽略新 down；
 * - Observe：单指环绕、双指缩放/平移；搭建空白拖动不转镜头。
 */

export type InputMode =
  | 'MaterialReady'
  | 'PointPreview'
  | 'TrayPending'
  | 'TrayScroll'
  | 'MaterialDrag'
  | 'EditIdle'
  | 'Selected'
  | 'MoveReady'
  | 'MovePreview'
  | 'Observe'
  | 'PendingCommit'
  | 'WaitAllPointersUp';

export type CancelReason =
  | 'SecondPointer'
  | 'PointerCancel'
  | 'LostCapture'
  | 'Tool'
  | 'Material'
  | 'Mode'
  | 'Work'
  | 'Back'
  | 'Background'
  | 'Layout'
  | 'Camera';

export type PointerEventData = Readonly<{
  pointerId: number;
  p: ScreenPoint;
  inScene: boolean;
  inTray: boolean;
  time: number;
}>;

export type CameraButtonAction = 'Left45' | 'Right45' | 'ZoomIn' | 'ZoomOut' | 'Island';

export type CameraAction =
  | 'OrbitStart'
  | 'Orbit'
  | 'PinchStart'
  | 'Pinch'
  | 'GestureEnd'
  | 'Left45'
  | 'Right45'
  | 'ZoomIn'
  | 'ZoomOut'
  | 'Island';

export type EditTool = 'Undo' | 'Redo' | 'Recolor' | 'Rotate' | 'Remove';

/** 托盘手势阈值与辅助拖放的固定逻辑单位偏移（说明见架构 §6.1）。 */
export const TRAY_THRESHOLD = 8;
export const TRAY_DRAG_OFFSET: ScreenPoint = { x: 0, y: -48 };

export type Gesture = Readonly<{
  kind: 'add' | 'move';
  operationId: string;
  blockId: string;
  originalBlock: BlockRecord | null;
  pointerId: number;
  start: ScreenPoint;
  moved: boolean;
}>;

export type PendingCommitState = Readonly<{
  operationId: string;
  blockId: string;
  kind: 'add' | 'move';
  returnMode: InputMode;
}>;

type TrayTracker = Readonly<{ pointerId: number; start: ScreenPoint; decided: boolean }>;

export type InputState = Readonly<{
  mode: InputMode;
  workId: string;
  epochs: CandidateEpochs;
  activePointerIds: readonly number[];
  gesture: Gesture | null;
  lastPresented: CandidateToken | null;
  previousBuildMode: InputMode;
  /** 触点未全部抬起时排队的目标模式；全部抬起后再进入。 */
  queuedMode: InputMode | null;
  selectedBlock: BlockRecord | null;
  material: PlacementMaterial | null;
  tray: TrayTracker | null;
  pending: PendingCommitState | null;
  sequence: number;
  p: ScreenPoint | null;
  q: ScreenPoint | null;
  lastPointer: ScreenPoint | null;
}>;

export type CreateInputStateOptions = Readonly<{
  workId?: string;
  epochs?: Partial<CandidateEpochs>;
  selectedBlock?: BlockRecord | null;
  material?: PlacementMaterial | null;
}>;

export type InputEvent =
  | { kind: 'Down'; pointer: PointerEventData; operationId?: string; newBlockId?: string }
  | { kind: 'Move'; pointer: PointerEventData }
  | { kind: 'Up'; pointer: PointerEventData; candidate?: CandidateToken | null; qInScene?: boolean }
  | { kind: 'Presented'; token: CandidateToken }
  | { kind: 'Cancel'; reason: CancelReason }
  | { kind: 'CommitResult'; status: 'accepted' | 'noop' | 'rejected' }
  | { kind: 'CameraCommand'; action: CameraButtonAction }
  | { kind: 'Tool'; tool: EditTool }
  | { kind: 'PickMaterial'; material: PlacementMaterial }
  | { kind: 'EnterObserve' }
  | { kind: 'EnterEdit' }
  | { kind: 'Select'; block: BlockRecord }
  | { kind: 'MoveSelected' }
  | { kind: 'ReturnBuild' }
  | { kind: 'SwitchWork'; workId: string }
  | { kind: 'Layout' }
  | { kind: 'Back' }
  | { kind: 'Background' };

export type PreviewEffect = Readonly<{
  kind: 'Preview';
  /** 需要求解候选的 q；null 表示清除预览与候选锁。 */
  at: ScreenPoint | null;
  p: ScreenPoint | null;
  dragOffset: ScreenPoint | null;
}>;

/** 效果种类固定为 Preview/Cancel/Submit/Select/Camera/Mode；Submit 交给 Works 桥。 */
export type InputEffect =
  | PreviewEffect
  | { kind: 'Cancel'; reason: CancelReason }
  | {
      kind: 'Submit';
      candidate: CandidateToken;
      intent: RuleIntent;
      operationId: string;
      blockId: string;
    }
  | { kind: 'Select'; blockId: string }
  | { kind: 'Camera'; action: CameraAction; delta?: ScreenPoint }
  | { kind: 'Mode'; mode: InputMode };

export type ReduceResult = Readonly<{ state: InputState; effects: readonly InputEffect[] }>;

const DEFAULT_EPOCHS: CandidateEpochs = {
  viewEpoch: 1,
  modeEpoch: 1,
  cameraEpoch: 1,
  layoutEpoch: 1,
};

function returnModeOf(mode: InputMode): InputMode {
  switch (mode) {
    case 'Selected':
    case 'MoveReady':
    case 'MovePreview':
      return 'Selected';
    case 'EditIdle':
      return 'EditIdle';
    default:
      return 'MaterialReady';
  }
}

function isBuildGesture(mode: InputMode): boolean {
  return (
    mode === 'PointPreview' ||
    mode === 'MovePreview' ||
    mode === 'MaterialDrag' ||
    mode === 'TrayPending' ||
    mode === 'TrayScroll'
  );
}

function withPointer(state: InputState, pointerId: number): InputState {
  if (state.activePointerIds.includes(pointerId)) return state;
  return { ...state, activePointerIds: [...state.activePointerIds, pointerId], lastPointer: null };
}

function withoutPointer(state: InputState, pointerId: number): InputState {
  return {
    ...state,
    activePointerIds: state.activePointerIds.filter((id) => id !== pointerId),
  };
}

function noEffects(state: InputState): ReduceResult {
  return { state, effects: [] };
}

function clearTransaction(state: InputState): InputState {
  return {
    ...state,
    gesture: null,
    tray: null,
    lastPresented: null,
    pending: null,
    p: null,
    q: null,
    lastPointer: null,
  };
}

/**
 * 统一取消：先清 gesture/candidate/层锁/提交资格，再等待所有残留触点抬起。
 * PendingCommit 中已发送的编辑由协议结清，不在这里抹掉已接受命令。
 */
function cancelState(state: InputState, reason: CancelReason): ReduceResult {
  if (state.mode === 'WaitAllPointersUp') return noEffects(state);
  if (state.mode === 'PendingCommit') return noEffects(state);
  const waiting = state.activePointerIds.length > 0;
  const mode = waiting ? 'WaitAllPointersUp' : state.previousBuildMode;
  const next: InputState = {
    ...clearTransaction(state),
    mode,
    queuedMode: null,
  };
  const effects: InputEffect[] = [{ kind: 'Cancel', reason }];
  if (!waiting) effects.push({ kind: 'Mode', mode });
  return { state: next, effects };
}

function needsCancel(state: InputState): boolean {
  return state.gesture !== null || state.tray !== null || isBuildGesture(state.mode);
}

function finishWait(state: InputState): ReduceResult {
  const mode = state.queuedMode ?? state.previousBuildMode;
  const next: InputState = { ...state, mode, queuedMode: null, lastPresented: null };
  return { state: next, effects: [{ kind: 'Mode', mode }] };
}

function queueMode(state: InputState, mode: InputMode): InputState {
  if (state.activePointerIds.length === 0) return { ...state, mode, queuedMode: null };
  return { ...state, queuedMode: mode };
}

function startAddGesture(state: InputState, pointer: PointerEventData, start: ScreenPoint, event: { operationId?: string; newBlockId?: string }): InputState {
  const sequence = state.sequence + 1;
  const gesture: Gesture = {
    kind: 'add',
    operationId: event.operationId ?? `op-${sequence}`,
    blockId: event.newBlockId ?? `blk-${sequence}`,
    originalBlock: null,
    pointerId: pointer.pointerId,
    start,
    moved: false,
  };
  return {
    ...state,
    mode: 'PointPreview',
    sequence,
    gesture,
    previousBuildMode: 'MaterialReady',
    lastPresented: null,
    tray: null,
    p: start,
    q: start,
  };
}

function onDown(state: InputState, event: Extract<InputEvent, { kind: 'Down' }>): ReduceResult {
  const pointer = event.pointer;
  const pointerId = pointer.pointerId;
  if (state.mode === 'PendingCommit') return noEffects(state);
  if (state.activePointerIds.includes(pointerId)) return noEffects(state);

  if (state.mode === 'WaitAllPointersUp') {
    return noEffects(withPointer(state, pointerId));
  }

  if (state.activePointerIds.length > 0) {
    if (state.mode === 'Observe') {
      return {
        state: withPointer(state, pointerId),
        effects: [{ kind: 'Camera', action: 'PinchStart' }],
      };
    }
    return cancelState(withPointer(state, pointerId), 'SecondPointer');
  }

  if (state.mode === 'Observe') {
    return {
      state: { ...withPointer(state, pointerId), lastPointer: pointer.p },
      effects: [{ kind: 'Camera', action: 'OrbitStart' }],
    };
  }

  if (pointer.inTray && !pointer.inScene) {
    return noEffects({
      ...withPointer(state, pointerId),
      mode: 'TrayPending',
      tray: { pointerId, start: pointer.p, decided: false },
      previousBuildMode:
        state.mode === 'Selected' || state.mode === 'EditIdle' ? state.mode : 'MaterialReady',
      gesture: null,
      p: pointer.p,
      q: null,
    });
  }

  if (!pointer.inScene) {
    // UI/安全区触点不启动场景手势。
    return noEffects(withPointer(state, pointerId));
  }

  if (state.mode === 'MaterialReady' || state.mode === 'PointPreview') {
    const started = startAddGesture(state, pointer, pointer.p, event);
    const next = { ...withPointer(started, pointerId), lastPresented: null };
    return { state: next, effects: [{ kind: 'Preview', at: pointer.p, p: pointer.p, dragOffset: null }] };
  }

  if (state.mode === 'MoveReady') {
    const original = state.selectedBlock;
    if (!original) return noEffects(withPointer(state, pointerId));
    const sequence = state.sequence + 1;
    const gesture: Gesture = {
      kind: 'move',
      operationId: event.operationId ?? `op-${sequence}`,
      blockId: original.blockId,
      originalBlock: original,
      pointerId,
      start: pointer.p,
      moved: false,
    };
    const next: InputState = {
      ...withPointer(state, pointerId),
      mode: 'MovePreview',
      sequence,
      gesture,
      previousBuildMode: 'Selected',
      lastPresented: null,
      tray: null,
      p: pointer.p,
      q: pointer.p,
    };
    return { state: next, effects: [{ kind: 'Preview', at: pointer.p, p: pointer.p, dragOffset: null }] };
  }

  // Selected/EditIdle 的点按只是 UI 选择入口，绝不隐式进入拖动。
  return noEffects(withPointer(state, pointerId));
}

function onMove(state: InputState, event: Extract<InputEvent, { kind: 'Move' }>): ReduceResult {
  const pointer = event.pointer;
  if (!state.activePointerIds.includes(pointer.pointerId)) return noEffects(state);
  if (state.mode === 'PendingCommit' || state.mode === 'WaitAllPointersUp') {
    return noEffects(state);
  }

  const delta: ScreenPoint = state.lastPointer
    ? { x: pointer.p.x - state.lastPointer.x, y: pointer.p.y - state.lastPointer.y }
    : { x: 0, y: 0 };

  if (state.mode === 'Observe') {
    const action: CameraAction = state.activePointerIds.length >= 2 ? 'Pinch' : 'Orbit';
    return {
      state: { ...state, lastPointer: pointer.p },
      effects: [{ kind: 'Camera', action, delta }],
    };
  }

  if (state.mode === 'TrayPending' && state.tray) {
    const dx = pointer.p.x - state.tray.start.x;
    const dy = pointer.p.y - state.tray.start.y;
    if (Math.hypot(dx, dy) < TRAY_THRESHOLD) {
      return noEffects({ ...state, lastPointer: pointer.p });
    }
    const tray: TrayTracker = { ...state.tray, decided: true };
    // 沿滚轴位移 ≥ 朝场景位移 → 滚动；否则材料拖放。阈值只判一次。
    if (Math.abs(dx) >= Math.abs(dy)) {
      return noEffects({ ...state, mode: 'TrayScroll', tray, lastPointer: pointer.p, p: pointer.p });
    }
    const started = startAddGesture(state, pointer, state.tray.start, {});
    const q: ScreenPoint = {
      x: pointer.p.x + TRAY_DRAG_OFFSET.x,
      y: pointer.p.y + TRAY_DRAG_OFFSET.y,
    };
    const next: InputState = {
      ...started,
      mode: 'MaterialDrag',
      tray,
      previousBuildMode: 'MaterialReady',
      lastPointer: pointer.p,
      p: pointer.p,
      q,
      gesture: started.gesture ? { ...started.gesture, moved: true } : null,
    };
    return {
      state: next,
      effects: [{ kind: 'Preview', at: q, p: pointer.p, dragOffset: TRAY_DRAG_OFFSET }],
    };
  }

  if (state.mode === 'TrayScroll') {
    return noEffects({ ...state, lastPointer: pointer.p, p: pointer.p });
  }

  if (state.mode === 'MaterialDrag') {
    const q: ScreenPoint = {
      x: pointer.p.x + TRAY_DRAG_OFFSET.x,
      y: pointer.p.y + TRAY_DRAG_OFFSET.y,
    };
    return {
      state: {
        ...state,
        p: pointer.p,
        q,
        lastPointer: pointer.p,
        gesture: state.gesture ? { ...state.gesture, moved: true } : null,
      },
      effects: [{ kind: 'Preview', at: q, p: pointer.p, dragOffset: TRAY_DRAG_OFFSET }],
    };
  }

  if (state.mode === 'PointPreview' || state.mode === 'MovePreview') {
    return {
      state: {
        ...state,
        p: pointer.p,
        q: pointer.p,
        lastPointer: pointer.p,
        gesture: state.gesture ? { ...state.gesture, moved: true } : null,
      },
      effects: [{ kind: 'Preview', at: pointer.p, p: pointer.p, dragOffset: null }],
    };
  }

  return noEffects({ ...state, lastPointer: pointer.p });
}

function submitEffect(
  state: InputState,
  event: Extract<InputEvent, { kind: 'Up' }>
): ReduceResult | null {
  const gesture = state.gesture;
  if (!gesture) return null;
  const candidate = event.candidate ?? null;
  const qInScene = event.qInScene ?? candidate !== null;
  if (!candidate || !canRelease(candidate, state.lastPresented, event.pointer.inScene, qInScene)) {
    return null;
  }
  const intent: RuleIntent =
    gesture.kind === 'add'
      ? { kind: 'add', after: candidate.after }
      : { kind: 'move', blockId: gesture.blockId, after: candidate.after };
  const pending: PendingCommitState = {
    operationId: gesture.operationId,
    blockId: gesture.blockId,
    kind: gesture.kind,
    returnMode: gesture.kind === 'add' ? 'MaterialReady' : 'EditIdle',
  };
  return {
    state: {
      ...state,
      mode: 'PendingCommit',
      gesture: null,
      tray: null,
      lastPresented: null,
      p: null,
      q: null,
      pending,
    },
    effects: [
      {
        kind: 'Submit',
        candidate,
        intent,
        operationId: gesture.operationId,
        blockId: gesture.blockId,
      },
    ],
  };
}

function onUp(state: InputState, event: Extract<InputEvent, { kind: 'Up' }>): ReduceResult {
  const pointerId = event.pointer.pointerId;
  if (!state.activePointerIds.includes(pointerId)) {
    // 重复 Up / 未登记触点（兼容 click、动画结束）：绝不提交。
    return noEffects(state);
  }
  const remaining = state.activePointerIds.filter((id) => id !== pointerId);
  const base: InputState = { ...state, activePointerIds: remaining };

  if (state.mode === 'PendingCommit') return noEffects(base);
  if (state.mode === 'WaitAllPointersUp') {
    if (remaining.length > 0) return noEffects(base);
    return finishWait(base);
  }
  if (state.mode === 'Observe') {
    const action: CameraAction = remaining.length === 0 ? 'GestureEnd' : 'OrbitStart';
    return { state: base, effects: [{ kind: 'Camera', action }] };
  }
  if (state.mode === 'TrayPending' || state.mode === 'TrayScroll') {
    const mode = state.queuedMode ?? state.previousBuildMode;
    return {
      state: { ...clearTransaction(base), mode, queuedMode: null },
      effects: [{ kind: 'Mode', mode }],
    };
  }
  if (state.mode === 'MaterialDrag' || state.mode === 'PointPreview' || state.mode === 'MovePreview') {
    if (remaining.length > 0) return noEffects(base);
    const submitted = submitEffect(base, event);
    if (submitted) return submitted;
    const mode = state.queuedMode ?? state.previousBuildMode;
    return {
      state: { ...clearTransaction(base), mode, queuedMode: null },
      effects: [{ kind: 'Preview', at: null, p: null, dragOffset: null }],
    };
  }
  return noEffects(base);
}

function applyCancel(state: InputState, reason: CancelReason): ReduceResult {
  return cancelState(state, reason);
}

function onCommitResult(
  state: InputState,
  event: Extract<InputEvent, { kind: 'CommitResult' }>
): ReduceResult {
  if (state.mode !== 'PendingCommit' || !state.pending) return noEffects(state);
  const pending = state.pending;
  const move = pending.kind === 'move';
  let mode: InputMode;
  let selectedBlock = state.selectedBlock;
  if (event.status === 'accepted') {
    mode = move ? 'EditIdle' : 'MaterialReady';
    if (move) selectedBlock = null;
  } else if (event.status === 'noop') {
    mode = move ? 'Selected' : 'MaterialReady';
  } else {
    mode = move ? 'Selected' : 'MaterialReady';
  }
  return {
    state: {
      ...state,
      mode,
      selectedBlock,
      pending: null,
      gesture: null,
      tray: null,
      lastPresented: null,
      p: null,
      q: null,
    },
    effects: [{ kind: 'Mode', mode }],
  };
}

function bumpEpoch(state: InputState, key: keyof CandidateEpochs): InputState {
  return { ...state, epochs: { ...state.epochs, [key]: state.epochs[key] + 1 } };
}

function onCameraCommand(
  state: InputState,
  event: Extract<InputEvent, { kind: 'CameraCommand' }>
): ReduceResult {
  if (state.mode === 'PendingCommit') return noEffects(state);
  let next = state;
  const effects: InputEffect[] = [];
  if (needsCancel(next)) {
    const cancelled = cancelState(next, 'Camera');
    next = cancelled.state;
    effects.push(...cancelled.effects);
  }
  next = bumpEpoch({ ...next, lastPresented: null, q: null }, 'cameraEpoch');
  effects.push({ kind: 'Camera', action: event.action });
  return { state: next, effects };
}

function onTool(state: InputState): ReduceResult {
  if (state.mode === 'PendingCommit') return noEffects(state);
  let next = state;
  const effects: InputEffect[] = [];
  if (needsCancel(next)) {
    const cancelled = cancelState(next, 'Tool');
    next = cancelled.state;
    effects.push(...cancelled.effects);
  }
  next = bumpEpoch(next, 'modeEpoch');
  return { state: next, effects };
}

function onPickMaterial(
  state: InputState,
  event: Extract<InputEvent, { kind: 'PickMaterial' }>
): ReduceResult {
  if (state.mode === 'PendingCommit') return noEffects(state);
  let next = state;
  const effects: InputEffect[] = [];
  if (needsCancel(next)) {
    const cancelled = cancelState(next, 'Material');
    next = cancelled.state;
    effects.push(...cancelled.effects);
  }
  next = bumpEpoch({ ...next, material: event.material }, 'modeEpoch');
  if (next.mode !== 'WaitAllPointersUp' && next.mode !== 'Observe') {
    next = { ...next, mode: 'MaterialReady', previousBuildMode: 'MaterialReady' };
    effects.push({ kind: 'Mode', mode: 'MaterialReady' });
  }
  return { state: next, effects };
}

function switchMode(
  state: InputState,
  reason: CancelReason,
  mode: InputMode
): ReduceResult {
  if (state.mode === 'PendingCommit') return noEffects(state);
  let next = state;
  const effects: InputEffect[] = [];
  if (needsCancel(next)) {
    const cancelled = cancelState(next, reason);
    next = cancelled.state;
    effects.push(...cancelled.effects);
  }
  next = bumpEpoch({ ...clearTransaction(next), previousBuildMode: returnModeOf(state.mode) }, 'modeEpoch');
  next = { ...next, mode: next.activePointerIds.length > 0 ? 'WaitAllPointersUp' : mode };
  if (next.activePointerIds.length > 0) {
    next = { ...next, queuedMode: mode };
    effects.push({ kind: 'Mode', mode: 'WaitAllPointersUp' });
  } else {
    effects.push({ kind: 'Mode', mode });
  }
  return { state: next, effects };
}

function onSelect(state: InputState, event: Extract<InputEvent, { kind: 'Select' }>): ReduceResult {
  if (state.mode === 'PendingCommit') return noEffects(state);
  let next = state;
  const effects: InputEffect[] = [];
  if (needsCancel(next)) {
    const cancelled = cancelState(next, 'Mode');
    next = cancelled.state;
    effects.push(...cancelled.effects);
  }
  const mode = next.activePointerIds.length > 0 ? 'WaitAllPointersUp' : 'Selected';
  next = bumpEpoch(
    { ...clearTransaction(next), selectedBlock: event.block, previousBuildMode: 'Selected' },
    'modeEpoch'
  );
  next = { ...next, mode, queuedMode: mode === 'WaitAllPointersUp' ? 'Selected' : null };
  effects.push({ kind: 'Select', blockId: event.block.blockId }, { kind: 'Mode', mode });
  return { state: next, effects };
}

function onMoveSelected(state: InputState): ReduceResult {
  if (state.mode === 'PendingCommit' || !state.selectedBlock) return noEffects(state);
  let next = state;
  const effects: InputEffect[] = [];
  if (needsCancel(next)) {
    const cancelled = cancelState(next, 'Tool');
    next = cancelled.state;
    effects.push(...cancelled.effects);
  }
  const mode = next.activePointerIds.length > 0 ? 'WaitAllPointersUp' : 'MoveReady';
  next = bumpEpoch(
    { ...clearTransaction(next), previousBuildMode: 'Selected' },
    'modeEpoch'
  );
  next = { ...next, mode, queuedMode: mode === 'WaitAllPointersUp' ? 'MoveReady' : null };
  effects.push({ kind: 'Mode', mode });
  return { state: next, effects };
}

function onReturnBuild(state: InputState): ReduceResult {
  if (state.mode === 'PendingCommit') return noEffects(state);
  let next = state;
  const effects: InputEffect[] = [];
  if (needsCancel(next)) {
    const cancelled = cancelState(next, 'Mode');
    next = cancelled.state;
    effects.push(...cancelled.effects);
  }
  const previous = state.previousBuildMode;
  const target: InputMode =
    previous === 'Selected' || previous === 'EditIdle' || previous === 'MaterialReady'
      ? previous
      : 'MaterialReady';
  next = { ...clearTransaction(next), previousBuildMode: target };
  next = queueMode(next, target);
  if (next.activePointerIds.length === 0) effects.push({ kind: 'Mode', mode: target });
  return { state: next, effects };
}

function onSwitchWork(
  state: InputState,
  event: Extract<InputEvent, { kind: 'SwitchWork' }>
): ReduceResult {
  if (state.mode === 'PendingCommit') return noEffects(state);
  let next = state;
  const effects: InputEffect[] = [];
  if (needsCancel(next)) {
    const cancelled = cancelState(next, 'Work');
    next = cancelled.state;
    effects.push(...cancelled.effects);
  }
  next = {
    ...clearTransaction(next),
    workId: event.workId,
    sequence: 0,
    selectedBlock: null,
    epochs: { ...next.epochs, viewEpoch: next.epochs.viewEpoch + 1, modeEpoch: next.epochs.modeEpoch + 1 },
  };
  next = queueMode(next, 'MaterialReady');
  if (next.activePointerIds.length === 0) effects.push({ kind: 'Mode', mode: 'MaterialReady' });
  return { state: next, effects };
}

function onLayout(state: InputState): ReduceResult {
  if (state.mode === 'PendingCommit') return noEffects(state);
  let next = state;
  const effects: InputEffect[] = [];
  if (needsCancel(next)) {
    const cancelled = cancelState(next, 'Layout');
    next = cancelled.state;
    effects.push(...cancelled.effects);
  }
  next = bumpEpoch(next, 'layoutEpoch');
  next = { ...next, lastPresented: null, q: null };
  return { state: next, effects };
}

function onBackground(state: InputState): ReduceResult {
  if (state.mode === 'PendingCommit') return noEffects(state);
  let next = state;
  const effects: InputEffect[] = [];
  if (needsCancel(next)) {
    const cancelled = cancelState(next, 'Background');
    next = cancelled.state;
    effects.push(...cancelled.effects);
  }
  next = { ...clearTransaction(next), lastPresented: null };
  next = queueMode(next, state.previousBuildMode);
  return { state: next, effects };
}

function onBack(state: InputState): ReduceResult {
  if (state.mode === 'PendingCommit') return noEffects(state);
  let next = state;
  const effects: InputEffect[] = [];
  if (needsCancel(next)) {
    const cancelled = cancelState(next, 'Back');
    next = cancelled.state;
    effects.push(...cancelled.effects);
  }
  const target = returnModeOf(next.mode);
  next = { ...clearTransaction(next), previousBuildMode: target };
  next = queueMode(next, target);
  if (next.activePointerIds.length === 0) effects.push({ kind: 'Mode', mode: target });
  return { state: next, effects };
}

export function createInputState(mode: InputMode, options: CreateInputStateOptions = {}): InputState {
  return {
    mode,
    workId: options.workId ?? '',
    epochs: { ...DEFAULT_EPOCHS, ...options.epochs },
    activePointerIds: [],
    gesture: null,
    lastPresented: null,
    previousBuildMode: returnModeOf(mode),
    queuedMode: null,
    selectedBlock: options.selectedBlock ?? null,
    material: options.material ?? null,
    tray: null,
    pending: null,
    sequence: 0,
    p: null,
    q: null,
    lastPointer: null,
  };
}

/** 纯转换入口：不修改入参，返回新状态与语义效果。 */
export function reduceInput(state: InputState, event: InputEvent): ReduceResult {
  switch (event.kind) {
    case 'Down':
      return onDown(state, event);
    case 'Move':
      return onMove(state, event);
    case 'Up':
      return onUp(state, event);
    case 'Presented':
      if (state.mode === 'PendingCommit' || state.mode === 'WaitAllPointersUp') return noEffects(state);
      return noEffects({
        ...state,
        lastPresented: event.token,
        // 候选代次来自真实渲染侧；输入状态跟随，避免取消/工具后新旧代次混用。
        epochs: {
          ...state.epochs,
          viewEpoch: event.token.viewEpoch,
          modeEpoch: event.token.modeEpoch,
          cameraEpoch: event.token.cameraEpoch,
          layoutEpoch: event.token.layoutEpoch,
        },
      });
    case 'Cancel':
      return applyCancel(state, event.reason);
    case 'CommitResult':
      return onCommitResult(state, event);
    case 'CameraCommand':
      return onCameraCommand(state, event);
    case 'Tool':
      return onTool(state);
    case 'PickMaterial':
      return onPickMaterial(state, event);
    case 'EnterObserve':
      return switchMode(state, 'Mode', 'Observe');
    case 'EnterEdit':
      return switchMode(state, 'Mode', 'EditIdle');
    case 'Select':
      return onSelect(state, event);
    case 'MoveSelected':
      return onMoveSelected(state);
    case 'ReturnBuild':
      return onReturnBuild(state);
    case 'SwitchWork':
      return onSwitchWork(state, event);
    case 'Layout':
      return onLayout(state);
    case 'Back':
      return onBack(state);
    case 'Background':
      return onBackground(state);
    default:
      return noEffects(state);
  }
}
