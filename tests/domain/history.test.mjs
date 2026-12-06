import test from 'node:test';
import assert from 'node:assert/strict';
import { HISTORY_LIMIT } from '../../.test-build/src/domain/history.js';
import { History } from '../../.test-build/src/domain/history.js';
import { applyEditCommand } from '../../.test-build/src/domain/commands.js';

const block = (over = {}) => ({
  blockId: 'a',
  typeId: 'brick-1x1',
  colorId: 'cream',
  x: 0,
  y: 0,
  z: 0,
  rotationQuarterTurns: 0,
  ...over,
});

const doc = (blocks, workRev = 1) => ({
  workId: 'w',
  name: '作品 1',
  createdAt: '2026-12-07',
  updatedAt: '2026-12-07',
  schemaVersion: 1,
  catalogVersion: 1,
  anchorConvention: 'first-cell-center-v1',
  board: { width: 32, depth: 32, height: 16, capacity: 300 },
  workRev,
  blocks,
});

const command = (over = {}) => ({
  operationId: 'op-1',
  workId: 'w',
  kind: 'move',
  blockId: 'a',
  before: block(),
  after: block({ x: 1 }),
  committedRev: 1,
  ...over,
});

test('append 先截断重做分支', () => {
  const first = command({ operationId: 'op-1' });
  const second = command({ operationId: 'op-2', before: block({ x: 1 }), after: block({ x: 2 }), committedRev: 2 });
  let state = History.append(History.append(History.empty(), first), second);
  assert.equal(state.cursor, 2);

  state = History.undo(state).state;
  assert.equal(state.cursor, 1);

  const third = command({ operationId: 'op-3', before: block(), after: block({ x: 3 }), committedRev: 3 });
  state = History.append(state, third);
  assert.deepEqual(
    state.commands.map((c) => c.operationId),
    ['op-1', 'op-3']
  );
  assert.equal(state.cursor, 2);
  assert.equal(History.canRedo(state), false);
});

test('超过100条丢弃最老命令并保留最新游标', () => {
  let state = History.empty();
  for (let i = 0; i < HISTORY_LIMIT + 1; i += 1) {
    state = History.append(
      state,
      command({ operationId: `op-${i}`, committedRev: i + 1, before: block({ x: i }), after: block({ x: i + 1 }) })
    );
  }
  assert.equal(state.commands.length, HISTORY_LIMIT);
  assert.equal(state.commands[0].operationId, 'op-1');
  assert.equal(state.commands[HISTORY_LIMIT - 1].operationId, `op-${HISTORY_LIMIT}`);
  assert.equal(state.cursor, HISTORY_LIMIT);

  for (let i = 0; i < HISTORY_LIMIT; i += 1) state = History.undo(state).state;
  assert.equal(state.cursor, 0);
  assert.equal(History.undo(state), null);
});

test('undo/redo 返回完整命令并移动游标', () => {
  const c = command();
  const state = History.append(History.empty(), c);
  const undone = History.undo(state);
  assert.equal(undone.command, c);
  assert.equal(undone.state.cursor, 0);
  assert.equal(History.canUndo(undone.state), false);
  const redone = History.redo(undone.state);
  assert.equal(redone.command, c);
  assert.equal(redone.state.cursor, 1);
  assert.equal(History.redo(redone.state), null);
});

test('撤销应用 before、重做应用 after，且不修改输入', () => {
  const applied = doc([block({ x: 1 })]);
  const snapshot = JSON.stringify(applied);
  const undo = applyEditCommand(applied, command(), 'undo');
  assert.equal(undo.status, 'applied');
  assert.deepEqual(undo.blocks, [block()]);
  const redo = applyEditCommand(doc([block()]), command(), 'redo');
  assert.equal(redo.status, 'applied');
  assert.deepEqual(redo.blocks, [block({ x: 1 })]);
  assert.equal(JSON.stringify(applied), snapshot);
});

test('当前块与命令期望值不符返回一致性错误', () => {
  const tampered = doc([block({ x: 9 })]);
  const undone = applyEditCommand(tampered, command(), 'undo');
  assert.equal(undone.status, 'inconsistent');
  const redone = applyEditCommand(tampered, command(), 'redo');
  assert.equal(redone.status, 'inconsistent');
});

test('新增/删除命令以 null 表示缺省一侧并精确恢复原ID', () => {
  const added = block({ blockId: 'n', x: 2 });
  const addCommand = command({ kind: 'add', blockId: 'n', before: null, after: added });
  const undoAdd = applyEditCommand(doc([added]), addCommand, 'undo');
  assert.deepEqual(undoAdd.blocks, []);
  const redoAdd = applyEditCommand(doc([]), addCommand, 'redo');
  assert.deepEqual(redoAdd.blocks, [added]);

  const removeCommand = command({ kind: 'remove', blockId: 'a', before: block(), after: null });
  const undoRemove = applyEditCommand(doc([]), removeCommand, 'undo');
  assert.deepEqual(undoRemove.blocks, [block()]);
  const redoRemove = applyEditCommand(doc([block()]), removeCommand, 'redo');
  assert.deepEqual(redoRemove.blocks, []);
});
