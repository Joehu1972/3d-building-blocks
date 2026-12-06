import test from 'node:test';
import assert from 'node:assert/strict';
import { makeHarness } from '../helpers/fakes.mjs';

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

const groundBlock = (over = {}) => block({ blockId: 'a', x: 0, y: 0, z: 0, ...over });

function workWith(blocks, workId = 'w', workRev = 0) {
  return {
    workId,
    name: '作品 1',
    createdAt: '2026-12-07',
    updatedAt: '2026-12-07',
    schemaVersion: 1,
    catalogVersion: 1,
    anchorConvention: 'first-cell-center-v1',
    board: { width: 32, depth: 32, height: 16, capacity: 300 },
    workRev,
    blocks,
  };
}

function full300(workId = 'w') {
  const blocks = [];
  for (let i = 0; i < 300; i += 1) {
    blocks.push(groundBlock({ blockId: `b${i}`, x: i % 32, z: Math.floor(i / 32) }));
  }
  return workWith(blocks, workId, 0);
}

test('满300仍一次移动、同ID且精确撤销', async () => {
  const h = await makeHarness([full300()]);
  const before = h.works.state('w').document.blocks[0];
  const after = { ...before, x: 20, z: 20 };
  const r = await h.works.execute(h.request('w', { kind: 'move', blockId: before.blockId, after }));
  assert.equal(r.status, 'accepted');
  assert.equal(h.works.state('w').document.blocks.length, 300);
  assert.equal(h.works.state('w').history.commands.length, 1);
  await h.works.undo(h.mutation('w'));
  assert.deepEqual(h.works.state('w').document.blocks[0], before);
  assert.equal(h.works.state('w').document.workRev, r.workRev + 1);
});

test('checkpoint失败不发布新修订或历史，也不发成功事件', async () => {
  const h = await makeHarness([workWith([])]);
  const events = [];
  h.works.subscribe((event) => events.push(event));
  h.native.failNextCheckpoint = true;
  const result = await h.works.execute(h.request('w', { kind: 'add', after: groundBlock() }));
  assert.equal(result.status, 'rejected');
  assert.equal(result.reason, 'CheckpointFailed');
  assert.equal(h.works.state('w').document.workRev, 0);
  assert.equal(h.works.state('w').history.commands.length, 0);
  assert.equal(h.works.state('w').document.blocks.length, 0);
  assert.equal(events.length, 0);
});

test('101条后仅保留100条，最老命令被丢弃', async () => {
  const h = await makeHarness([workWith([])]);
  for (let i = 0; i < 101; i += 1) {
    const result = await h.works.execute(
      h.request('w', {
        kind: 'add',
        after: groundBlock({ blockId: `b${i}`, x: i % 32, z: Math.floor(i / 32) }),
      })
    );
    assert.equal(result.status, 'accepted');
  }
  const state = h.works.state('w');
  assert.equal(state.document.blocks.length, 101);
  assert.equal(state.history.commands.length, 100);
  assert.equal(state.history.cursor, 100);
  assert.equal(state.history.commands[0].blockId, 'b1');

  for (let i = 0; i < 100; i += 1) {
    const undone = await h.works.undo(h.mutation('w'));
    assert.equal(undone.status, 'accepted');
  }
  assert.equal(h.works.state('w').history.cursor, 0);
  assert.equal(h.works.state('w').document.blocks.length, 1);
  const extra = await h.works.undo(h.mutation('w'));
  assert.equal(extra.status, 'rejected');
  assert.equal(extra.reason, 'NothingToUndo');
});

test('旋转4次计4条命令', async () => {
  const h = await makeHarness([workWith([groundBlock()])]);
  for (const quarter of [1, 2, 3, 0]) {
    const current = h.works.state('w').document.blocks[0];
    const result = await h.works.execute(
      h.request('w', { kind: 'rotate', blockId: 'a', after: { ...current, rotationQuarterTurns: quarter } })
    );
    assert.equal(result.status, 'accepted');
  }
  assert.equal(h.works.state('w').history.commands.length, 4);
  assert.equal(h.works.state('w').document.blocks[0].rotationQuarterTurns, 0);
});

test('同色/原位noop不增修订、不进历史、不发事件', async () => {
  const h = await makeHarness([workWith([groundBlock()])]);
  const events = [];
  h.works.subscribe((event) => events.push(event));
  const recolor = await h.works.execute(
    h.request('w', { kind: 'recolor', blockId: 'a', after: groundBlock() })
  );
  assert.equal(recolor.status, 'noop');
  const move = await h.works.execute(
    h.request('w', { kind: 'move', blockId: 'a', after: groundBlock() })
  );
  assert.equal(move.status, 'noop');
  assert.equal(h.works.state('w').document.workRev, 0);
  assert.equal(h.works.state('w').history.commands.length, 0);
  assert.equal(events.length, 0);
});

test('两作品各自撤销与新编辑只清自己的重做分支', async () => {
  const h = await makeHarness([workWith([], 'a'), workWith([], 'b')]);
  await h.works.execute(h.request('a', { kind: 'add', after: groundBlock({ blockId: 'a1' }) }));
  await h.works.execute(h.request('a', { kind: 'add', after: groundBlock({ blockId: 'a2', x: 1 }) }));
  await h.works.execute(h.request('b', { kind: 'add', after: groundBlock({ blockId: 'b1' }) }));
  await h.works.execute(h.request('b', { kind: 'add', after: groundBlock({ blockId: 'b2', x: 1 }) }));

  await h.works.undo(h.mutation('a'));
  await h.works.undo(h.mutation('b'));
  assert.equal(h.works.state('a').history.cursor, 1);
  assert.equal(h.works.state('b').history.cursor, 1);

  await h.works.execute(h.request('a', { kind: 'add', after: groundBlock({ blockId: 'a3', x: 2 }) }));
  assert.equal(h.works.state('a').history.commands.length, 2);
  assert.equal(h.works.state('a').history.cursor, 2);
  assert.deepEqual(
    h.works.state('a').history.commands.map((command) => command.blockId),
    ['a1', 'a3']
  );
  assert.equal(h.works.state('b').history.commands.length, 2);
  assert.equal(h.works.state('b').history.cursor, 1);

  const reopened = await h.works.open('b');
  assert.equal(reopened, h.works.state('b'));
  assert.equal(h.diskReads, 2);
  const redone = await h.works.redo(h.mutation('b'));
  assert.equal(redone.status, 'accepted');
  assert.equal(h.works.state('b').history.cursor, 2);
  assert.deepEqual(
    h.works.state('b').document.blocks.map((entry) => entry.blockId),
    ['b1', 'b2']
  );
});

test('同进程open不调用第二次load', async () => {
  const h = await makeHarness([workWith([])]);
  assert.equal(h.diskReads, 1);
  const state = await h.works.open('w');
  assert.equal(state.document.workId, 'w');
  await h.works.open('w');
  assert.equal(h.diskReads, 1);
});

test('提交失败不清理已有历史', async () => {
  const h = await makeHarness([workWith([groundBlock()])]);
  const first = await h.works.execute(
    h.request('w', { kind: 'add', after: groundBlock({ blockId: 'b', x: 1 }) })
  );
  assert.equal(first.status, 'accepted');
  assert.equal(h.works.state('w').history.commands.length, 1);

  h.native.failNextCheckpoint = true;
  const failed = await h.works.execute(
    h.request('w', { kind: 'add', after: groundBlock({ blockId: 'c', x: 2 }) })
  );
  assert.equal(failed.status, 'rejected');
  assert.equal(h.works.state('w').history.commands.length, 1);
  assert.equal(h.works.state('w').document.blocks.length, 2);
});

test('已接受编辑中的块始终使用稳定ID', async () => {
  const h = await makeHarness([workWith([groundBlock()])]);
  await h.works.execute(h.request('w', { kind: 'add', after: groundBlock({ blockId: 'b', x: 1 }) }));
  const current = h.works.state('w').document.blocks.find((entry) => entry.blockId === 'b');
  await h.works.execute(h.request('w', { kind: 'move', blockId: 'b', after: { ...current, x: 2 } }));
  await h.works.execute(
    h.request('w', { kind: 'recolor', blockId: 'b', after: { ...current, x: 2, colorId: 'coral' } })
  );
  const ids = h.works.state('w').document.blocks.map((entry) => entry.blockId);
  assert.deepEqual(ids, ['a', 'b']);
  assert.equal(h.works.state('w').document.blocks[1].colorId, 'coral');
});

test('过期修订被拒绝且不改状态', async () => {
  const h = await makeHarness([workWith([groundBlock()])]);
  const expectedWorkRev = 9;
  const result = await h.works.execute(
    h.request('w', { kind: 'add', after: groundBlock({ blockId: 'b', x: 1 }) }, { expectedWorkRev })
  );
  assert.equal(result.status, 'rejected');
  assert.equal(result.reason, 'StaleRevision');
  assert.equal(h.works.state('w').document.workRev, 0);
});

test('updatePrefs 增加 prefsSeq 但不改几何/历史，失败不发布', async () => {
  const h = await makeHarness([workWith([groundBlock()])]);
  const events = [];
  h.works.subscribe((event) => events.push(event));
  const before = h.works.state('w');

  const result = await h.works.updatePrefs(h.envelope('w'), { mode: 'observe' });
  assert.equal(result.status, 'noop');
  assert.equal(h.works.state('w').prefsSeq, 1);
  assert.equal(h.works.state('w').resumePrefs.mode, 'observe');
  assert.equal(h.works.state('w').document.workRev, before.document.workRev);
  assert.equal(h.works.state('w').history.commands.length, 0);
  assert.equal(events.filter((event) => event.kind === 'prefs').length, 1);

  h.native.failNextCheckpoint = true;
  const failed = await h.works.updatePrefs(h.envelope('w'), { mode: 'edit' });
  assert.equal(failed.status, 'rejected');
  assert.equal(h.works.state('w').resumePrefs.mode, 'observe');
  assert.equal(h.works.state('w').prefsSeq, 1);
  assert.equal(events.filter((event) => event.kind === 'prefs').length, 1);
});
