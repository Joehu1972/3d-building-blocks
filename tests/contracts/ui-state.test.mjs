import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MODE_LABELS,
  TOOL_LABELS,
  createUiState,
  reduceUi,
  shortShapeLabel,
} from '../../.test-build/src/features/editor/ui-state.js';
import { CATALOG } from '../../.test-build/src/domain/catalog.js';
import { DEFAULT_SETTINGS, Feedback } from '../../.test-build/src/features/feedback/feedback.js';

const MATERIAL = { typeId: 'brick-1x1', colorId: 'cream', rotationQuarterTurns: 0 };

function makeBlock(over = {}) {
  return {
    blockId: 'b1',
    typeId: 'brick-1x1',
    colorId: 'cream',
    x: 2,
    y: 0,
    z: 2,
    rotationQuarterTurns: 0,
    ...over,
  };
}

function enterEdit(state) {
  return reduceUi(state, { kind: 'EnterEdit' }).state;
}

function selectBlock(state, block = makeBlock()) {
  return reduceUi(state, { kind: 'BlockTap', block }).state;
}

test('待放点击旧块只走放置，EnterEdit 后才允许 Select', () => {
  const initial = createUiState();
  assert.equal(initial.mode, 'place');
  assert.equal(initial.selected, null);
  assert.equal(initial.pendingCandidate, false);

  // 默认点放：点在旧块上仍然只走点放路径，不产生选择。
  const picked = reduceUi(initial, { kind: 'BlockTap', block: makeBlock() });
  assert.equal(picked.state.selected, null);
  assert.deepEqual(picked.effects, [{ kind: 'Place' }]);

  // 即使外部误发 Select，待放阶段也不得进入选择。
  const forced = reduceUi(initial, { kind: 'Select', blockId: 'b1' });
  assert.equal(forced.state.selected, null);
  assert.deepEqual(forced.effects, []);

  // EnterEdit 是收起待放的唯一入口，此后点击旧块才 Select。
  const edit = reduceUi(initial, { kind: 'EnterEdit' });
  assert.equal(edit.state.mode, 'edit');
  assert.equal(edit.state.pendingCandidate, false);

  const selected = reduceUi(edit.state, { kind: 'BlockTap', block: makeBlock() });
  assert.equal(selected.state.selected.blockId, 'b1');
  assert.equal(selected.state.selectedBlockId, 'b1');
  assert.deepEqual(selected.effects, [{ kind: 'Select', block: makeBlock() }]);
});

test('托盘短标签用真实宽高，不把尺寸段整体当宽或多出 undefined', () => {
  const labels = CATALOG.map((shape) => shortShapeLabel(shape.typeId));
  assert.deepEqual(labels.slice(0, 4), ['砖1×1', '砖1×2', '砖1×3', '砖1×4']);
  assert.deepEqual(labels.slice(7, 10), ['高1×1', '高1×2', '高2×2']);
  assert.deepEqual(labels.slice(10), ['坡1×2', '坡2×2']);
  for (const label of labels) {
    assert.equal(label.includes('undefined'), false, `短标签不得含 undefined：${label}`);
    assert.equal(label.includes('×'), true, `短标签必须展示宽×高：${label}`);
  }
});

test('材料形/色/quarter 持续展示，三模式与工具含义固定', () => {
  const initial = createUiState();
  assert.deepEqual(initial.material, MATERIAL);
  assert.deepEqual(Object.values(MODE_LABELS), ['放积木', '改积木', '看一看']);
  assert.deepEqual(Object.values(TOOL_LABELS), ['撤销', '重做', '改颜色', '转一转', '拆掉', '拿起']);
  assert.equal(initial.tools.Recolor, false);
  assert.equal(initial.tools.Move, false);

  // 选材料后持续保留形状/颜色/quarter，并回到待放。
  const material = { typeId: 'brick-2x2', colorId: 'sky', rotationQuarterTurns: 1 };
  const picked = reduceUi(initial, { kind: 'PickMaterial', ...material });
  assert.deepEqual(picked.state.material, material);
  assert.equal(picked.state.mode, 'place');
  assert.equal(picked.state.pendingCandidate, true);

  // 进入改积木并选中后，改色/转块/拿起/拆除才可用；撤销/重做跟随历史。
  let state = enterEdit(picked.state);
  state = selectBlock(state);
  const enabled = createUiState({
    canUndo: true,
    canRedo: false,
    mode: 'edit',
    selected: makeBlock(),
  });
  assert.equal(enabled.tools.Undo, true);
  assert.equal(enabled.tools.Redo, false);
  assert.equal(enabled.tools.Recolor, true);
  assert.equal(enabled.tools.Rotate, true);
  assert.equal(enabled.tools.Remove, true);
  assert.equal(enabled.tools.Move, true);
  // 禁用的撤销/重做仍保留含义，不隐藏按钮。
  assert.equal(TOOL_LABELS.Undo.length > 0, true);
  assert.equal(TOOL_LABELS.Redo.length > 0, true);
});

test('Selected 集中改色/转块/拆除产生单一编辑意图', () => {
  let state = createUiState({ mode: 'edit', selected: makeBlock() });
  let out = reduceUi(state, { kind: 'RecolorSelected', colorId: 'coral' });
  assert.deepEqual(out.effects, [{ kind: 'Recolor', blockId: 'b1', colorId: 'coral' }]);

  out = reduceUi(state, { kind: 'RotateSelected' });
  assert.deepEqual(out.effects, [{ kind: 'Rotate', blockId: 'b1' }]);

  out = reduceUi(state, { kind: 'RemoveSelected' });
  assert.deepEqual(out.effects, [{ kind: 'Remove', blockId: 'b1' }]);

  // 待放/无选中时工具禁用，误触发也不产生编辑。
  const place = createUiState();
  out = reduceUi(place, { kind: 'RecolorSelected', colorId: 'coral' });
  assert.deepEqual(out.effects, []);
});

test('MoveSelected 后 Cancel 保持选择与原位，不产生移动编辑', () => {
  const block = makeBlock();
  let state = createUiState({ mode: 'edit', selected: block });
  let out = reduceUi(state, { kind: 'MoveSelected' });
  assert.equal(out.state.moving, true);
  assert.deepEqual(out.state.moveOrigin, block);
  assert.deepEqual(out.effects, [{ kind: 'Move', original: block }]);
  assert.equal(out.state.tools.Move, false);

  out = reduceUi(out.state, { kind: 'Cancel' });
  assert.equal(out.state.moving, false);
  assert.equal(out.state.moveOrigin, null);
  assert.equal(out.state.selected.blockId, block.blockId);
  assert.equal(out.state.mode, 'edit');
  assert.deepEqual(out.effects, [{ kind: 'Cancel', reason: 'MoveSelected' }]);
  assert.equal(out.effects.some((effect) => effect.kind === 'Move'), false);
});

test('观察退出恢复 previousBuildMode，不恢复候选', () => {
  let state = createUiState();
  state = reduceUi(state, { kind: 'PickMaterial', ...MATERIAL }).state;
  assert.equal(state.pendingCandidate, true);

  let out = reduceUi(state, { kind: 'EnterObserve' });
  assert.equal(out.state.mode, 'observe');
  assert.equal(out.state.previousBuildMode, 'place');
  assert.equal(out.state.pendingCandidate, false);
  assert.deepEqual(out.effects, [{ kind: 'EnterObserve' }]);

  out = reduceUi(out.state, { kind: 'ReturnBuild' });
  assert.equal(out.state.mode, 'place');
  assert.equal(out.state.pendingCandidate, false);
  assert.deepEqual(out.effects, [{ kind: 'ReturnBuild', mode: 'place' }]);

  let edit = createUiState({ mode: 'edit', selected: makeBlock() });
  edit = reduceUi(edit, { kind: 'EnterObserve' }).state;
  const back = reduceUi(edit, { kind: 'ReturnBuild' });
  assert.equal(back.state.mode, 'edit');
  assert.equal(back.state.selected.blockId, 'b1');
  assert.equal(back.state.pendingCandidate, false);
});

test('变布局只推进 layoutEpoch，不改文档修订/历史/选择', () => {
  let state = createUiState({ mode: 'edit', selected: makeBlock(), canUndo: true });
  state = reduceUi(state, {
    kind: 'Decision',
    status: 'accepted',
    operationId: 'op-1',
    workRev: 3,
    canUndo: true,
    canRedo: false,
  }).state;
  const before = state;

  const out = reduceUi(state, { kind: 'LayoutChanged' });
  assert.equal(out.state.layoutEpoch, before.layoutEpoch + 1);
  assert.equal(out.state.acceptedRev, 3);
  assert.equal(out.state.canUndo, true);
  assert.equal(out.state.canRedo, false);
  assert.deepEqual(out.state.selected, before.selected);
  assert.equal(out.state.mode, 'edit');
  assert.deepEqual(out.effects, []);
});

test('重复 accepted operationId 只反馈一次，noop/取消/rejected 无成功反馈', () => {
  const visuals = [];
  const sounds = [];
  const feedback = new Feedback({
    sink: {
      visual: (event) => visuals.push(event),
      sound: (operationId) => sounds.push(operationId),
    },
  });

  const accepted = { kind: 'accepted', operationId: 'op-1', result: { status: 'accepted', workRev: 1 } };
  assert.equal(feedback.handle(accepted), true);
  assert.equal(feedback.handle(accepted), false);
  assert.equal(feedback.handle({ kind: 'accepted', operationId: 'op-2', result: { status: 'accepted', workRev: 2 } }), true);
  assert.equal(feedback.handle({ kind: 'prefs', workId: 'w', prefsSeq: 1 }), false);
  assert.equal(feedback.handle({ kind: 'noop', operationId: 'op-3' }), false);
  assert.equal(feedback.handle({ kind: 'rejected', operationId: 'op-4' }), false);

  assert.deepEqual(visuals.map((event) => event.operationId), ['op-1', 'op-2']);
  assert.deepEqual(sounds, ['op-1', 'op-2']);
});

test('静音保留完整视觉，减弱动效不丢结果，默认不震动', () => {
  assert.equal(DEFAULT_SETTINGS.sound, true);
  assert.equal(DEFAULT_SETTINGS.reduceMotion, false);
  assert.equal(DEFAULT_SETTINGS.vibrate, false);

  const visuals = [];
  const sounds = [];
  const feedback = new Feedback({
    sink: {
      visual: (event) => visuals.push(event),
      sound: (operationId) => sounds.push(operationId),
    },
    settings: { sound: false, reduceMotion: true, vibrate: false },
  });
  assert.equal(feedback.handle({ kind: 'accepted', operationId: 'op-1', result: { status: 'accepted' } }), true);
  assert.equal(visuals.length, 1);
  assert.equal(visuals[0].sound, false);
  assert.equal(visuals[0].motion, false);
  assert.equal(visuals[0].reduceMotion, true);
  assert.deepEqual(sounds, []);

  feedback.setSettings({ sound: true, reduceMotion: false });
  feedback.handle({ kind: 'accepted', operationId: 'op-2', result: { status: 'accepted' } });
  assert.equal(visuals.length, 2);
  assert.equal(visuals[1].sound, true);
  assert.deepEqual(sounds, ['op-2']);
});
