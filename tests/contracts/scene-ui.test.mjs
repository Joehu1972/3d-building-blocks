import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createUiState,
  reduceUi,
} from '../../.test-build/src/features/editor/ui-state.js';
import {
  applySceneUiMessage,
  mapSceneInputMode,
} from '../../.test-build/src/features/editor/scene-sync.js';

const block = {
  blockId: 'b1',
  typeId: 'brick-1x1',
  colorId: 'cream',
  x: 2,
  y: 0,
  z: 2,
  rotationQuarterTurns: 0,
};

const expectation = {
  processSessionId: 'p1',
  authorityEpoch: 2,
  viewEpoch: 3,
  workId: 'w',
};

function envelope(overrides = {}) {
  return {
    protocolVersion: 1,
    processSessionId: 'p1',
    authorityEpoch: 2,
    viewEpoch: 3,
    workId: 'w',
    requestId: 'scene-1',
    modeEpoch: 4,
    messageSeq: 1,
    ...overrides,
  };
}

const resolveBlock = (blockId) => (blockId === block.blockId ? block : null);

test('场景选中回送后 UI 模式/选择/工具可用性与场景一致', () => {
  const initial = createUiState();
  const result = applySceneUiMessage(
    initial,
    { kind: 'block-selected', envelope: envelope(), blockId: 'b1' },
    expectation,
    resolveBlock
  );

  assert.equal(result.applied, true);
  assert.equal(result.state.mode, 'edit');
  assert.equal(result.state.selectedBlockId, 'b1');
  assert.deepEqual(result.state.selected, block);
  assert.equal(result.state.tools.Recolor, true);
  assert.equal(result.state.tools.Rotate, true);
  assert.equal(result.state.tools.Remove, true);
  assert.equal(result.state.tools.Move, true);

  // 只回送 UI 状态：不产生修订、历史可用性变化或编辑效果。
  assert.equal(result.state.acceptedRev, initial.acceptedRev);
  assert.equal(result.state.canUndo, initial.canUndo);
  assert.equal(result.state.canRedo, initial.canRedo);
  assert.equal('effects' in result, false);
});

test('场景输入模式映射 Selected/Observe/ReturnBuild 并保持工具可用性', () => {
  assert.deepEqual(mapSceneInputMode('MaterialReady'), { mode: 'place', moving: false });
  assert.deepEqual(mapSceneInputMode('Selected'), { mode: 'edit', moving: false });
  assert.deepEqual(mapSceneInputMode('EditIdle'), { mode: 'edit', moving: false });
  assert.deepEqual(mapSceneInputMode('MoveReady'), { mode: 'edit', moving: true });
  assert.deepEqual(mapSceneInputMode('Observe'), { mode: 'observe', moving: false });
  assert.equal(mapSceneInputMode('WaitAllPointersUp'), null);
  assert.equal(mapSceneInputMode('UnknownMode'), null);

  let state = createUiState({ mode: 'edit', selected: block });
  let out = applySceneUiMessage(state, { kind: 'input-mode', envelope: envelope(), mode: 'Observe' }, expectation, resolveBlock);
  assert.equal(out.applied, true);
  assert.equal(out.state.mode, 'observe');
  assert.equal(out.state.tools.Recolor, false);
  assert.equal(out.state.tools.Undo, false);

  out = applySceneUiMessage(out.state, { kind: 'input-mode', envelope: envelope(), mode: 'Selected' }, expectation, resolveBlock);
  assert.equal(out.applied, true);
  assert.equal(out.state.mode, 'edit');
  assert.equal(out.state.selectedBlockId, 'b1');
  assert.equal(out.state.tools.Recolor, true);

  out = applySceneUiMessage(out.state, { kind: 'input-mode', envelope: envelope(), mode: 'MaterialReady' }, expectation, resolveBlock);
  assert.equal(out.applied, true);
  assert.equal(out.state.mode, 'place');
  assert.equal(out.state.tools.Recolor, false);
});

test('代次或作品不匹配时忽略场景回送', () => {
  const initial = createUiState({ mode: 'edit', selected: block });
  const staleCases = [
    ['session', envelope({ processSessionId: 'p2' })],
    ['authority', envelope({ authorityEpoch: 1 })],
    ['view', envelope({ viewEpoch: 2 })],
    ['work', envelope({ workId: 'other' })],
  ];
  for (const [name, staleEnvelope] of staleCases) {
    const result = applySceneUiMessage(
      initial,
      { kind: 'block-selected', envelope: staleEnvelope, blockId: 'b1' },
      expectation,
      resolveBlock
    );
    assert.equal(result.applied, false, `stale ${name} 必须被忽略`);
    assert.equal(result.state, initial, `stale ${name} 不得改动状态`);
  }

  // 缺信封同样拒绝，避免旧视图无代次地改写 UI。
  const missing = applySceneUiMessage(initial, { kind: 'input-mode', mode: 'Observe' }, expectation, resolveBlock);
  assert.equal(missing.applied, false);
  assert.equal(missing.state, initial);
});

test('未知块/不可映射模式不改变 UI，也不触发编辑或修订', () => {
  const initial = createUiState({ mode: 'edit', selected: block });
  const unknownBlock = applySceneUiMessage(
    initial,
    { kind: 'block-selected', envelope: envelope(), blockId: 'missing' },
    expectation,
    resolveBlock
  );
  assert.equal(unknownBlock.applied, false);
  assert.equal(unknownBlock.state, initial);

  const unknownMode = applySceneUiMessage(
    initial,
    { kind: 'input-mode', envelope: envelope(), mode: 'WaitAllPointersUp' },
    expectation,
    resolveBlock
  );
  assert.equal(unknownMode.applied, false);
  assert.equal(unknownMode.state, initial);

  // 场景回送只消费 UI 状态；acceptedRev/历史可用性保持原值。
  assert.equal(initial.acceptedRev, 0);
  assert.equal(initial.canUndo, false);
  assert.equal(reduceUi(initial, { kind: 'LayoutChanged' }).state.acceptedRev, 0);
});
