import type { BlockRecord, Quarter } from '../../domain/types.js';

/**
 * 编辑器 UI 意图：视图只能发语义意图，不能传入完整新 blocks 数组。
 * 真正的规则/历史/存储仍由 Works 单写者处理。
 */
export type UiIntent =
  | { kind: 'PickMaterial'; typeId: string; colorId: string; rotationQuarterTurns: Quarter }
  | { kind: 'EnterEdit' }
  | { kind: 'EnterObserve' }
  | { kind: 'ReturnBuild' }
  | { kind: 'Select'; blockId: string }
  | { kind: 'MoveSelected' }
  | { kind: 'RecolorSelected'; colorId: string }
  | { kind: 'RotateSelected' }
  | { kind: 'RemoveSelected' }
  | { kind: 'Undo' }
  | { kind: 'Redo' }
  | { kind: 'Cancel' };

/** 持续展示的三种模式：放积木 / 改积木 / 看一看。 */
export type UiMode = 'place' | 'edit' | 'observe';
export type BuildMode = 'place' | 'edit';
export type UiTool = 'Undo' | 'Redo' | 'Recolor' | 'Rotate' | 'Remove' | 'Move';

export type UiMaterial = Readonly<{
  typeId: string;
  colorId: string;
  rotationQuarterTurns: Quarter;
}>;

export const MODE_LABELS: Readonly<Record<UiMode, string>> = {
  place: '放积木',
  edit: '改积木',
  observe: '看一看',
};

/** 禁用时仍显示文字含义，不隐藏按钮。 */
export const TOOL_LABELS: Readonly<Record<UiTool, string>> = {
  Undo: '撤销',
  Redo: '重做',
  Recolor: '改颜色',
  Rotate: '转一转',
  Remove: '拆掉',
  Move: '拿起',
};

/**
 * 托盘短标签：`砖1×2` / `高1×1` / `坡2×2`。
 * typeId 形如 `brick-1x2`，尺寸段在前缀之后；不能把整个 `1x2` 当成宽度。
 */
export function shortShapeLabel(typeId: string): string {
  const dimensions = typeId.replace(/^(?:brick|tall|roof)-/u, '').replace('x', '×');
  if (typeId.startsWith('roof-')) return `坡${dimensions}`;
  if (typeId.startsWith('tall-')) return `高${dimensions}`;
  if (typeId.startsWith('brick-')) return `砖${dimensions}`;
  return dimensions;
}

export type UiState = Readonly<{
  mode: UiMode;
  /** 观察退出时恢复的搭建模式；不会恢复候选。 */
  previousBuildMode: BuildMode;
  material: UiMaterial;
  selected: BlockRecord | null;
  selectedBlockId: string | null;
  /** MoveSelected 后的“拿起”状态：显示原块缩略图/原位轮廓。 */
  moving: boolean;
  moveOrigin: BlockRecord | null;
  /** 待放路径是否仍有材料候选；EnterEdit 是收起它的唯一入口。 */
  pendingCandidate: boolean;
  canUndo: boolean;
  canRedo: boolean;
  tools: Readonly<Record<UiTool, boolean>>;
  /** 最近一次 accepted 的文档修订；布局变化不得改动。 */
  acceptedRev: number;
  layoutEpoch: number;
  lastAcceptedOperationId: string | null;
}>;

export type CreateUiStateOptions = Readonly<{
  material?: UiMaterial;
  selected?: BlockRecord | null;
  canUndo?: boolean;
  canRedo?: boolean;
  mode?: UiMode;
}>;

/** 视图只消费效果；只有 Place/Select/Move/编辑意图会被外壳转发给 Works。 */
export type UiEffect =
  | { kind: 'Place' }
  | { kind: 'Select'; block: BlockRecord }
  | { kind: 'Move'; original: BlockRecord }
  | { kind: 'Recolor'; blockId: string; colorId: string }
  | { kind: 'Rotate'; blockId: string }
  | { kind: 'Remove'; blockId: string }
  | { kind: 'Undo' }
  | { kind: 'Redo' }
  | { kind: 'EnterObserve' }
  | { kind: 'ReturnBuild'; mode: BuildMode }
  | { kind: 'Cancel'; reason: 'MoveSelected' | 'Mode' }
  | { kind: 'Mode'; mode: UiMode };

export type UiEvent =
  | UiIntent
  | { kind: 'BlockTap'; block: BlockRecord }
  | {
      kind: 'Decision';
      status: 'accepted' | 'noop' | 'rejected';
      operationId?: string;
      workRev?: number;
      canUndo?: boolean;
      canRedo?: boolean;
      removedBlockId?: string;
      clearSelection?: boolean;
    }
  | { kind: 'LayoutChanged' };

export type UiOutcome = Readonly<{ state: UiState; effects: readonly UiEffect[] }>;

const DEFAULT_MATERIAL: UiMaterial = {
  typeId: 'brick-1x1',
  colorId: 'cream',
  rotationQuarterTurns: 0,
};

export function toolAvailability(
  mode: UiMode,
  hasSelection: boolean,
  moving: boolean,
  canUndo: boolean,
  canRedo: boolean
): Readonly<Record<UiTool, boolean>> {
  if (moving) {
    return { Undo: false, Redo: false, Recolor: false, Rotate: false, Remove: false, Move: false };
  }
  const editing = mode === 'edit' && hasSelection;
  return {
    Undo: mode !== 'observe' && canUndo,
    Redo: mode !== 'observe' && canRedo,
    Recolor: editing,
    Rotate: editing,
    Remove: editing,
    Move: editing,
  };
}

function derive(state: Omit<UiState, 'tools'>): UiState {
  return {
    ...state,
    tools: toolAvailability(
      state.mode,
      state.selectedBlockId !== null,
      state.moving,
      state.canUndo,
      state.canRedo
    ),
  };
}

function noEffects(state: UiState): UiOutcome {
  return { state, effects: [] };
}

export function createUiState(options: CreateUiStateOptions = {}): UiState {
  const mode = options.mode ?? 'place';
  const selected = options.selected ?? null;
  return derive({
    mode,
    previousBuildMode: mode === 'observe' ? 'place' : mode,
    material: options.material ?? DEFAULT_MATERIAL,
    selected,
    selectedBlockId: selected ? selected.blockId : null,
    moving: false,
    moveOrigin: null,
    pendingCandidate: false,
    canUndo: options.canUndo ?? false,
    canRedo: options.canRedo ?? false,
    acceptedRev: 0,
    layoutEpoch: 1,
    lastAcceptedOperationId: null,
  });
}

/**
 * 场景回送选中：场景是选中/输入模式的直接来源，但本函数只改 UI 状态，
 * 不执行规则、不写 blocks、不产生修订/历史；Works 仍是唯一编辑权威。
 */
export function applySceneSelection(state: UiState, block: BlockRecord): UiState {
  return derive({
    ...state,
    mode: 'edit',
    previousBuildMode: 'edit',
    selected: block,
    selectedBlockId: block.blockId,
    moving: false,
    moveOrigin: null,
    pendingCandidate: false,
  });
}

/**
 * 场景回送输入模式。移动状态单独传入，避免 MoveReady/Selected 都映射为 edit 时
 * 把“拿起”提示错误地清掉；Observe 下强制退出移动并禁用工具。
 */
export function applySceneMode(state: UiState, mode: UiMode, moving = state.moving): UiState {
  if (mode === 'observe') {
    const previousBuildMode: BuildMode =
      state.mode === 'edit' ? 'edit' : state.mode === 'place' ? 'place' : state.previousBuildMode;
    return derive({
      ...state,
      mode: 'observe',
      previousBuildMode,
      pendingCandidate: false,
      moving: false,
      moveOrigin: null,
    });
  }
  return derive({
    ...state,
    mode,
    previousBuildMode: mode,
    moving,
    moveOrigin: moving ? state.moveOrigin : null,
  });
}

function selectBlock(state: UiState, block: BlockRecord): UiState {
  return derive({
    ...state,
    selected: block,
    selectedBlockId: block.blockId,
  });
}

function clearSelection(state: UiState): UiState {
  return derive({ ...state, selected: null, selectedBlockId: null, moving: false, moveOrigin: null });
}

function onPickMaterial(state: UiState, intent: Extract<UiIntent, { kind: 'PickMaterial' }>): UiOutcome {
  // 看一看模式只能经 ReturnBuild 退出；材料托盘在观察中不可用。
  if (state.mode === 'observe') return noEffects(state);
  const next = derive({
    ...clearSelection(state),
    mode: 'place',
    previousBuildMode: 'place',
    material: {
      typeId: intent.typeId,
      colorId: intent.colorId,
      rotationQuarterTurns: intent.rotationQuarterTurns,
    },
    pendingCandidate: true,
  });
  return { state: next, effects: [{ kind: 'Mode', mode: 'place' }] };
}

function onEnterEdit(state: UiState): UiOutcome {
  if (state.mode === 'observe') return noEffects(state);
  // EnterEdit 是收起待放候选的唯一入口。
  const next = derive({
    ...state,
    mode: 'edit',
    previousBuildMode: 'edit',
    pendingCandidate: false,
    moving: false,
    moveOrigin: null,
  });
  return { state: next, effects: [{ kind: 'Mode', mode: 'edit' }] };
}

function onEnterObserve(state: UiState): UiOutcome {
  if (state.mode === 'observe') return noEffects(state);
  const previousBuildMode: BuildMode = state.mode === 'edit' ? 'edit' : 'place';
  const next = derive({
    ...state,
    mode: 'observe',
    previousBuildMode,
    pendingCandidate: false,
    moving: false,
    moveOrigin: null,
  });
  return { state: next, effects: [{ kind: 'EnterObserve' }] };
}

function onReturnBuild(state: UiState): UiOutcome {
  if (state.mode !== 'observe') return noEffects(state);
  // 只恢复搭建模式，绝不恢复观察前的候选/层锁。
  const next = derive({
    ...state,
    mode: state.previousBuildMode,
    pendingCandidate: false,
    moving: false,
    moveOrigin: null,
  });
  return { state: next, effects: [{ kind: 'ReturnBuild', mode: state.previousBuildMode }] };
}

function onSelectIntent(state: UiState, blockId: string): UiOutcome {
  // 待放阶段不允许直接选择；必须先进 EnterEdit。
  if (state.mode !== 'edit' || state.moving) return noEffects(state);
  const known = state.selected && state.selected.blockId === blockId ? state.selected : null;
  const next = derive({ ...state, selected: known, selectedBlockId: blockId });
  return { state: next, effects: known ? [{ kind: 'Select', block: known }] : [] };
}

function onBlockTap(state: UiState, block: BlockRecord): UiOutcome {
  if (state.moving || state.mode === 'observe') return noEffects(state);
  if (state.mode === 'place') {
    // 默认点放：点中旧块也只走放置路径，不改选择。
    return { state, effects: [{ kind: 'Place' }] };
  }
  return { state: selectBlock(state, block), effects: [{ kind: 'Select', block }] };
}

function onMoveSelected(state: UiState): UiOutcome {
  if (state.mode !== 'edit' || state.moving || !state.selected) return noEffects(state);
  const original = state.selected;
  const next = derive({ ...state, moving: true, moveOrigin: original, pendingCandidate: false });
  return { state: next, effects: [{ kind: 'Move', original }] };
}

function onCancel(state: UiState): UiOutcome {
  if (state.moving) {
    // 取消移动：保持选择与原块位置，不产生任何移动编辑。
    const next = derive({ ...state, moving: false, moveOrigin: null });
    return { state: next, effects: [{ kind: 'Cancel', reason: 'MoveSelected' }] };
  }
  if (state.mode === 'edit' && state.selected) {
    return { state: clearSelection(state), effects: [{ kind: 'Cancel', reason: 'Mode' }] };
  }
  if (state.mode === 'place' && state.pendingCandidate) {
    const next = derive({ ...state, pendingCandidate: false });
    return { state: next, effects: [{ kind: 'Cancel', reason: 'Mode' }] };
  }
  return noEffects(state);
}

function onDecision(state: UiState, event: Extract<UiEvent, { kind: 'Decision' }>): UiOutcome {
  if (event.status !== 'accepted') return noEffects(state);
  let next: UiState = {
    ...state,
    acceptedRev: typeof event.workRev === 'number' ? event.workRev : state.acceptedRev,
    canUndo: typeof event.canUndo === 'boolean' ? event.canUndo : state.canUndo,
    canRedo: typeof event.canRedo === 'boolean' ? event.canRedo : state.canRedo,
    lastAcceptedOperationId: event.operationId ?? state.lastAcceptedOperationId,
  };
  const removed =
    event.clearSelection === true ||
    (event.removedBlockId !== undefined && event.removedBlockId === state.selectedBlockId);
  if (removed) next = clearSelection(next);
  return noEffects(derive(next));
}

export function reduceUi(state: UiState, event: UiEvent): UiOutcome {
  switch (event.kind) {
    case 'PickMaterial':
      return onPickMaterial(state, event);
    case 'EnterEdit':
      return onEnterEdit(state);
    case 'EnterObserve':
      return onEnterObserve(state);
    case 'ReturnBuild':
      return onReturnBuild(state);
    case 'Select':
      return onSelectIntent(state, event.blockId);
    case 'BlockTap':
      return onBlockTap(state, event.block);
    case 'MoveSelected':
      return onMoveSelected(state);
    case 'RecolorSelected': {
      if (state.mode !== 'edit' || state.moving || !state.selected) return noEffects(state);
      return {
        state,
        effects: [{ kind: 'Recolor', blockId: state.selected.blockId, colorId: event.colorId }],
      };
    }
    case 'RotateSelected': {
      if (state.mode !== 'edit' || state.moving || !state.selected) return noEffects(state);
      return { state, effects: [{ kind: 'Rotate', blockId: state.selected.blockId }] };
    }
    case 'RemoveSelected': {
      if (state.mode !== 'edit' || state.moving || !state.selected) return noEffects(state);
      return { state, effects: [{ kind: 'Remove', blockId: state.selected.blockId }] };
    }
    case 'Undo':
      return state.tools.Undo ? { state, effects: [{ kind: 'Undo' }] } : noEffects(state);
    case 'Redo':
      return state.tools.Redo ? { state, effects: [{ kind: 'Redo' }] } : noEffects(state);
    case 'Cancel':
      return onCancel(state);
    case 'Decision':
      return onDecision(state, event);
    case 'LayoutChanged':
      // 重排只推进投影代次；文档修订、历史可用性、选择与模式全部保留。
      return noEffects({ ...state, layoutEpoch: state.layoutEpoch + 1 });
    default:
      return noEffects(state);
  }
}
