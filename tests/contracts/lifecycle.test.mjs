import test from 'node:test';
import assert from 'node:assert/strict';
import { makeHarness } from '../helpers/fakes.mjs';
import {
  classifySession,
  PendingCommitController,
  RecoveryCoordinator,
  ViewEpochState,
} from '../../.test-build/src/application/lifecycle.js';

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

function requestBuilder(works, native) {
  let seq = 0;
  return (intent) => {
    seq += 1;
    return {
      protocolVersion: 1,
      processSessionId: native.processSessionId,
      authorityEpoch: native.authorityEpoch,
      viewEpoch: 1,
      workId: 'w',
      requestId: `req-${seq}`,
      modeEpoch: 1,
      messageSeq: seq,
      operationId: `op-${seq}`,
      operationSeq: seq,
      expectedWorkRev: works.state('w').document.workRev,
      intent,
      candidateId: `cand-${seq}`,
    };
  };
}

test('同进程逻辑重建恢复已打开作品和历史并继续编辑', async () => {
  const h = await makeHarness([workWith([])]);
  const coordinator = new RecoveryCoordinator({
    session: h.native,
    load: async (workId) => workWith([], workId),
    clock: h.clock,
  });

  const first = await coordinator.recover(['w']);
  assert.equal(first.kind, 'first-launch');
  const request = requestBuilder(first.works, h.native);
  const accepted = await first.works.execute(request({ kind: 'add', after: groundBlock() }));
  assert.equal(accepted.status, 'accepted');

  h.native.rebuildSameProcess();
  const rebuilt = await coordinator.recover(['w']);
  assert.equal(rebuilt.kind, 'same-process');
  assert.equal(rebuilt.restoredWorks, 1);
  assert.equal(rebuilt.works.state('w').document.workRev, 1);
  assert.equal(rebuilt.works.state('w').history.commands.length, 1);

  const request2 = requestBuilder(rebuilt.works, h.native);
  const next = await request2({ kind: 'add', after: groundBlock({ blockId: 'b', x: 1 }) });
  const accepted2 = await rebuilt.works.execute(next);
  assert.equal(accepted2.status, 'accepted');
  assert.equal(rebuilt.works.state('w').document.workRev, 2);
  assert.equal(rebuilt.works.state('w').history.commands.length, 2);
});

test('宿主进程重启后换会话、历史为空并从磁盘加载', async () => {
  const h = await makeHarness([workWith([])]);
  const coordinator = new RecoveryCoordinator({
    session: h.native,
    load: async (workId) => workWith([], workId),
    clock: h.clock,
  });

  const first = await coordinator.recover(['w']);
  const request = requestBuilder(first.works, h.native);
  const accepted = await first.works.execute(request({ kind: 'add', after: groundBlock() }));
  assert.equal(accepted.status, 'accepted');
  assert.equal(first.works.state('w').history.commands.length, 1);

  h.native.restartProcess();
  const restarted = await coordinator.recover(['w']);
  assert.equal(restarted.kind, 'process-restart');
  assert.equal(restarted.restoredWorks, 0);
  assert.equal(restarted.works.state('w').document.workRev, 0);
  assert.equal(restarted.works.state('w').history.commands.length, 0);
  assert.equal(restarted.works.state('w').document.blocks.length, 0);
});

test('同进程重建后旧权威逻辑的编辑被拒绝且不写检查点', async () => {
  const h = await makeHarness([workWith([])]);
  const coordinator = new RecoveryCoordinator({
    session: h.native,
    load: async (workId) => workWith([], workId),
    clock: h.clock,
  });
  const first = await coordinator.recover(['w']);
  const request = requestBuilder(first.works, h.native);
  await first.works.execute(request({ kind: 'add', after: groundBlock() }));

  h.native.rebuildSameProcess();
  const rebuilt = await coordinator.recover(['w']);
  assert.equal(rebuilt.kind, 'same-process');

  // 旧逻辑运行时仍持有旧租约，其请求必须被拒绝。
  const staleRequest = requestBuilder(first.works, h.native);
  const stale = await first.works.execute(staleRequest({ kind: 'add', after: groundBlock({ blockId: 'late', x: 2 }) }));
  assert.equal(stale.status, 'rejected');
  assert.equal(stale.reason, 'StaleSession');
  assert.equal(rebuilt.works.state('w').document.workRev, 1);
  assert.equal(rebuilt.works.state('w').document.blocks.length, 1);
});

test('classifySession 区分首次启动、同进程与进程重启', () => {
  const lease = (processSessionId, authorityEpoch) => ({ processSessionId, authorityEpoch });
  assert.equal(classifySession(null, lease('p1', 1)), 'first-launch');
  assert.equal(classifySession(lease('p1', 1), lease('p1', 2)), 'same-process');
  assert.equal(classifySession(lease('p1', 2), lease('p2', 1)), 'process-restart');
});

test('视图重建只提升 viewEpoch，不改变作品历史', () => {
  const view = new ViewEpochState();
  assert.equal(view.viewEpoch, 1);
  assert.equal(view.rebuildView(), 2);
  assert.equal(view.contextLost(), 3);
  assert.equal(view.viewEpoch, 3);
});

function pendingPort(clock, overrides = {}) {
  const calls = [];
  const port = {
    clock,
    query: async (requestId) => {
      calls.push(['query', requestId]);
      return 'unknown';
    },
    resend: async (request) => {
      calls.push(['resend', request.requestId]);
      return 'unknown';
    },
    resync: async (workId) => {
      calls.push(['resync', workId]);
    },
    onWaiting: (workId) => calls.push(['waiting', workId]),
    onRetry: (workId) => calls.push(['retry', workId]),
    onSettled: (requestId, result) => calls.push(['settled', requestId, result]),
    ...overrides,
  };
  return { port, calls };
}

test('PendingCommit 500ms 按原 requestId 查询，unknown 时只重发原请求', async () => {
  const h = await makeHarness([workWith([])]);
  const request = h.request('w', { kind: 'add', after: groundBlock() });
  const accepted = {
    status: 'accepted',
    workId: 'w',
    requestId: request.requestId,
    workRev: 1,
    prefsSeq: 0,
    document: workWith([groundBlock()], 'w', 1),
    canUndo: true,
    canRedo: false,
  };
  const { port, calls } = pendingPort(h.clock, {
    resend: async (resendRequest) => {
      calls.push(['resend', resendRequest.requestId]);
      return accepted;
    },
  });
  const pending = new PendingCommitController(port);

  pending.begin(request);
  assert.equal(pending.busy, true);
  assert.equal(pending.phase, 'pending');
  assert.throws(() => pending.begin(request), /PendingCommit/);
  assert.equal(calls.length, 0);

  await h.clock.advance(500);
  assert.deepEqual(calls[0], ['query', request.requestId]);
  assert.deepEqual(calls[1], ['resend', request.requestId]);
  const settled = calls.find((call) => call[0] === 'settled');
  assert.equal(settled[1], request.requestId);
  assert.equal(settled[2], accepted);
  assert.equal(pending.busy, false);
  assert.equal(pending.phase, 'settled');
});

test('PendingCommit 查询 expired 时请求权威全量并结清，不新建 ID', async () => {
  const h = await makeHarness([workWith([])]);
  const request = h.request('w', { kind: 'add', after: groundBlock() });
  const { port, calls } = pendingPort(h.clock, {
    query: async (requestId) => {
      calls.push(['query', requestId]);
      return 'expired';
    },
  });
  const pending = new PendingCommitController(port);
  pending.begin(request);

  await h.clock.advance(500);
  assert.deepEqual(calls[0], ['query', request.requestId]);
  assert.equal(calls.some((call) => call[0] === 'resend'), false);
  assert.ok(calls.some((call) => call[0] === 'resync' && call[1] === 'w'));
  const settled = calls.find((call) => call[0] === 'settled');
  assert.equal(settled[1], request.requestId);
  assert.equal(settled[2], null);
  assert.equal(pending.busy, false);
});

test('PendingCommit 2s 仍未结清保持冻结并提示等待重试', async () => {
  const h = await makeHarness([workWith([])]);
  const request = h.request('w', { kind: 'add', after: groundBlock() });
  const { port, calls } = pendingPort(h.clock);
  const pending = new PendingCommitController(port);
  pending.begin(request);

  await h.clock.advance(500);
  assert.ok(calls.some((call) => call[0] === 'resend' && call[1] === request.requestId));
  assert.equal(pending.busy, true);
  assert.equal(pending.phase, 'pending');

  await h.clock.advance(1500);
  assert.ok(calls.some((call) => call[0] === 'waiting' && call[1] === 'w'));
  assert.equal(pending.busy, true);
  assert.equal(pending.phase, 'waiting');

  const accepted = {
    status: 'accepted',
    workId: 'w',
    requestId: request.requestId,
    workRev: 1,
    prefsSeq: 0,
    document: workWith([groundBlock()], 'w', 1),
    canUndo: true,
    canRedo: false,
  };
  pending.settle(request.requestId, accepted);
  assert.equal(pending.busy, false);
  assert.equal(pending.phase, 'settled');
  assert.equal(h.clock.pendingTimers(), 0);
});
